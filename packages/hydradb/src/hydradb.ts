import neo4j, {
  type Driver,
  type Record as Neo4jRecord,
  type Session,
} from "neo4j-driver";
import type {
  EdgeKind,
  GraphEdge,
  GraphNode,
  RepositoryGraph,
} from "@patchproof/shared";

import { EDGE_KINDS, asNumber, readLocation, vertexId, type VertexId } from "./graph-model.js";
import { validateGraph } from "./memory.js";
import { contextObligationsFromPaths, testObligationsFromPaths } from "./traversal.js";
import { collectNativeEvidencePaths } from "./native-paths.js";
import type {
  GraphHealth,
  GraphQuery,
  GraphStats,
  GraphStore,
  IngestOptions,
  RepositorySnapshot,
} from "./types.js";
import { normalizeBatchSize } from "./types.js";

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
  revision: string;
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

const repositoryIngestionLocks = new Map<string, Promise<void>>();

export class HydraDbGraphStore implements GraphStore {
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
    return withRepositoryIngestionLock(
      graph.repositoryId,
      () => this.#ingestUnlocked(graph, options),
    );
  }

  async #ingestUnlocked(
    graph: RepositoryGraph,
    options?: IngestOptions,
  ): Promise<GraphStats> {
    const batchSize = normalizeBatchSize(options?.batchSize);
    const ingestionKey = `${graph.revision}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
    const session = this.#session();
    try {
      await replaceRepositoryState(session, graph, ingestionKey, "ingesting");
      for (const batch of batches(
        graph.nodes.map((node) => nodeRow(graph.repositoryId, graph.revision, ingestionKey, node)),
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
      await replaceRepositoryState(session, graph, ingestionKey, "ready");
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
      await session.run(DELETE_REPOSITORY_STATE, { repositoryId });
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
      await session.run("MATCH (n:RepositoryState) DELETE n");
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

  async repository(repositoryId: string): Promise<RepositorySnapshot | undefined> {
    const session = this.#session();
    try {
      const state = await readReadyRepositoryState(session, repositoryId);
      if (state === undefined) {
        return undefined;
      }
      const result = await session.run(
        `MATCH (n:GraphNode)
         WHERE n.repositoryId = $repositoryId AND n.ingestionKey = $ingestionKey
         RETURN n.graphId AS graphId,
                n.kind AS kind,
                n.label AS label,
                n.metadataJson AS metadataJson,
                n.locationPath AS locationPath,
                n.locationStartLine AS locationStartLine,
                n.locationEndLine AS locationEndLine,
                n.revision AS revision`,
        { repositoryId, ingestionKey: state.ingestionKey },
      );
      if (result.records.length === 0) {
        return undefined;
      }
      return {
        repositoryId,
        revision: state.revision,
        ingestionKey: state.ingestionKey,
        nodes: result.records.map(readProjectedNode),
      };
    } finally {
      await session.close();
    }
  }

  async evidencePaths(query: GraphQuery) {
    const session = this.#session();
    try {
      if (query.expectedIngestionKey) {
        await assertReadyIngestion(session, query.repositoryId, query.expectedIngestionKey);
      }
      const paths = await collectNativeEvidencePaths(session, query);
      if (query.expectedIngestionKey) {
        await assertReadyIngestion(session, query.repositoryId, query.expectedIngestionKey);
      }
      return paths;
    } finally {
      await session.close();
    }
  }

  async contextObligations(query: GraphQuery) {
    return contextObligationsFromPaths(await this.evidencePaths(query));
  }

  async testObligations(query: GraphQuery) {
    return testObligationsFromPaths(await this.evidencePaths(query));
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

async function withRepositoryIngestionLock<T>(
  repositoryId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = repositoryIngestionLocks.get(repositoryId) ?? Promise.resolve();
  let release = (): void => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const current = previous.then(() => gate);
  repositoryIngestionLocks.set(repositoryId, current);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (repositoryIngestionLocks.get(repositoryId) === current) {
      repositoryIngestionLocks.delete(repositoryId);
    }
  }
}

const UPSERT_NODES = `
UNWIND $rows AS row
MERGE (n {id: row.vertex})
SET n:GraphNode,
    n.ingestionKey = row.ingestionKey,
    n.graphId = row.graphId,
    n.repositoryId = row.repositoryId,
    n.revision = row.revision,
    n.kind = row.kind,
    n.label = row.label,
    n.metadataJson = row.metadataJson,
    n.locationPath = row.locationPath,
    n.locationStartLine = row.locationStartLine,
    n.locationEndLine = row.locationEndLine
`;

const UPSERT_REPOSITORY_STATE = `
UNWIND $rows AS row
MERGE (state {id: row.stateVertex})
SET state:RepositoryState,
    state.repositoryId = row.repositoryId,
    state.revision = row.revision,
    state.ingestionKey = row.ingestionKey,
    state.status = row.status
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

const DELETE_REPOSITORY_STATE = `
MATCH (state:RepositoryState)
WHERE state.repositoryId = $repositoryId
DELETE state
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

function nodeRow(
  repositoryId: string,
  revision: string,
  ingestionKey: string,
  node: GraphNode,
): NodeRow {
  return {
    vertex: vertexId(repositoryId, node.id),
    ingestionKey,
    graphId: node.id,
    repositoryId,
    revision,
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

async function replaceRepositoryState(
  session: Session,
  graph: Pick<RepositoryGraph, "repositoryId" | "revision">,
  ingestionKey: string,
  status: "ingesting" | "ready",
): Promise<void> {
  await session.run(UPSERT_REPOSITORY_STATE, {
    rows: [{
      stateVertex: vertexId(graph.repositoryId, "__patchdocket_repository_state__"),
      repositoryId: graph.repositoryId,
      revision: graph.revision,
      ingestionKey,
      status,
    }],
  });
}

async function readReadyRepositoryState(
  session: Session,
  repositoryId: string,
): Promise<{ revision: string; ingestionKey: string } | undefined> {
  const result = await session.run(
    `MATCH (state:RepositoryState)
     WHERE state.repositoryId = $repositoryId
     RETURN state.status AS status,
            state.revision AS revision,
            state.ingestionKey AS ingestionKey
     LIMIT 1`,
    { repositoryId },
  );
  const record = result.records[0];
  if (record === undefined) return undefined;
  if (record.get("status") !== "ready") {
    throw new Error(`Repository ${repositoryId} ingestion is not complete`);
  }
  return {
    revision: String(record.get("revision")),
    ingestionKey: String(record.get("ingestionKey")),
  };
}

async function assertReadyIngestion(
  session: Session,
  repositoryId: string,
  expectedIngestionKey: string,
): Promise<void> {
  const state = await readReadyRepositoryState(session, repositoryId);
  if (state?.ingestionKey !== expectedIngestionKey) {
    throw new Error(`Repository ${repositoryId} changed during patch analysis`);
  }
}

function batches<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}
