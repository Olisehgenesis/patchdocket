import assert from "node:assert/strict";
import test from "node:test";
import neo4j from "neo4j-driver";
import type { GraphNode } from "@patchproof/shared";

import { collectNativeEvidencePaths, type NativePathNodeValue, type NativePathRunner, type NativePathValue } from "./native-paths.js";
import { vertexId } from "./graph-model.js";

const REPOSITORY_ID = "repo";

function nodeValue(id: number, node: GraphNode): NativePathNodeValue {
  return {
    identity: neo4j.int(id),
    properties: {
      graphId: node.id,
      repositoryId: REPOSITORY_ID,
      kind: node.kind,
      label: node.label,
      metadataJson: JSON.stringify(node.metadata ?? {}),
      locationPath: node.location?.path ?? "",
      locationStartLine: node.location?.startLine ?? 0,
      locationEndLine: node.location?.endLine ?? 0,
    },
  };
}

interface FakeEdge {
  id: string;
  kind: string;
  fromIdentity: number;
  toIdentity: number;
  confidence: number;
}

function edgeValue(edge: FakeEdge) {
  return {
    type: edge.kind,
    start: neo4j.int(edge.fromIdentity),
    end: neo4j.int(edge.toIdentity),
    properties: {
      graphId: edge.id,
      repositoryId: REPOSITORY_ID,
      confidence: edge.confidence,
      evidencePath: "",
      evidenceStartLine: 0,
      evidenceEndLine: 0,
    },
  };
}

/**
 * Builds a fake native `algo.SSpaths` path exactly matching the traversal-vs-
 * physical-direction quirk observed against the live HydraDB image: when
 * querying with `relDirection: 'incoming'` from a changed symbol, each
 * segment's `start`/`end` reflect *traversal order* (source outward to
 * ancestors), but `relationship.start`/`end` always reflect the edge's true
 * physical direction as created at ingest time.
 */
function fakePath(
  traversalNodes: NativePathNodeValue[],
  physicalEdges: FakeEdge[],
): NativePathValue {
  const segments = physicalEdges.map((edge, index) => ({
    start: traversalNodes[index]!,
    end: traversalNodes[index + 1]!,
    relationship: edgeValue(edge),
  }));
  return {
    start: traversalNodes[0]!,
    end: traversalNodes.at(-1)!,
    segments,
    length: segments.length,
  };
}

const changed: GraphNode = { id: "changed", kind: "symbol", label: "changed" };
const caller: GraphNode = { id: "caller", kind: "symbol", label: "caller" };
const entrypoint: GraphNode = { id: "entrypoint", kind: "entrypoint", label: "entrypoint" };

function makeRunner(
  pathsBySource: Map<string, NativePathValue[]>,
): NativePathRunner {
  return {
    async run(_query, params) {
      const sourceNode = params.sourceNode;
      const key = neo4j.isInt(sourceNode) ? sourceNode.toString() : String(sourceNode);
      const paths = pathsBySource.get(key) ?? [];
      return {
        records: paths.map((path) => ({
          get: (field: "path") => {
            assert.equal(field, "path");
            return path;
          },
        })),
      };
    },
  };
}

test("decodes a native incoming path into causal EvidencePath order with correct physical edge direction", async () => {
  // Real edges (as ingested): entrypoint -> caller -> changed. Queried with
  // relDirection: 'incoming' from `changed`, traversal order visits
  // changed -> caller -> entrypoint (the reverse of the physical/causal
  // order), while each relationship's own start/end keep pointing the way
  // they were ingested (entrypoint->caller, caller->changed).
  const changedNode = nodeValue(1, changed);
  const callerNode = nodeValue(2, caller);
  const entrypointNode = nodeValue(3, entrypoint);

  const path = fakePath(
    [changedNode, callerNode, entrypointNode],
    [
      { id: "calls", kind: "CALLS", fromIdentity: 2, toIdentity: 1, confidence: 0.9 },
      { id: "starts", kind: "STARTS_WITH", fromIdentity: 3, toIdentity: 2, confidence: 1 },
    ],
  );

  const sourceKey = vertexId(REPOSITORY_ID, "changed").toString();
  const runner = makeRunner(new Map([[sourceKey, [path]]]));

  const paths = await collectNativeEvidencePaths(runner, {
    repositoryId: REPOSITORY_ID,
    changedSymbolIds: ["changed"],
    maxDepth: 4,
    limit: 10,
  });
  assert.equal(paths.length, 1);
  const [evidence] = paths;
  assert.deepEqual(evidence?.nodes.map((n) => n.id), ["entrypoint", "caller", "changed"]);
  assert.equal(evidence?.edges.length, 2);
  assert.deepEqual(
    evidence?.edges.map((e) => [e.from, e.to]),
    [
      ["entrypoint", "caller"],
      ["caller", "changed"],
    ],
  );
  assert.ok(evidence && evidence.score > 0);
});

test("returns an empty result when there are no incoming paths (no error)", async () => {
  const sourceKey = vertexId(REPOSITORY_ID, "changed").toString();
  const runner = makeRunner(new Map([[sourceKey, []]]));

  const paths = await collectNativeEvidencePaths(runner, {
    repositoryId: REPOSITORY_ID,
    changedSymbolIds: ["changed"],
  });

  assert.deepEqual(paths, []);
});

test("throws explicitly when a native path node belongs to a different repository", async () => {
  const changedNode = nodeValue(1, changed);
  const foreignCaller: NativePathNodeValue = {
    identity: neo4j.int(2),
    properties: { ...nodeValue(2, caller).properties, repositoryId: "other-repo" },
  };
  const path = fakePath(
    [changedNode, foreignCaller],
    [{ id: "calls", kind: "CALLS", fromIdentity: 2, toIdentity: 1, confidence: 0.9 }],
  );
  const sourceKey = vertexId(REPOSITORY_ID, "changed").toString();
  const runner = makeRunner(new Map([[sourceKey, [path]]]));

  await assert.rejects(
    collectNativeEvidencePaths(runner, {
      repositoryId: REPOSITORY_ID,
      changedSymbolIds: ["changed"],
    }),
    /belongs to repository/,
  );
});

test("throws explicitly when a native path node has an unrecognized kind", async () => {
  const changedNode = nodeValue(1, changed);
  const badNode: NativePathNodeValue = {
    identity: neo4j.int(2),
    properties: { ...nodeValue(2, caller).properties, kind: "not-a-real-kind" },
  };
  const path = fakePath(
    [changedNode, badNode],
    [{ id: "calls", kind: "CALLS", fromIdentity: 2, toIdentity: 1, confidence: 0.9 }],
  );
  const sourceKey = vertexId(REPOSITORY_ID, "changed").toString();
  const runner = makeRunner(new Map([[sourceKey, [path]]]));

  await assert.rejects(
    collectNativeEvidencePaths(runner, {
      repositoryId: REPOSITORY_ID,
      changedSymbolIds: ["changed"],
    }),
    /unrecognized kind/,
  );
});

test("throws explicitly when a native path relationship endpoints do not match its segment nodes", async () => {
  const changedNode = nodeValue(1, changed);
  const callerNode = nodeValue(2, caller);
  const path = fakePath(
    [changedNode, callerNode],
    // relationship identities (10, 11) don't correspond to either segment
    // node (1, 2) — this must be treated as an undecodable shape, not
    // silently coerced.
    [{ id: "calls", kind: "CALLS", fromIdentity: 10, toIdentity: 11, confidence: 0.9 }],
  );
  const sourceKey = vertexId(REPOSITORY_ID, "changed").toString();
  const runner = makeRunner(new Map([[sourceKey, [path]]]));

  await assert.rejects(
    collectNativeEvidencePaths(runner, {
      repositoryId: REPOSITORY_ID,
      changedSymbolIds: ["changed"],
    }),
    /do not match its segment's nodes/,
  );
});

test("throws explicitly when the native path does not terminate at the requested changed symbol", async () => {
  const changedNode = nodeValue(1, changed);
  const callerNode = nodeValue(2, caller);
  const path = fakePath(
    [changedNode, callerNode],
    [{ id: "calls", kind: "CALLS", fromIdentity: 2, toIdentity: 1, confidence: 0.9 }],
  );
  // Key the fake runner by the *queried* symbol's vertex id (as the real
  // driver would respond to that query), while the path itself still
  // terminates at "changed" — simulating a native response that decodes to
  // the wrong terminal node for the query that was issued.
  const sourceKey = vertexId(REPOSITORY_ID, "some-other-symbol").toString();
  const runner = makeRunner(new Map([[sourceKey, [path]]]));

  await assert.rejects(
    collectNativeEvidencePaths(runner, {
      repositoryId: REPOSITORY_ID,
      changedSymbolIds: ["some-other-symbol"],
    }),
    /terminates at/,
  );
});

test("deduplicates and ranks multiple decoded native paths deterministically", async () => {
  const changedNode = nodeValue(1, changed);
  const callerNode = nodeValue(2, caller);
  const entrypointNode = nodeValue(3, entrypoint);

  const shortPath = fakePath(
    [changedNode, callerNode],
    [{ id: "calls", kind: "CALLS", fromIdentity: 2, toIdentity: 1, confidence: 0.9 }],
  );
  const longPath = fakePath(
    [changedNode, callerNode, entrypointNode],
    [
      { id: "calls", kind: "CALLS", fromIdentity: 2, toIdentity: 1, confidence: 0.9 },
      { id: "starts", kind: "STARTS_WITH", fromIdentity: 3, toIdentity: 2, confidence: 1 },
    ],
  );
  // Duplicate of shortPath must be deduped.
  const duplicateShortPath = fakePath(
    [nodeValue(1, changed), nodeValue(2, caller)],
    [{ id: "calls", kind: "CALLS", fromIdentity: 2, toIdentity: 1, confidence: 0.9 }],
  );

  const sourceKey = vertexId(REPOSITORY_ID, "changed").toString();
  const runner = makeRunner(
    new Map([[sourceKey, [shortPath, longPath, duplicateShortPath]]]),
  );

  const paths = await collectNativeEvidencePaths(runner, {
    repositoryId: REPOSITORY_ID,
    changedSymbolIds: ["changed"],
    limit: 10,
  });

  assert.equal(paths.length, 2);
  // Shorter/higher-confidence path (fewer hops) ranks first.
  assert.deepEqual(paths[0]?.nodes.map((n) => n.id), ["caller", "changed"]);
  assert.deepEqual(paths[1]?.nodes.map((n) => n.id), ["entrypoint", "caller", "changed"]);
});
