import { createHash } from "node:crypto";
import neo4j from "neo4j-driver";
import type { EdgeKind, NodeKind, SourceLocation } from "@patchproof/shared";

/**
 * Edge kinds recognized by HydraDB ingestion, native traversal, and reverse
 * fan-out. Shared by the Cypher-based ingest/read paths in `hydradb.ts` and
 * the native `algo.SSpaths` path retrieval in `native-paths.ts` so both stay
 * in sync with the domain `EdgeKind` union.
 */
export const EDGE_KINDS = [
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

/**
 * Node kinds recognized by HydraDB ingestion and native path decoding,
 * mirroring the domain `NodeKind` union so native procedure output can be
 * validated at runtime.
 */
export const NODE_KINDS = [
  "repository",
  "file",
  "symbol",
  "entrypoint",
  "config",
  "test",
  "patch",
] as const satisfies readonly NodeKind[];

export type VertexId = ReturnType<typeof neo4j.int>;

/**
 * Deterministic, repository-namespaced integer identity for a domain graph
 * id. HydraDB's native vertex storage requires a non-negative integer `id`
 * property, so every node and edge endpoint is addressed through this hash
 * instead of the raw domain id string.
 */
export function vertexId(repositoryId: string, graphId: string): VertexId {
  const digest = createHash("sha256")
    .update(repositoryId)
    .update("\0")
    .update(graphId)
    .digest("hex")
    .slice(0, 13);
  return neo4j.int(Number.parseInt(digest, 16));
}

export function asNumber(value: unknown): number {
  if (neo4j.isInt(value)) {
    return value.toNumber();
  }
  return Number(value ?? 0);
}

export function readLocation(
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
