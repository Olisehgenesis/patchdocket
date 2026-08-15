import neo4j, {
  type Driver,
  type Record as Neo4jRecord,
} from "neo4j-driver";
import type {
  EdgeKind,
  GraphEdge,
  GraphNode,
  RepositoryGraph,
  SourceLocation,
} from "@patchproof/shared";

import { validateGraph } from "./memory.js";
import {
  collectContextObligations,
  collectEvidencePaths,
  collectTestObligations,
  type GraphReader,
  type IncomingFact,
} from "./traversal.js";
import type {
  GraphHealth,
  GraphQuery,
  GraphStats,
  GraphStore,
  IngestOptions,
} from "./types.js";
import { normalizeBatchSize } from "./types.js";

const EDGE_KINDS = [
  "CONTAINS",
  "DECLARES",
  "CALLS",
  "IMPORTS",
  "IMPLEMENTS",
  "READS_CONFIG",
  "DISPATCHES_TO",
  "COVERS",
  "MODIFIES",
] as const satisfies readonly EdgeKind[];

export interface HydraDbConfig {
  uri: string;
  username: string;
  password: string;
  database?: string;
}

interface NodeRow {
  repositoryId: string;
  ingestionKey: string;
  id: string;
  kind: string;
  label: string;
  metadataJson: string;
  locationPath: string | null;
  locationStartLine: number | null;
  locationEndLine: number | null;
}

interface EdgeRow {
  repositoryId: string;
  ingestionKey: string;
  id: string;
  from: string;
  to: string;
  confidence: number;
  evidencePath: string | null;
  evidenceStartLine: number | null;
  evidenceEndLine: number | null;
}

export class HydraDbGraphStore implements GraphStore, GraphReader {
  readonly #driver: Driver;
  readonly #database: string | undefined;

  constructor(config: HydraDbConfig);
  constructor(driver: Driver, database?: string);
  constructor(configOrDriver: HydraDbConfig | Driver, database?: string) {
    if ("session" in configOrDriver) {
      this.#driver = configOrDriver;
      this.#database = database;
    } else {
      this.#driver = neo4j.driver(
        configOrDriver.uri,
        neo4j.auth.basic(configOrDriver.username, configOrDriver.password),
      );
      this.#database = configOrDriver.database;
    }
  }

  async health(): Promise<GraphHealth> {
    const session = this.#session();
    try {
      const result = await session.run("RETURN 1 AS ok");
      return { connected: result.records[0]?.get("ok") !== undefined };
    } catch (error) {
      return {
        connected: false,
        detail: error instanceof Error ? error.message : "HydraDB connection failed",
      };
    } finally {
      await session.close();
    }
  }

  async ingest(graph: RepositoryGraph, options?: IngestOptions): Promise<GraphStats> {
    validateGraph(graph);
    const batchSize = normalizeBatchSize(options?.batchSize);
    const ingestionKey = `${graph.revision}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    const session = this.#session();
    try {
      await session.executeWrite(async (tx) => {
        for (const batch of batches(
          graph.nodes.map((node) => nodeRow(graph.repositoryId, ingestionKey, node)),
          batchSize,
        )) {
          await tx.run(UPSERT_NODES, { rows: batch });
        }
        for (const kind of EDGE_KINDS) {
          const rows = graph.edges
            .filter((edge) => edge.kind === kind)
            .map((edge) => edgeRow(graph.repositoryId, ingestionKey, edge));
          for (const batch of batches(rows, batchSize)) {
            await tx.run(upsertEdges(kind), { rows: batch });
          }
        }
        for (const kind of EDGE_KINDS) {
          await tx.run(deleteStaleEdges(kind), {
            repositoryId: graph.repositoryId,
            ingestionKey,
          });
        }
        await tx.run(DELETE_STALE_NODES, {
          repositoryId: graph.repositoryId,
          ingestionKey,
        });
      });
      return { nodeCount: graph.nodes.length, edgeCount: graph.edges.length };
    } finally {
      await session.close();
    }
  }

  async clear(repositoryId: string): Promise<void> {
    const session = this.#session();
    try {
      await session.executeWrite(async (tx) => {
        for (const kind of EDGE_KINDS) {
          await tx.run(deleteRepositoryEdges(kind), { repositoryId });
        }
        await tx.run(DELETE_REPOSITORY_NODES, { repositoryId });
      });
    } finally {
      await session.close();
    }
  }

  async reset(): Promise<void> {
    const session = this.#session();
    try {
      await session.executeWrite(async (tx) => {
        for (const kind of EDGE_KINDS) {
          await tx.run(`MATCH ()-[r:${kind}]->() DELETE r`);
        }
        await tx.run("MATCH (n:GraphNode) DELETE n");
      });
    } finally {
      await session.close();
    }
  }

  async stats(repositoryId: string): Promise<GraphStats> {
    const session = this.#session();
    try {
      const nodeResult = await session.run(
        "MATCH (n:GraphNode {repositoryId: $repositoryId}) RETURN count(n) AS count",
        { repositoryId },
      );
      let edgeCount = 0;
      for (const kind of EDGE_KINDS) {
        const result = await session.run(
          `MATCH ()-[r:${kind} {repositoryId: $repositoryId}]->() RETURN count(r) AS count`,
          { repositoryId },
        );
        edgeCount += asNumber(result.records[0]?.get("count"));
      }
      return {
        nodeCount: asNumber(nodeResult.records[0]?.get("count")),
        edgeCount,
      };
    } finally {
      await session.close();
    }
  }

  async evidencePaths(query: GraphQuery) {
    return collectEvidencePaths(this, query);
  }

  async contextObligations(query: GraphQuery) {
    return collectContextObligations(this, query);
  }

  async testObligations(query: GraphQuery) {
    return collectTestObligations(this, query);
  }

  async nodes(repositoryId: string, ids: string[]): Promise<GraphNode[]> {
    if (ids.length === 0) {
      return [];
    }
    const session = this.#session();
    try {
      const result = await session.run(
        "MATCH (n:GraphNode {repositoryId: $repositoryId}) WHERE n.id IN $ids RETURN n",
        { repositoryId, ids },
      );
      return result.records.map((record) => readNode(record.get("n").properties));
    } finally {
      await session.close();
    }
  }

  async incoming(repositoryId: string, targetIds: string[]): Promise<IncomingFact[]> {
    if (targetIds.length === 0) {
      return [];
    }
    const session = this.#session();
    try {
      const facts: IncomingFact[] = [];
      for (const kind of EDGE_KINDS) {
        const result = await session.run(
          `MATCH (source:GraphNode)-[edge:${kind}]->(target:GraphNode)
           WHERE source.repositoryId = $repositoryId
             AND target.repositoryId = $repositoryId
             AND target.id IN $targetIds
           RETURN source, edge, target`,
          { repositoryId, targetIds },
        );
        facts.push(
          ...result.records.map((record) => ({
            source: readNode(record.get("source").properties),
            target: readNode(record.get("target").properties),
            edge: readEdge(kind, record),
          })),
        );
      }
      return facts;
    } finally {
      await session.close();
    }
  }

  async close(): Promise<void> {
    await this.#driver.close();
  }

  #session() {
    return this.#driver.session(
      this.#database === undefined ? undefined : { database: this.#database },
    );
  }
}

const UPSERT_NODES = `
UNWIND $rows AS row
MERGE (n:GraphNode {repositoryId: row.repositoryId, id: row.id})
SET n.ingestionKey = row.ingestionKey,
    n.kind = row.kind,
    n.label = row.label,
    n.metadataJson = row.metadataJson,
    n.locationPath = row.locationPath,
    n.locationStartLine = row.locationStartLine,
    n.locationEndLine = row.locationEndLine
`;

const DELETE_STALE_NODES = `
MATCH (n:GraphNode {repositoryId: $repositoryId})
WHERE n.ingestionKey <> $ingestionKey
DELETE n
`;

const DELETE_REPOSITORY_NODES =
  "MATCH (n:GraphNode {repositoryId: $repositoryId}) DELETE n";

function upsertEdges(kind: EdgeKind): string {
  return `
UNWIND $rows AS row
MATCH (source:GraphNode {repositoryId: row.repositoryId, id: row.from})
MATCH (target:GraphNode {repositoryId: row.repositoryId, id: row.to})
MERGE (source)-[edge:${kind} {repositoryId: row.repositoryId, id: row.id}]->(target)
SET edge.ingestionKey = row.ingestionKey,
    edge.confidence = row.confidence,
    edge.evidencePath = row.evidencePath,
    edge.evidenceStartLine = row.evidenceStartLine,
    edge.evidenceEndLine = row.evidenceEndLine
`;
}

function deleteStaleEdges(kind: EdgeKind): string {
  return `
MATCH ()-[edge:${kind} {repositoryId: $repositoryId}]->()
WHERE edge.ingestionKey <> $ingestionKey
DELETE edge
`;
}

function deleteRepositoryEdges(kind: EdgeKind): string {
  return `MATCH ()-[edge:${kind} {repositoryId: $repositoryId}]->() DELETE edge`;
}

function nodeRow(repositoryId: string, ingestionKey: string, node: GraphNode): NodeRow {
  return {
    repositoryId,
    ingestionKey,
    id: node.id,
    kind: node.kind,
    label: node.label,
    metadataJson: JSON.stringify(node.metadata ?? {}),
    locationPath: node.location?.path ?? null,
    locationStartLine: node.location?.startLine ?? null,
    locationEndLine: node.location?.endLine ?? null,
  };
}

function edgeRow(repositoryId: string, ingestionKey: string, edge: GraphEdge): EdgeRow {
  return {
    repositoryId,
    ingestionKey,
    id: edge.id,
    from: edge.from,
    to: edge.to,
    confidence: edge.confidence,
    evidencePath: edge.evidence?.path ?? null,
    evidenceStartLine: edge.evidence?.startLine ?? null,
    evidenceEndLine: edge.evidence?.endLine ?? null,
  };
}

function readNode(properties: Record<string, unknown>): GraphNode {
  const location = readLocation(
    properties.locationPath,
    properties.locationStartLine,
    properties.locationEndLine,
  );
  return {
    id: String(properties.id),
    kind: properties.kind as GraphNode["kind"],
    label: String(properties.label),
    ...(location ? { location } : {}),
    metadata: JSON.parse(String(properties.metadataJson ?? "{}")) as NonNullable<GraphNode["metadata"]>,
  };
}

function readEdge(kind: EdgeKind, record: Neo4jRecord): GraphEdge {
  const edge = record.get("edge").properties as Record<string, unknown>;
  const source = record.get("source").properties as Record<string, unknown>;
  const target = record.get("target").properties as Record<string, unknown>;
  const evidence = readLocation(
    edge.evidencePath,
    edge.evidenceStartLine,
    edge.evidenceEndLine,
  );
  return {
    id: String(edge.id),
    kind,
    from: String(source.id),
    to: String(target.id),
    confidence: Number(edge.confidence),
    ...(evidence ? { evidence } : {}),
  };
}

function readLocation(
  path: unknown,
  startLine: unknown,
  endLine: unknown,
): SourceLocation | undefined {
  if (path === null || path === undefined) {
    return undefined;
  }
  return {
    path: String(path),
    startLine: asNumber(startLine),
    endLine: asNumber(endLine),
  };
}

function asNumber(value: unknown): number {
  if (neo4j.isInt(value)) {
    return value.toNumber();
  }
  return Number(value ?? 0);
}

function batches<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}
