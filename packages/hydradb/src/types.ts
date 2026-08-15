import type {
  ContextObligation,
  EvidencePath,
  GraphNode,
  RepositoryGraph,
  TestObligation,
} from "@patchproof/shared";

export interface GraphHealth {
  connected: boolean;
  detail?: string;
}

export interface GraphStats {
  nodeCount: number;
  edgeCount: number;
}

export interface GraphQuery {
  repositoryId: string;
  changedSymbolIds: string[];
  maxDepth?: number;
  limit?: number;
  expectedIngestionKey?: string;
}

export interface IngestOptions {
  batchSize?: number;
}

/**
 * A previously ingested repository's graph nodes and the revision they were
 * ingested at, retrieved without re-analyzing or re-ingesting the
 * repository. Backs patch analysis against an already-ingested graph.
 */
export interface RepositorySnapshot {
  repositoryId: string;
  revision: string;
  ingestionKey: string;
  nodes: GraphNode[];
}

export interface GraphStore {
  health(): Promise<GraphHealth>;
  ingest(graph: RepositoryGraph, options?: IngestOptions): Promise<GraphStats>;
  clear(repositoryId: string): Promise<void>;
  reset(): Promise<void>;
  stats(repositoryId: string): Promise<GraphStats>;
  /** Returns the previously ingested graph nodes and revision for
   * `repositoryId`, or `undefined` if it has not been ingested. Never reads
   * or re-analyzes the source repository. */
  repository(repositoryId: string): Promise<RepositorySnapshot | undefined>;
  evidencePaths(query: GraphQuery): Promise<EvidencePath[]>;
  contextObligations(query: GraphQuery): Promise<ContextObligation[]>;
  testObligations(query: GraphQuery): Promise<TestObligation[]>;
  close(): Promise<void>;
}

export const DEFAULT_MAX_DEPTH = 4;
export const MAX_QUERY_DEPTH = 8;
export const DEFAULT_QUERY_LIMIT = 50;
export const MAX_QUERY_LIMIT = 200;
export const DEFAULT_BATCH_SIZE = 250;
export const MAX_BATCH_SIZE = 1_000;

export function normalizeQuery(query: GraphQuery): Required<GraphQuery> {
  if (!query.repositoryId.trim()) {
    throw new Error("repositoryId is required");
  }
  if (query.changedSymbolIds.length === 0) {
    return {
      ...query,
      changedSymbolIds: [],
      maxDepth: DEFAULT_MAX_DEPTH,
      limit: DEFAULT_QUERY_LIMIT,
      expectedIngestionKey: query.expectedIngestionKey ?? "",
    };
  }

  const maxDepth = Math.floor(query.maxDepth ?? DEFAULT_MAX_DEPTH);
  const limit = Math.floor(query.limit ?? DEFAULT_QUERY_LIMIT);
  if (maxDepth < 1 || maxDepth > MAX_QUERY_DEPTH) {
    throw new Error(`maxDepth must be between 1 and ${MAX_QUERY_DEPTH}`);
  }
  if (limit < 1 || limit > MAX_QUERY_LIMIT) {
    throw new Error(`limit must be between 1 and ${MAX_QUERY_LIMIT}`);
  }

  return {
    repositoryId: query.repositoryId,
    changedSymbolIds: [...new Set(query.changedSymbolIds)],
    maxDepth,
    limit,
    expectedIngestionKey: query.expectedIngestionKey ?? "",
  };
}

export function normalizeBatchSize(batchSize = DEFAULT_BATCH_SIZE): number {
  const normalized = Math.floor(batchSize);
  if (normalized < 1 || normalized > MAX_BATCH_SIZE) {
    throw new Error(`batchSize must be between 1 and ${MAX_BATCH_SIZE}`);
  }
  return normalized;
}
