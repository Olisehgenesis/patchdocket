import { randomUUID } from "node:crypto";
import type { GraphEdge, GraphNode, RepositoryGraph } from "@patchproof/shared";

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
  RepositorySnapshot,
} from "./types.js";
import { normalizeBatchSize } from "./types.js";

interface StoredGraph {
  revision: string;
  ingestionKey: string;
  nodes: Map<string, GraphNode>;
  edges: Map<string, GraphEdge>;
}

export class InMemoryGraphStore implements GraphStore, GraphReader {
  readonly #graphs = new Map<string, StoredGraph>();

  async health(): Promise<GraphHealth> {
    return { connected: true };
  }

  async ingest(graph: RepositoryGraph, options?: IngestOptions): Promise<GraphStats> {
    normalizeBatchSize(options?.batchSize);
    validateGraph(graph);
    this.#graphs.set(graph.repositoryId, {
      revision: graph.revision,
      ingestionKey: randomUUID(),
      nodes: new Map(graph.nodes.map((node) => [node.id, structuredClone(node)])),
      edges: new Map(graph.edges.map((edge) => [edge.id, structuredClone(edge)])),
    });
    return { nodeCount: graph.nodes.length, edgeCount: graph.edges.length };
  }

  async clear(repositoryId: string): Promise<void> {
    this.#graphs.delete(repositoryId);
  }

  async reset(): Promise<void> {
    this.#graphs.clear();
  }

  async stats(repositoryId: string): Promise<GraphStats> {
    const graph = this.#graphs.get(repositoryId);
    return {
      nodeCount: graph?.nodes.size ?? 0,
      edgeCount: graph?.edges.size ?? 0,
    };
  }

  async repository(repositoryId: string): Promise<RepositorySnapshot | undefined> {
    const graph = this.#graphs.get(repositoryId);
    if (!graph) {
      return undefined;
    }
    return {
      repositoryId,
      revision: graph.revision,
      ingestionKey: graph.ingestionKey,
      nodes: [...graph.nodes.values()].map((node) => structuredClone(node)),
    };
  }

  async evidencePaths(query: GraphQuery) {
    this.#assertIngestion(query);
    return collectEvidencePaths(this, query);
  }

  async contextObligations(query: GraphQuery) {
    this.#assertIngestion(query);
    return collectContextObligations(this, query);
  }

  async testObligations(query: GraphQuery) {
    this.#assertIngestion(query);
    return collectTestObligations(this, query);
  }

  #assertIngestion(query: GraphQuery): void {
    if (
      query.expectedIngestionKey !== undefined
      && this.#graphs.get(query.repositoryId)?.ingestionKey !== query.expectedIngestionKey
    ) {
      throw new Error(`Repository ${query.repositoryId} changed during patch analysis`);
    }
  }

  async nodes(repositoryId: string, ids: string[]): Promise<GraphNode[]> {
    const graph = this.#graphs.get(repositoryId);
    return ids.flatMap((id) => {
      const node = graph?.nodes.get(id);
      return node ? [structuredClone(node)] : [];
    });
  }

  async incoming(repositoryId: string, targetIds: string[]): Promise<IncomingFact[]> {
    const graph = this.#graphs.get(repositoryId);
    if (!graph) {
      return [];
    }
    const targets = new Set(targetIds);
    return [...graph.edges.values()].flatMap((edge) => {
      const source = graph.nodes.get(edge.from);
      const target = graph.nodes.get(edge.to);
      return targets.has(edge.to) && source && target
        ? [{ source: structuredClone(source), target: structuredClone(target), edge: structuredClone(edge) }]
        : [];
    });
  }

  async close(): Promise<void> {}
}

export function validateGraph(graph: RepositoryGraph): void {
  if (!graph.repositoryId.trim() || !graph.revision.trim()) {
    throw new Error("repositoryId and revision are required");
  }
  const nodeIds = new Set<string>();
  for (const node of graph.nodes) {
    if (!node.id.trim() || nodeIds.has(node.id)) {
      throw new Error(`Node IDs must be non-empty and unique: ${node.id}`);
    }
    nodeIds.add(node.id);
  }
  const edgeIds = new Set<string>();
  for (const edge of graph.edges) {
    if (!edge.id.trim() || edgeIds.has(edge.id)) {
      throw new Error(`Edge IDs must be non-empty and unique: ${edge.id}`);
    }
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
      throw new Error(`Edge ${edge.id} references a missing endpoint`);
    }
    if (!Number.isFinite(edge.confidence) || edge.confidence < 0 || edge.confidence > 1) {
      throw new Error(`Edge ${edge.id} confidence must be between 0 and 1`);
    }
    edgeIds.add(edge.id);
  }
}
