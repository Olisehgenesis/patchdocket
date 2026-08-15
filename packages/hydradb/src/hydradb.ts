import { createHash } from "node:crypto";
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
  "EXTENDS",
  "REFERENCES_TYPE",
  "STARTS_WITH",
  "REGISTERS",
] as const satisfies readonly EdgeKind[];

export interface HydraDbConfig {
  uri: string;
  username: string;
  password: string;
  database?: string;
}

interface NodeRow {
  vertex: VertexId;
  ingestionKey: string;
  graphId: string;
  repositoryId: string;
  kind: string;
  label: string;
  metadataJson: string;
  locationPath: string;
  locationStartLine: number;
  locationEndLine: number;
}

interface EdgeRow {
  edgeVertex: VertexId;
  sourceVertex: VertexId;
  targetVertex: VertexId;
  ingestionKey: string;
  graphId: string;
  repositoryId: string;
  confidence: number;
  evidencePath: string;
  evidenceStartLine: number;
  evidenceEndLine: number;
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
      const result = await session.run(
        "MATCH (n:GraphNode) RETURN count(*) AS count LIMIT 1",
      );
      return { connected: result.records.length === 1 };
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
      for (const batch of batches(
        graph.nodes.map((node) => nodeRow(graph.repositoryId, ingestionKey, node)),
        batchSize,
      )) {
        await session.run(UPSERT_NODES, { rows: batch });
      }
      for (const kind of EDGE_KINDS) {
        const rows = graph.edges
          .filter((edge) => edge.kind === kind)
          .map((edge) => edgeRow(graph.repositoryId, ingestionKey, edge));
        for (const batch of batches(rows, batchSize)) {
          await session.run(upsertEdges(kind), { rows: batch });
        }
      }
      for (const kind of EDGE_KINDS) {
        await session.run(deleteStaleEdges(kind), {
          repositoryId: graph.repositoryId,
          ingestionKey,
        });
      }
      await session.run(DELETE_STALE_NODES, {
        repositoryId: graph.repositoryId,
        ingestionKey,
      });
      return { nodeCount: graph.nodes.length, edgeCount: graph.edges.length };
    } finally {
      await session.close();
    }
  }

  async clear(repositoryId: string): Promise<void> {
    const session = this.#session();
    try {
      for (const kind of EDGE_KINDS) {
        await session.run(deleteRepositoryEdges(kind), { repositoryId });
      }
      await session.run(DELETE_REPOSITORY_NODES, { repositoryId });
    } finally {
      await session.close();
    }
  }

  async reset(): Promise<void> {
    const session = this.#session();
    try {
      for (const kind of EDGE_KINDS) {
        await session.run(`MATCH ()-[r:${kind}]->() DELETE r`);
      }
      await session.run("MATCH (n:GraphNode) DELETE n");
    } finally {
      await session.close();
    }
  }

  async stats(repositoryId: string): Promise<GraphStats> {
    const session = this.#session();
    try {
      const nodeResult = await session.run(
        "MATCH (n:GraphNode) WHERE n.repositoryId = $repositoryId RETURN count(*) AS count",
        { repositoryId },
      );
      let edgeCount = 0;
      for (const kind of EDGE_KINDS) {
        const result = await session.run(
          `MATCH ()-[r:${kind} {repositoryId: $repositoryId}]->() RETURN count(*) AS count`,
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
      const nodes: GraphNode[] = [];
      for (const id of ids) {
        const result = await session.run(
          `MATCH (n:GraphNode {id: $vertex})
           WHERE n.repositoryId = $repositoryId
           RETURN n.graphId AS graphId,
                  n.kind AS kind,
                  n.label AS label,
                  n.metadataJson AS metadataJson,
                  n.locationPath AS locationPath,
                  n.locationStartLine AS locationStartLine,
                  n.locationEndLine AS locationEndLine`,
          { repositoryId, vertex: vertexId(repositoryId, id) },
        );
        nodes.push(...result.records.map(readProjectedNode));
      }
      return nodes;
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
      for (const targetId of targetIds) {
        for (const kind of EDGE_KINDS) {
          let result;
          try {
            result = await session.run(
              compactCypher(`
               MATCH (source:GraphNode)-[edge:${kind}]->(target:GraphNode {id: $targetVertex})
             WHERE source.repositoryId = $repositoryId
               AND target.repositoryId = $repositoryId
             RETURN source.graphId AS sourceGraphId,
                    source.kind AS sourceKind,
                    source.label AS sourceLabel,
                    source.metadataJson AS sourceMetadataJson,
                    source.locationPath AS sourceLocationPath,
                    source.locationStartLine AS sourceLocationStartLine,
                    source.locationEndLine AS sourceLocationEndLine,
                    target.graphId AS targetGraphId,
                    target.kind AS targetKind,
                    target.label AS targetLabel,
                    target.metadataJson AS targetMetadataJson,
                    target.locationPath AS targetLocationPath,
                    target.locationStartLine AS targetLocationStartLine,
                    target.locationEndLine AS targetLocationEndLine,
                    edge.graphId AS edgeGraphId,
                    edge.confidence AS edgeConfidence,
                    edge.evidencePath AS edgeEvidencePath,
                    edge.evidenceStartLine AS edgeEvidenceStartLine,
                    edge.evidenceEndLine AS edgeEvidenceEndLine
              `),
              { repositoryId, targetVertex: vertexId(repositoryId, targetId) },
            );
          } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            throw new Error(
              `HydraDB incoming ${kind} query failed for ${targetId}: ${detail}`,
              { cause: error },
            );
          }
          facts.push(
            ...result.records.map((record) => readIncomingFact(kind, record)),
          );
        }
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
MERGE (n {id: row.vertex})
SET n:GraphNode,
    n.ingestionKey = row.ingestionKey,
    n.graphId = row.graphId,
    n.repositoryId = row.repositoryId,
    n.kind = row.kind,
    n.label = row.label,
    n.metadataJson = row.metadataJson,
    n.locationPath = row.locationPath,
    n.locationStartLine = row.locationStartLine,
    n.locationEndLine = row.locationEndLine
`;

const DELETE_STALE_NODES = `
MATCH (n:GraphNode)
WHERE n.repositoryId = $repositoryId AND n.ingestionKey <> $ingestionKey
DELETE n
`;

const DELETE_REPOSITORY_NODES = `
MATCH (n:GraphNode)
WHERE n.repositoryId = $repositoryId
DELETE n
`;

function upsertEdges(kind: EdgeKind): string {
  return `
UNWIND $rows AS row
MATCH (source:GraphNode {id: row.sourceVertex}), (target:GraphNode {id: row.targetVertex})
MERGE (source)-[edge:${kind} {id: row.edgeVertex}]->(target)
SET edge.ingestionKey = row.ingestionKey,
    edge.graphId = row.graphId,
    edge.repositoryId = row.repositoryId,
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
    vertex: vertexId(repositoryId, node.id),
    ingestionKey,
    graphId: node.id,
    repositoryId,
    kind: node.kind,
    label: node.label,
    metadataJson: JSON.stringify(node.metadata ?? {}),
    locationPath: node.location?.path ?? "",
    locationStartLine: node.location?.startLine ?? 0,
    locationEndLine: node.location?.endLine ?? 0,
  };
}

function edgeRow(repositoryId: string, ingestionKey: string, edge: GraphEdge): EdgeRow {
  return {
    edgeVertex: vertexId(repositoryId, `edge:${edge.id}`),
    sourceVertex: vertexId(repositoryId, edge.from),
    targetVertex: vertexId(repositoryId, edge.to),
    ingestionKey,
    graphId: edge.id,
    repositoryId,
    confidence: edge.confidence,
    evidencePath: edge.evidence?.path ?? "",
    evidenceStartLine: edge.evidence?.startLine ?? 0,
    evidenceEndLine: edge.evidence?.endLine ?? 0,
  };
}

function readProjectedNode(record: Neo4jRecord): GraphNode {
  const location = readLocation(
    record.get("locationPath"),
    record.get("locationStartLine"),
    record.get("locationEndLine"),
  );
  return {
    id: String(record.get("graphId")),
    kind: record.get("kind") as GraphNode["kind"],
    label: String(record.get("label")),
    ...(location ? { location } : {}),
    metadata: JSON.parse(String(record.get("metadataJson") ?? "{}")) as NonNullable<GraphNode["metadata"]>,
  };
}

function readIncomingFact(kind: EdgeKind, record: Neo4jRecord): IncomingFact {
  const source = readPrefixedNode(record, "source");
  const target = readPrefixedNode(record, "target");
  const evidence = readLocation(
    record.get("edgeEvidencePath"),
    record.get("edgeEvidenceStartLine"),
    record.get("edgeEvidenceEndLine"),
  );
  const edge: GraphEdge = {
    id: String(record.get("edgeGraphId")),
    kind,
    from: source.id,
    to: target.id,
    confidence: Number(record.get("edgeConfidence")),
    ...(evidence ? { evidence } : {}),
  };
  return { source, target, edge };
}

function readPrefixedNode(record: Neo4jRecord, prefix: "source" | "target"): GraphNode {
  const location = readLocation(
    record.get(`${prefix}LocationPath`),
    record.get(`${prefix}LocationStartLine`),
    record.get(`${prefix}LocationEndLine`),
  );
  return {
    id: String(record.get(`${prefix}GraphId`)),
    kind: record.get(`${prefix}Kind`) as GraphNode["kind"],
    label: String(record.get(`${prefix}Label`)),
    ...(location ? { location } : {}),
    metadata: JSON.parse(String(record.get(`${prefix}MetadataJson`) ?? "{}")) as NonNullable<GraphNode["metadata"]>,
  };
}

function readLocation(
  path: unknown,
  startLine: unknown,
  endLine: unknown,
): SourceLocation | undefined {
  if (path === null || path === undefined || path === "") {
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

function compactCypher(query: string): string {
  return query.replace(/\s+/g, " ").trim();
}

type VertexId = ReturnType<typeof neo4j.int>;

function vertexId(repositoryId: string, graphId: string): VertexId {
  const digest = createHash("sha256")
    .update(repositoryId)
    .update("\0")
    .update(graphId)
    .digest("hex")
    .slice(0, 13);
  return neo4j.int(Number.parseInt(digest, 16));
}
