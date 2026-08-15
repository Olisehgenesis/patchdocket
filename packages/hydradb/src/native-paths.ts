import neo4j from "neo4j-driver";
import type { EdgeKind, EvidencePath, GraphEdge, GraphNode, NodeKind } from "@patchproof/shared";

import { EDGE_KINDS, NODE_KINDS, readLocation, vertexId } from "./graph-model.js";
import { dedupePaths, scorePath } from "./traversal.js";
import type { GraphQuery } from "./types.js";
import { MAX_QUERY_LIMIT, normalizeQuery } from "./types.js";

/**
 * Native path retrieval for production HydraDB evidence lookups.
 *
 * This replaces client-side one-hop fan-out (repeatedly querying `incoming`
 * edges and stitching frontiers together in JS) with HydraDB's own bounded
 * `algo.SSpaths` procedure: a single call per changed symbol returns whole,
 * server-side-bounded paths that are then decoded into the existing
 * `EvidencePath` contract. `InMemoryGraphStore` keeps the original reader-based
 * traversal in `traversal.ts` as the deterministic test/reference
 * implementation; this module is HydraDB-specific.
 *
 * The exact `algo.SSpaths` call shape below (parameter names, required
 * `relTypes` list, `relDirection` values, and the native path value shape) was
 * verified directly against the pinned live HydraDB image. Anything the
 * decoder cannot confidently interpret throws instead of silently degrading.
 */

/** How many extra candidate paths to request per root, above the caller's
 * requested `limit`, to give the global dedupe/rank step enough headroom.
 * Bounded by `MAX_NATIVE_PATH_COUNT` so a single call can never request an
 * unbounded number of results from HydraDB. */
const NATIVE_OVER_FETCH_MULTIPLIER = 4;
const MAX_NATIVE_PATH_COUNT = MAX_QUERY_LIMIT * NATIVE_OVER_FETCH_MULTIPLIER;

/**
 * Minimal structural shape of a neo4j-driver `Node` value as embedded in a
 * native `Path`. Duck-typed (rather than importing `neo4j-driver`'s `Node`
 * class) so tests can supply plain fake values without a live Bolt connection.
 */
export interface NativePathNodeValue {
  readonly identity: unknown;
  readonly properties: Readonly<Record<string, unknown>>;
}

/** Minimal structural shape of a neo4j-driver `Relationship` value. */
export interface NativePathRelationshipValue {
  readonly type: string;
  readonly start: unknown;
  readonly end: unknown;
  readonly properties: Readonly<Record<string, unknown>>;
}

/** Minimal structural shape of a neo4j-driver `PathSegment` value. */
export interface NativePathSegmentValue {
  readonly start: NativePathNodeValue;
  readonly relationship: NativePathRelationshipValue;
  readonly end: NativePathNodeValue;
}

/** Minimal structural shape of a neo4j-driver `Path` value. */
export interface NativePathValue {
  readonly start: NativePathNodeValue;
  readonly end: NativePathNodeValue;
  readonly segments: readonly NativePathSegmentValue[];
  readonly length: number;
}

/** Minimal structural shape of a neo4j-driver `Record`. */
export interface NativePathRecord {
  get(key: "path"): unknown;
}

/**
 * Minimal structural shape of a neo4j-driver `Session` (or any equivalent
 * Bolt query runner). `HydraDbGraphStore` passes its real driver session;
 * tests can pass a fake with a stubbed `run`.
 */
export interface NativePathRunner {
  run(
    query: string,
    params: Record<string, unknown>,
  ): Promise<{ records: readonly NativePathRecord[] }>;
}

const RELATIONSHIP_TYPES_LITERAL = EDGE_KINDS.map((kind) => `'${kind}'`).join(", ");

/**
 * `algo.SSpaths` call shape, confirmed against the pinned live HydraDB image:
 * - first (and only) argument is a map literal, not a parenthesized node
 *   pattern or a bound `$params` object (composite parameters are only valid
 *   as UNWIND input);
 * - `sourceNode` must be the vertex's native integer id;
 * - `relTypes` must be a non-empty list of relationship type literals;
 * - `relDirection` must be `incoming`, `outgoing`, or `both`; `incoming` walks
 *   from `sourceNode` backwards along edges that point at it, which is what
 *   "what can reach this changed symbol" requires;
 * - `maxLen` bounds hop count (native admission control caps this at 16);
 * - `pathCount` bounds how many paths are returned per call (without it only
 *   a single shortest path is returned); `resultLimit` is an additional cap
 *   enforced on top of `pathCount`. Both are set to the same bounded value.
 */
function buildSSpathsQuery(): string {
  return `CALL algo.SSpaths({sourceNode: $sourceNode, relTypes: [${RELATIONSHIP_TYPES_LITERAL}], maxLen: $maxLen, relDirection: 'incoming', pathCount: $pathCount, resultLimit: $resultLimit}) YIELD path RETURN path`;
}

function identityKey(value: unknown): string {
  return neo4j.isInt(value) ? value.toString() : String(value);
}

function isEdgeKind(value: string): value is EdgeKind {
  return (EDGE_KINDS as readonly string[]).includes(value);
}

function isNodeKind(value: string): value is NodeKind {
  return (NODE_KINDS as readonly string[]).includes(value);
}

function asNativePath(value: unknown): NativePathValue {
  if (
    typeof value !== "object" ||
    value === null ||
    !("segments" in value) ||
    !Array.isArray((value as { segments: unknown }).segments) ||
    !("start" in value) ||
    !("end" in value)
  ) {
    throw new Error(
      "HydraDB algo.SSpaths returned a value that could not be decoded as a native path",
    );
  }
  return value as NativePathValue;
}

function decodeNode(node: NativePathNodeValue, repositoryId: string): GraphNode {
  if (typeof node !== "object" || node === null || typeof node.properties !== "object") {
    throw new Error("HydraDB native path node is missing properties");
  }
  const props = node.properties;
  const graphId = props.graphId;
  if (typeof graphId !== "string" || graphId.length === 0) {
    throw new Error("HydraDB native path node is missing a graphId property");
  }
  if (props.repositoryId !== repositoryId) {
    throw new Error(
      `HydraDB native path node ${graphId} belongs to repository ${String(props.repositoryId)}, expected ${repositoryId}`,
    );
  }
  const kind = props.kind;
  if (typeof kind !== "string" || !isNodeKind(kind)) {
    throw new Error(
      `HydraDB native path node ${graphId} has an unrecognized kind: ${String(kind)}`,
    );
  }
  const label = props.label;
  if (typeof label !== "string") {
    throw new Error(`HydraDB native path node ${graphId} is missing a label property`);
  }
  const metadataJson = typeof props.metadataJson === "string" ? props.metadataJson : "{}";
  let metadata: NonNullable<GraphNode["metadata"]>;
  try {
    metadata = JSON.parse(metadataJson) as NonNullable<GraphNode["metadata"]>;
  } catch (error) {
    throw new Error(`HydraDB native path node ${graphId} has invalid metadataJson`, {
      cause: error,
    });
  }
  const location = readLocation(props.locationPath, props.locationStartLine, props.locationEndLine);
  return {
    id: graphId,
    kind,
    label,
    ...(location ? { location } : {}),
    metadata,
  };
}

function decodeEdge(
  relationship: NativePathRelationshipValue,
  fromNode: GraphNode,
  toNode: GraphNode,
  repositoryId: string,
): GraphEdge {
  const props = relationship.properties;
  const graphId = props.graphId;
  if (typeof graphId !== "string" || graphId.length === 0) {
    throw new Error("HydraDB native path relationship is missing a graphId property");
  }
  if (props.repositoryId !== repositoryId) {
    throw new Error(
      `HydraDB native path edge ${graphId} belongs to repository ${String(props.repositoryId)}, expected ${repositoryId}`,
    );
  }
  if (!isEdgeKind(relationship.type)) {
    throw new Error(
      `HydraDB native path edge ${graphId} has an unrecognized relationship type: ${relationship.type}`,
    );
  }
  const confidence = Number(props.confidence);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new Error(`HydraDB native path edge ${graphId} has an invalid confidence value`);
  }
  const evidence = readLocation(props.evidencePath, props.evidenceStartLine, props.evidenceEndLine);
  return {
    id: graphId,
    kind: relationship.type,
    from: fromNode.id,
    to: toNode.id,
    confidence,
    ...(evidence ? { evidence } : {}),
  };
}

/**
 * Decodes one native `algo.SSpaths` path (queried with `relDirection:
 * 'incoming'` from the changed symbol) into an `EvidencePath`.
 *
 * The native path's own traversal order runs from `sourceNode` (the changed
 * symbol) outward to the farthest affected ancestor, e.g.
 * `changed <- caller <- entrypoint`. The `EvidencePath` contract expects the
 * opposite, causal order: `[ancestor, ..., changed]`. Each segment's
 * `relationship.start`/`relationship.end` always reflect the *physical* edge
 * direction regardless of traversal direction, so edges are rebuilt from
 * those identities (never assumed from traversal order) and the whole chain
 * is reversed for the final result. No path is invented: every node and edge
 * comes directly from the native path value, and any shape HydraDB returns
 * that this function cannot confidently interpret causes it to throw rather
 * than fall back silently.
 */
function decodeEvidencePath(
  rawPath: unknown,
  repositoryId: string,
  changedSymbolId: string,
): EvidencePath | undefined {
  const path = asNativePath(rawPath);
  if (path.segments.length === 0) {
    // A zero-hop path is just the changed symbol itself; it carries no
    // incoming evidence and is not a claim about anything reaching it.
    return undefined;
  }

  const traversalNodes: GraphNode[] = [decodeNode(path.start, repositoryId)];
  const traversalIdentities: unknown[] = [path.start.identity];
  for (const segment of path.segments) {
    traversalNodes.push(decodeNode(segment.end, repositoryId));
    traversalIdentities.push(segment.end.identity);
  }

  const segmentEdges: GraphEdge[] = path.segments.map((segment, index) => {
    const segmentStartKey = identityKey(segment.start.identity);
    const segmentEndKey = identityKey(segment.end.identity);
    if (
      segmentStartKey !== identityKey(traversalIdentities[index]) ||
      segmentEndKey !== identityKey(traversalIdentities[index + 1])
    ) {
      throw new Error(
        "HydraDB native path segment does not chain to the previously decoded node",
      );
    }
    const startNode = traversalNodes[index];
    const endNode = traversalNodes[index + 1];
    if (!startNode || !endNode) {
      throw new Error("HydraDB native path segment references an undecoded node");
    }
    const relStartKey = identityKey(segment.relationship.start);
    const relEndKey = identityKey(segment.relationship.end);
    if (relStartKey === segmentStartKey && relEndKey === segmentEndKey) {
      return decodeEdge(segment.relationship, startNode, endNode, repositoryId);
    }
    if (relStartKey === segmentEndKey && relEndKey === segmentStartKey) {
      return decodeEdge(segment.relationship, endNode, startNode, repositoryId);
    }
    throw new Error(
      "HydraDB native path relationship endpoints do not match its segment's nodes",
    );
  });

  const causalNodes = [...traversalNodes].reverse();
  const causalEdges = [...segmentEdges].reverse();

  const terminal = causalNodes.at(-1);
  if (terminal === undefined || terminal.id !== changedSymbolId) {
    throw new Error(
      `HydraDB native path for changed symbol ${changedSymbolId} terminates at ${
        terminal?.id ?? "an undecoded node"
      } instead`,
    );
  }
  const root = causalNodes[0];
  if (root === undefined) {
    throw new Error("HydraDB native path has no root node");
  }

  const confidence = causalEdges.reduce((product, edge) => product * edge.confidence, 1);
  const depth = causalEdges.length;
  return {
    nodes: causalNodes,
    edges: causalEdges,
    score: scorePath(confidence, depth),
    reason: `${root.label} reaches changed symbol ${terminal.label}`,
  };
}

/**
 * Retrieves bounded evidence paths for `query` directly from HydraDB's
 * native `algo.SSpaths` procedure, one call per changed symbol root. Results
 * are decoded into `EvidencePath[]`, deduplicated, ranked, and truncated to
 * `query.limit` using the same scoring/dedupe rules as the reader-based
 * reference traversal.
 */
export async function collectNativeEvidencePaths(
  runner: NativePathRunner,
  query: GraphQuery,
): Promise<EvidencePath[]> {
  const normalized = normalizeQuery(query);
  if (normalized.changedSymbolIds.length === 0) {
    return [];
  }

  const boundedPathCount = Math.min(
    normalized.limit * NATIVE_OVER_FETCH_MULTIPLIER,
    MAX_NATIVE_PATH_COUNT,
  );
  const cypher = buildSSpathsQuery();

  const paths: EvidencePath[] = [];
  for (const changedSymbolId of normalized.changedSymbolIds) {
    let result: { records: readonly NativePathRecord[] };
    try {
      result = await runner.run(cypher, {
        sourceNode: vertexId(normalized.repositoryId, changedSymbolId),
        maxLen: neo4j.int(normalized.maxDepth),
        pathCount: neo4j.int(boundedPathCount),
        resultLimit: neo4j.int(boundedPathCount),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `HydraDB algo.SSpaths query failed for changed symbol ${changedSymbolId}: ${detail}`,
        { cause: error },
      );
    }
    for (const record of result.records) {
      const decoded = decodeEvidencePath(
        record.get("path"),
        normalized.repositoryId,
        changedSymbolId,
      );
      if (decoded) {
        paths.push(decoded);
      }
    }
  }

  return dedupePaths(paths)
    .sort((left, right) => right.score - left.score)
    .slice(0, normalized.limit);
}
