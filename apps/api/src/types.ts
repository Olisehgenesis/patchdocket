import type {
  ChangedSymbol,
  GraphNode,
  RepositoryGraph,
  SourceLocation,
} from "@patchproof/shared";

export interface RepositoryAnalyzer {
  analyzeRepository(options: {
    repositoryPath: string;
    revision?: string;
    exclude?: readonly string[];
  }): Promise<RepositoryGraph>;
  mapUnifiedDiffToSymbols(
    unifiedDiff: string,
    nodes: readonly GraphNode[],
  ): {
    changedSymbols: ChangedSymbol[];
    unsupportedChanges: SourceLocation[];
  };
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export class RequestError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "RequestError";
  }
}
