import type {
  ContextObligation,
  EvidencePath,
  GraphEdge,
  GraphNode,
  TestObligation,
} from "@patchproof/shared";

import type { GraphQuery } from "./types.js";
import { normalizeQuery } from "./types.js";

export interface IncomingFact {
  source: GraphNode;
  target: GraphNode;
  edge: GraphEdge;
}

export interface GraphReader {
  nodes(repositoryId: string, ids: string[]): Promise<GraphNode[]>;
  incoming(repositoryId: string, targetIds: string[]): Promise<IncomingFact[]>;
}

interface PendingPath {
  node: GraphNode;
  nodes: GraphNode[];
  edges: GraphEdge[];
  confidence: number;
}

export async function collectEvidencePaths(
  reader: GraphReader,
  input: GraphQuery,
): Promise<EvidencePath[]> {
  const query = normalizeQuery(input);
  if (query.changedSymbolIds.length === 0) {
    return [];
  }

  const roots = await reader.nodes(query.repositoryId, query.changedSymbolIds);
  let frontier: PendingPath[] = roots.map((node) => ({
    node,
    nodes: [node],
    edges: [],
    confidence: 1,
  }));
  const shortestDepth = new Map(roots.map((node) => [node.id, 0]));
  const paths: EvidencePath[] = [];

  for (let depth = 1; depth <= query.maxDepth && frontier.length > 0; depth += 1) {
    const facts = await reader.incoming(
      query.repositoryId,
      frontier.map(({ node }) => node.id),
    );
    const byTarget = new Map<string, IncomingFact[]>();
    for (const fact of facts) {
      const matches = byTarget.get(fact.target.id) ?? [];
      matches.push(fact);
      byTarget.set(fact.target.id, matches);
    }

    const next: PendingPath[] = [];
    for (const current of frontier) {
      for (const fact of byTarget.get(current.node.id) ?? []) {
        if (current.nodes.some((node) => node.id === fact.source.id)) {
          continue;
        }
        const priorDepth = shortestDepth.get(fact.source.id);
        if (priorDepth !== undefined && priorDepth < depth) {
          continue;
        }
        shortestDepth.set(fact.source.id, depth);

        const confidence = current.confidence * fact.edge.confidence;
        const candidate: PendingPath = {
          node: fact.source,
          nodes: [fact.source, ...current.nodes],
          edges: [fact.edge, ...current.edges],
          confidence,
        };
        next.push(candidate);
        paths.push({
          nodes: candidate.nodes,
          edges: candidate.edges,
          score: scorePath(confidence, depth),
          reason: `${fact.source.label} reaches changed symbol ${candidate.nodes.at(-1)?.label ?? candidate.nodes.at(-1)?.id}`,
        });
      }
    }
    frontier = next.slice(0, query.limit * 4);
  }

  return dedupePaths(paths)
    .sort((left, right) => right.score - left.score)
    .slice(0, query.limit);
}

export async function collectContextObligations(
  reader: GraphReader,
  query: GraphQuery,
): Promise<ContextObligation[]> {
  return contextObligationsFromPaths(await collectEvidencePaths(reader, query));
}

export async function collectTestObligations(
  reader: GraphReader,
  query: GraphQuery,
): Promise<TestObligation[]> {
  return testObligationsFromPaths(await collectEvidencePaths(reader, query));
}

/**
 * Derives ranked context obligations from an already-retrieved set of
 * evidence paths. Shared by the reader-based reference traversal above and
 * by HydraDB's native `algo.SSpaths` retrieval in `native-paths.ts`, so both
 * sources of evidence paths are turned into obligations identically.
 */
export function contextObligationsFromPaths(paths: EvidencePath[]): ContextObligation[] {
  const obligations = new Map<string, ContextObligation>();

  for (const path of paths) {
    const node = path.nodes[0];
    if (!node || node.kind === "repository" || node.kind === "patch" || node.kind === "test") {
      continue;
    }
    const candidate: ContextObligation = {
      node,
      reason: `${node.kind} ${node.label} can be affected by the changed symbol`,
      score: path.score,
      path,
    };
    if ((obligations.get(node.id)?.score ?? -1) < candidate.score) {
      obligations.set(node.id, candidate);
    }
  }

  return [...obligations.values()].sort((left, right) => right.score - left.score);
}

/**
 * Derives ranked test obligations from an already-retrieved set of evidence
 * paths. Shared by the reader-based reference traversal above and by
 * HydraDB's native `algo.SSpaths` retrieval in `native-paths.ts`.
 */
export function testObligationsFromPaths(paths: EvidencePath[]): TestObligation[] {
  const obligations = new Map<string, TestObligation>();

  for (const path of paths) {
    const test = path.nodes[0];
    if (!test || test.kind !== "test" || obligations.has(test.id)) {
      continue;
    }
    const configuredCommand = test.metadata?.command;
    const command =
      typeof configuredCommand === "string"
        ? configuredCommand
        : `npm test -- ${test.location?.path ?? test.label}`;
    obligations.set(test.id, {
      test,
      command,
      reason: `${test.label} covers a path to a changed symbol`,
      path,
    });
  }

  return [...obligations.values()].sort(
    (left, right) => right.path.score - left.path.score,
  );
}

export function scorePath(confidence: number, depth: number): number {
  return Number((confidence / (1 + (depth - 1) * 0.15)).toFixed(6));
}

export function dedupePaths(paths: EvidencePath[]): EvidencePath[] {
  const unique = new Map<string, EvidencePath>();
  for (const path of paths) {
    const key = `${path.nodes[0]?.id}:${path.nodes.at(-1)?.id}`;
    const previous = unique.get(key);
    if (!previous || previous.score < path.score) {
      unique.set(key, path);
    }
  }
  return [...unique.values()];
}
