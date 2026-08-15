export type NodeKind =
  | "repository"
  | "file"
  | "symbol"
  | "entrypoint"
  | "config"
  | "test"
  | "patch";

export type EdgeKind =
  | "CONTAINS"
  | "DECLARES"
  | "CALLS"
  | "IMPORTS"
  | "IMPLEMENTS"
  | "EXTENDS"
  | "REFERENCES_TYPE"
  | "READS_CONFIG"
  | "STARTS_WITH"
  | "REGISTERS"
  | "DISPATCHES_TO"
  | "COVERS"
  | "MODIFIES";

export interface SourceLocation {
  path: string;
  startLine: number;
  endLine: number;
}

export interface GraphNode {
  id: string;
  kind: NodeKind;
  label: string;
  location?: SourceLocation;
  metadata?: Record<string, string | number | boolean>;
}

export interface GraphEdge {
  id: string;
  kind: EdgeKind;
  from: string;
  to: string;
  confidence: number;
  evidence?: SourceLocation;
}

export interface RepositoryGraph {
  repositoryId: string;
  revision: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface PatchInput {
  repositoryPath: string;
  revision: string;
  unifiedDiff: string;
}

export interface ChangedSymbol {
  symbolId: string;
  changeKind: "added" | "modified" | "deleted";
  location: SourceLocation;
}

export interface EvidencePath {
  nodes: GraphNode[];
  edges: GraphEdge[];
  score: number;
  reason: string;
}

export interface ContextObligation {
  node: GraphNode;
  reason: string;
  score: number;
  path: EvidencePath;
}

export interface TestObligation {
  test: GraphNode;
  command: string;
  reason: string;
  path: EvidencePath;
}

export interface PatchAnalysis {
  analysisId: string;
  repositoryId: string;
  revision: string;
  changedSymbols: ChangedSymbol[];
  context: ContextObligation[];
  tests: TestObligation[];
  unsupportedChanges: SourceLocation[];
  metrics: {
    analyzedAt: string;
    durationMs: number;
    graphNodeCount: number;
    graphEdgeCount: number;
  };
}

export interface IngestRepositoryRequest {
  repositoryPath: string;
  revision?: string;
}

export interface IngestRepositoryResponse {
  repositoryId: string;
  revision: string;
  nodeCount: number;
  edgeCount: number;
  durationMs: number;
}

export interface AnalyzePatchRequest extends PatchInput {
  maxDepth?: number;
  contextTokenBudget?: number;
}

/**
 * Analyzes a patch against a repository graph that has already been
 * ingested into the graph store, without re-reading or re-analyzing the
 * repository from disk and without re-ingesting it. `revision` must match
 * the revision the repository was ingested at.
 */
export interface AnalyzeIngestedPatchRequest {
  repositoryId: string;
  revision: string;
  unifiedDiff: string;
  maxDepth?: number;
  contextTokenBudget?: number;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  hydraDb: "connected" | "unavailable";
  version: string;
}
