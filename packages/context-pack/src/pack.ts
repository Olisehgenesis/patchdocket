import { createHash } from "node:crypto";
import { constants as fileConstants } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type {
  ContextObligation,
  EvidencePath,
  GraphEdge,
  GraphNode,
  PatchAnalysis,
  SourceLocation,
  TestObligation,
} from "@patchproof/shared";

const SCHEMA_VERSION = "1.0";
const GENERATOR_VERSION = "0.1.0";
const DEFAULT_MAX_CHARACTERS = 16_000;
const DEFAULT_MAX_TOKENS = 4_000;
const CHARACTERS_PER_TOKEN = 4;

export type SourceLocationStatus =
  | "included"
  | "budget-excluded"
  | "missing"
  | "stale"
  | "unsafe"
  | "unreadable";

export interface BuildContextPackOptions {
  repositoryPath: string;
  maxCharacters?: number;
  maxTokens?: number;
}

export interface ContextPackBudget {
  maxCharacters: number;
  maxTokens: number;
  usedCharacters: number;
  estimatedTokens: number;
  charactersPerToken: number;
}

export interface SourceSnippet {
  id: string;
  path: string;
  startLine: number;
  endLine: number;
  content: string;
  characterCount: number;
  estimatedTokens: number;
  truncated: boolean;
  originalCharacterCount: number;
  references: string[];
}

export interface SourceLocationResolution {
  path: string;
  startLine: number;
  endLine: number;
  status: SourceLocationStatus;
  references: string[];
  snippetId?: string;
  detail?: string;
}

export interface ChangedSymbolSummary {
  symbolId: string;
  label: string;
  changeKind: "added" | "modified" | "deleted";
  location: SourceLocation;
  sourceStatus: SourceLocationStatus;
  snippetId?: string;
}

export interface ContextSummary {
  nodeId: string;
  label: string;
  kind: GraphNode["kind"];
  reason: string;
  score: number;
  location?: SourceLocation;
  sourceStatus?: SourceLocationStatus;
  snippetId?: string;
  evidencePathId: string;
}

export interface OwedTest {
  testId: string;
  label: string;
  command: string;
  reason: string;
  location?: SourceLocation;
  sourceStatus?: SourceLocationStatus;
  snippetId?: string;
  evidencePathId: string;
}

export interface EvidencePathNode {
  id: string;
  kind: GraphNode["kind"];
  label: string;
  location?: SourceLocation;
  metadata?: Record<string, string | number | boolean>;
}

export interface EvidencePathEdge {
  id: string;
  kind: GraphEdge["kind"];
  from: string;
  to: string;
  confidence: number;
  evidence?: SourceLocation;
}

export interface ContextPackEvidencePath {
  id: string;
  ownerType: "context" | "test";
  ownerId: string;
  reason: string;
  score: number;
  nodes: EvidencePathNode[];
  edges: EvidencePathEdge[];
}

export interface UnsupportedChangeSummary {
  location: SourceLocation;
  sourceStatus: SourceLocationStatus;
  snippetId?: string;
}

export interface ContextPack {
  schemaVersion: typeof SCHEMA_VERSION;
  packHash: string;
  provenance: {
    generator: "@patchproof/context-pack";
    generatorVersion: string;
    analysisId: string;
    analysisHash: string;
    sourceFingerprint: string;
    repositoryId: string;
    revision: string;
    sourceRoot: ".";
    graphNodeCount: number;
    graphEdgeCount: number;
  };
  budget: ContextPackBudget;
  changedSymbols: ChangedSymbolSummary[];
  context: ContextSummary[];
  snippets: SourceSnippet[];
  sourceLocations: SourceLocationResolution[];
  owedTests: OwedTest[];
  evidencePaths: ContextPackEvidencePath[];
  unsupportedChanges: UnsupportedChangeSummary[];
}

interface SourceCandidate {
  location: SourceLocation;
  priority: number;
  score: number;
  references: Set<string>;
}

interface AvailableSource {
  candidate: SourceCandidate;
  status: "available";
  content: string;
}

interface UnavailableSource {
  candidate: SourceCandidate;
  status: Exclude<SourceLocationStatus, "included" | "budget-excluded">;
  detail: string;
}

type ResolvedSource = AvailableSource | UnavailableSource;

function compareText(left: string, right: string): number {
  return left.localeCompare(right, "en");
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .sort(([left], [right]) => compareText(left, right))
        .map(([key, entry]) => [key, canonicalize(entry)]),
    );
  }
  return value;
}

function canonicalJson(value: unknown, indentation?: number): string {
  return JSON.stringify(canonicalize(value), null, indentation);
}

function digest(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function locationKey(location: SourceLocation): string {
  return `${location.path}\0${location.startLine}\0${location.endLine}`;
}

function compareLocations(left: SourceLocation, right: SourceLocation): number {
  return (
    compareText(left.path, right.path) ||
    left.startLine - right.startLine ||
    left.endLine - right.endLine
  );
}

function compareCandidates(left: SourceCandidate, right: SourceCandidate): number {
  return (
    left.priority - right.priority ||
    right.score - left.score ||
    compareLocations(left.location, right.location)
  );
}

function validateBudget(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative safe integer`);
  }
  return value;
}

function characterCount(value: string): number {
  return Array.from(value).length;
}

function takeCharacters(value: string, count: number): string {
  return Array.from(value).slice(0, count).join("");
}

function estimateTokens(characters: number): number {
  return Math.ceil(characters / CHARACTERS_PER_TOKEN);
}

function isInsideRoot(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}

function isUnsafeSourcePath(sourcePath: string): boolean {
  if (
    sourcePath.length === 0 ||
    sourcePath.includes("\0") ||
    path.isAbsolute(sourcePath) ||
    path.win32.isAbsolute(sourcePath)
  ) {
    return true;
  }
  return sourcePath.split(/[\\/]+/u).some((segment) => segment === "..");
}

function errorCode(error: unknown): string | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
  ) {
    return error.code;
  }
  return undefined;
}

async function resolveSource(
  repositoryRoot: string,
  candidate: SourceCandidate,
): Promise<ResolvedSource> {
  const { location } = candidate;
  if (isUnsafeSourcePath(location.path)) {
    return {
      candidate,
      status: "unsafe",
      detail: "Path is absolute, empty, or contains a parent-directory segment.",
    };
  }

  const requestedPath = path.resolve(repositoryRoot, location.path);
  if (!isInsideRoot(repositoryRoot, requestedPath)) {
    return {
      candidate,
      status: "unsafe",
      detail: "Resolved path is outside the repository root.",
    };
  }

  let canonicalPath: string;
  try {
    canonicalPath = await realpath(requestedPath);
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") {
      return {
        candidate,
        status: "missing",
        detail: "Source file does not exist at the analyzed location.",
      };
    }
    return {
      candidate,
      status: "unreadable",
      detail: `Source path could not be resolved${code === undefined ? "." : ` (${code}).`}`,
    };
  }

  if (!isInsideRoot(repositoryRoot, canonicalPath)) {
    return {
      candidate,
      status: "unsafe",
      detail: "Source path resolves through a symlink outside the repository root.",
    };
  }

  let sourceHandle;
  try {
    sourceHandle = await open(
      canonicalPath,
      fileConstants.O_RDONLY | fileConstants.O_NOFOLLOW,
    );
    const openedStat = await sourceHandle.stat();
    if (!openedStat.isFile()) {
      return {
        candidate,
        status: "unreadable",
        detail: "Source location does not resolve to a regular file.",
      };
    }

    const canonicalPathAfterOpen = await realpath(requestedPath);
    if (
      canonicalPathAfterOpen !== canonicalPath ||
      !isInsideRoot(repositoryRoot, canonicalPathAfterOpen)
    ) {
      return {
        candidate,
        status: "unsafe",
        detail: "Source path changed or escaped the repository while it was opened.",
      };
    }
    const currentStat = await stat(canonicalPathAfterOpen);
    if (
      currentStat.dev !== openedStat.dev ||
      currentStat.ino !== openedStat.ino
    ) {
      return {
        candidate,
        status: "unsafe",
        detail: "Source file changed between path validation and opening.",
      };
    }

    const source = await sourceHandle.readFile({ encoding: "utf8" });
    const lines = source.split(/\r?\n/u);
    if (
      !Number.isSafeInteger(location.startLine) ||
      !Number.isSafeInteger(location.endLine) ||
      location.startLine < 1 ||
      location.endLine < location.startLine ||
      location.endLine > lines.length
    ) {
      return {
        candidate,
        status: "stale",
        detail: `Analyzed line range ${location.startLine}-${location.endLine} is outside the current file's 1-${lines.length} range.`,
      };
    }
    return {
      candidate,
      status: "available",
      content: lines.slice(location.startLine - 1, location.endLine).join("\n"),
    };
  } catch (error) {
    const code = errorCode(error);
    if (code === "ENOENT" || code === "ENOTDIR") {
      return {
        candidate,
        status: "missing",
        detail: "Source file disappeared before it could be read.",
      };
    }
    if (code === "ELOOP") {
      return {
        candidate,
        status: "unsafe",
        detail: "Source file became a symlink while it was opened.",
      };
    }
    return {
      candidate,
      status: "unreadable",
      detail: `Source file could not be read${code === undefined ? "." : ` (${code}).`}`,
    };
  } finally {
    await sourceHandle?.close();
  }
}

function copyLocation(location: SourceLocation): SourceLocation {
  return {
    path: location.path,
    startLine: location.startLine,
    endLine: location.endLine,
  };
}

function copyNode(node: GraphNode): EvidencePathNode {
  return {
    id: node.id,
    kind: node.kind,
    label: node.label,
    ...(node.location === undefined ? {} : { location: copyLocation(node.location) }),
    ...(node.metadata === undefined ? {} : { metadata: { ...node.metadata } }),
  };
}

function copyEdge(edge: GraphEdge): EvidencePathEdge {
  return {
    id: edge.id,
    kind: edge.kind,
    from: edge.from,
    to: edge.to,
    confidence: edge.confidence,
    ...(edge.evidence === undefined ? {} : { evidence: copyLocation(edge.evidence) }),
  };
}

function makeEvidencePath(
  ownerType: "context" | "test",
  ownerId: string,
  pathValue: EvidencePath,
): ContextPackEvidencePath {
  const pathBody = {
    ownerType,
    ownerId,
    reason: pathValue.reason,
    score: pathValue.score,
    nodes: pathValue.nodes.map(copyNode),
    edges: pathValue.edges.map(copyEdge),
  };
  return {
    id: `evidence-${digest(pathBody).slice(0, 16)}`,
    ...pathBody,
  };
}

function semanticAnalysis(analysis: PatchAnalysis): unknown {
  return {
    analysisId: analysis.analysisId,
    repositoryId: analysis.repositoryId,
    revision: analysis.revision,
    changedSymbols: [...analysis.changedSymbols].sort(
      (left, right) =>
        compareLocations(left.location, right.location) ||
        compareText(left.symbolId, right.symbolId) ||
        compareText(left.changeKind, right.changeKind),
    ),
    context: [...analysis.context].sort(compareContext),
    tests: [...analysis.tests].sort(compareTests),
    unsupportedChanges: [...analysis.unsupportedChanges].sort(compareLocations),
    graphNodeCount: analysis.metrics.graphNodeCount,
    graphEdgeCount: analysis.metrics.graphEdgeCount,
  };
}

function addPathCandidates(
  addCandidate: (
    location: SourceLocation,
    priority: number,
    score: number,
    reference: string,
  ) => void,
  pathValue: EvidencePath,
  referencePrefix: string,
): void {
  pathValue.nodes.forEach((node, index) => {
    if (node.location !== undefined) {
      addCandidate(
        node.location,
        3,
        pathValue.score,
        `${referencePrefix}:node:${index}:${node.id}`,
      );
    }
  });
  pathValue.edges.forEach((edge, index) => {
    if (edge.evidence !== undefined) {
      addCandidate(
        edge.evidence,
        3,
        pathValue.score,
        `${referencePrefix}:edge:${index}:${edge.id}`,
      );
    }
  });
}

function collectSymbolLabels(analysis: PatchAnalysis): Map<string, string> {
  const labels = new Map<string, string>();
  const collect = (pathValue: EvidencePath): void => {
    for (const node of pathValue.nodes) labels.set(node.id, node.label);
  };
  analysis.context.forEach((obligation) => {
    labels.set(obligation.node.id, obligation.node.label);
    collect(obligation.path);
  });
  analysis.tests.forEach((obligation) => {
    labels.set(obligation.test.id, obligation.test.label);
    collect(obligation.path);
  });
  return labels;
}

function compareContext(
  left: ContextObligation,
  right: ContextObligation,
): number {
  return (
    right.score - left.score ||
    compareText(left.node.id, right.node.id) ||
    compareText(left.reason, right.reason)
  );
}

function compareTests(left: TestObligation, right: TestObligation): number {
  return (
    compareText(left.command, right.command) ||
    compareText(left.test.id, right.test.id) ||
    compareText(left.reason, right.reason)
  );
}

export async function buildContextPack(
  analysis: PatchAnalysis,
  options: BuildContextPackOptions,
): Promise<ContextPack> {
  const maxCharacters = validateBudget(
    options.maxCharacters ?? DEFAULT_MAX_CHARACTERS,
    "maxCharacters",
  );
  const maxTokens = validateBudget(
    options.maxTokens ?? DEFAULT_MAX_TOKENS,
    "maxTokens",
  );
  const repositoryRoot = await realpath(options.repositoryPath);
  const repositoryStat = await stat(repositoryRoot);
  if (!repositoryStat.isDirectory()) {
    throw new Error("repositoryPath must resolve to a directory");
  }

  const candidatesByLocation = new Map<string, SourceCandidate>();
  const addCandidate = (
    location: SourceLocation,
    priority: number,
    score: number,
    reference: string,
  ): void => {
    const key = locationKey(location);
    const existing = candidatesByLocation.get(key);
    if (existing !== undefined) {
      existing.priority = Math.min(existing.priority, priority);
      existing.score = Math.max(existing.score, score);
      existing.references.add(reference);
      return;
    }
    candidatesByLocation.set(key, {
      location: copyLocation(location),
      priority,
      score,
      references: new Set([reference]),
    });
  };

  analysis.changedSymbols.forEach((symbol) => {
    addCandidate(
      symbol.location,
      0,
      1,
      `changed-symbol:${symbol.symbolId}`,
    );
  });
  analysis.context.forEach((obligation) => {
    if (obligation.node.location !== undefined) {
      addCandidate(
        obligation.node.location,
        1,
        obligation.score,
        `context:${obligation.node.id}`,
      );
    }
    addPathCandidates(
      addCandidate,
      obligation.path,
      `context:${obligation.node.id}:evidence`,
    );
  });
  analysis.tests.forEach((obligation) => {
    if (obligation.test.location !== undefined) {
      addCandidate(
        obligation.test.location,
        2,
        obligation.path.score,
        `test:${obligation.test.id}`,
      );
    }
    addPathCandidates(
      addCandidate,
      obligation.path,
      `test:${obligation.test.id}:evidence`,
    );
  });
  analysis.unsupportedChanges.forEach((location) => {
    addCandidate(
      location,
      4,
      0,
      `unsupported-change:${digest(location).slice(0, 16)}`,
    );
  });

  const orderedCandidates = [...candidatesByLocation.values()].sort(compareCandidates);
  const resolvedSources: ResolvedSource[] = [];
  for (const candidate of orderedCandidates) {
    resolvedSources.push(await resolveSource(repositoryRoot, candidate));
  }

  let usedCharacters = 0;
  let usedTokens = 0;
  const snippets: SourceSnippet[] = [];
  const sourceLocations: SourceLocationResolution[] = [];
  const resolutionByLocation = new Map<string, SourceLocationResolution>();

  for (const resolved of resolvedSources) {
    const references = [...resolved.candidate.references].sort(compareText);
    const base = {
      path: resolved.candidate.location.path,
      startLine: resolved.candidate.location.startLine,
      endLine: resolved.candidate.location.endLine,
      references,
    };
    if (resolved.status !== "available") {
      const resolution: SourceLocationResolution = {
        ...base,
        status: resolved.status,
        detail: resolved.detail,
      };
      sourceLocations.push(resolution);
      resolutionByLocation.set(locationKey(resolved.candidate.location), resolution);
      continue;
    }

    const originalCharacterCount = characterCount(resolved.content);
    const remainingCharacters = maxCharacters - usedCharacters;
    const remainingTokens = maxTokens - usedTokens;
    const allowedCharacters = Math.max(
      0,
      Math.min(remainingCharacters, remainingTokens * CHARACTERS_PER_TOKEN),
    );
    if (originalCharacterCount > 0 && allowedCharacters === 0) {
      const resolution: SourceLocationResolution = {
        ...base,
        status: "budget-excluded",
        detail: "No source budget remained when this ordered location was reached.",
      };
      sourceLocations.push(resolution);
      resolutionByLocation.set(locationKey(resolved.candidate.location), resolution);
      continue;
    }

    const content = takeCharacters(resolved.content, allowedCharacters);
    const includedCharacters = characterCount(content);
    const includedTokens = estimateTokens(includedCharacters);
    const snippetId = `snippet-${digest({
      location: resolved.candidate.location,
      content,
    }).slice(0, 16)}`;
    const snippet: SourceSnippet = {
      id: snippetId,
      ...copyLocation(resolved.candidate.location),
      content,
      characterCount: includedCharacters,
      estimatedTokens: includedTokens,
      truncated: includedCharacters < originalCharacterCount,
      originalCharacterCount,
      references,
    };
    snippets.push(snippet);
    usedCharacters += includedCharacters;
    usedTokens += includedTokens;
    const resolution: SourceLocationResolution = {
      ...base,
      status: "included",
      snippetId,
      ...(snippet.truncated
        ? { detail: "Snippet was truncated to fit the remaining source budget." }
        : {}),
    };
    sourceLocations.push(resolution);
    resolutionByLocation.set(locationKey(resolved.candidate.location), resolution);
  }

  const sourceFor = (
    location: SourceLocation | undefined,
  ): SourceLocationResolution | undefined =>
    location === undefined
      ? undefined
      : resolutionByLocation.get(locationKey(location));

  const evidencePaths = [
    ...analysis.context.map((obligation) =>
      makeEvidencePath("context", obligation.node.id, obligation.path),
    ),
    ...analysis.tests.map((obligation) =>
      makeEvidencePath("test", obligation.test.id, obligation.path),
    ),
  ].sort(
    (left, right) =>
      compareText(left.ownerType, right.ownerType) ||
      compareText(left.ownerId, right.ownerId) ||
      compareText(left.id, right.id),
  );
  const evidenceIdFor = new Map(
    evidencePaths.map((pathValue) => [
      `${pathValue.ownerType}\0${pathValue.ownerId}`,
      pathValue.id,
    ]),
  );
  const symbolLabels = collectSymbolLabels(analysis);

  const changedSymbols = analysis.changedSymbols
    .map((symbol): ChangedSymbolSummary => {
      const source = sourceFor(symbol.location);
      if (source === undefined) {
        throw new Error(`Internal error: unresolved changed symbol ${symbol.symbolId}`);
      }
      return {
        symbolId: symbol.symbolId,
        label: symbolLabels.get(symbol.symbolId) ?? symbol.symbolId,
        changeKind: symbol.changeKind,
        location: copyLocation(symbol.location),
        sourceStatus: source.status,
        ...(source.snippetId === undefined ? {} : { snippetId: source.snippetId }),
      };
    })
    .sort(
      (left, right) =>
        compareLocations(left.location, right.location) ||
        compareText(left.symbolId, right.symbolId) ||
        compareText(left.changeKind, right.changeKind),
    );

  const context = [...analysis.context].sort(compareContext).map((obligation) => {
    const source = sourceFor(obligation.node.location);
    const evidencePathId = evidenceIdFor.get(`context\0${obligation.node.id}`);
    if (evidencePathId === undefined) {
      throw new Error(`Internal error: missing context evidence for ${obligation.node.id}`);
    }
    return {
      nodeId: obligation.node.id,
      label: obligation.node.label,
      kind: obligation.node.kind,
      reason: obligation.reason,
      score: obligation.score,
      ...(obligation.node.location === undefined
        ? {}
        : { location: copyLocation(obligation.node.location) }),
      ...(source === undefined ? {} : { sourceStatus: source.status }),
      ...(source?.snippetId === undefined ? {} : { snippetId: source.snippetId }),
      evidencePathId,
    };
  });

  const owedTests = [...analysis.tests].sort(compareTests).map((obligation) => {
    const source = sourceFor(obligation.test.location);
    const evidencePathId = evidenceIdFor.get(`test\0${obligation.test.id}`);
    if (evidencePathId === undefined) {
      throw new Error(`Internal error: missing test evidence for ${obligation.test.id}`);
    }
    return {
      testId: obligation.test.id,
      label: obligation.test.label,
      command: obligation.command,
      reason: obligation.reason,
      ...(obligation.test.location === undefined
        ? {}
        : { location: copyLocation(obligation.test.location) }),
      ...(source === undefined ? {} : { sourceStatus: source.status }),
      ...(source?.snippetId === undefined ? {} : { snippetId: source.snippetId }),
      evidencePathId,
    };
  });

  const unsupportedChanges = analysis.unsupportedChanges
    .map((location): UnsupportedChangeSummary => {
      const source = sourceFor(location);
      if (source === undefined) {
        throw new Error(`Internal error: unresolved unsupported change ${location.path}`);
      }
      return {
        location: copyLocation(location),
        sourceStatus: source.status,
        ...(source.snippetId === undefined ? {} : { snippetId: source.snippetId }),
      };
    })
    .sort((left, right) => compareLocations(left.location, right.location));

  const packWithoutHash: Omit<ContextPack, "packHash"> = {
    schemaVersion: SCHEMA_VERSION,
    provenance: {
      generator: "@patchproof/context-pack" as const,
      generatorVersion: GENERATOR_VERSION,
      analysisId: analysis.analysisId,
      analysisHash: digest(semanticAnalysis(analysis)),
      sourceFingerprint: digest(
        resolvedSources.map((source) => ({
          location: source.candidate.location,
          status: source.status,
          ...(source.status === "available"
            ? { content: source.content }
            : { detail: source.detail }),
        })),
      ),
      repositoryId: analysis.repositoryId,
      revision: analysis.revision,
      sourceRoot: "." as const,
      graphNodeCount: analysis.metrics.graphNodeCount,
      graphEdgeCount: analysis.metrics.graphEdgeCount,
    },
    budget: {
      maxCharacters,
      maxTokens,
      usedCharacters,
      estimatedTokens: usedTokens,
      charactersPerToken: CHARACTERS_PER_TOKEN,
    },
    changedSymbols,
    context,
    snippets,
    sourceLocations,
    owedTests,
    evidencePaths,
    unsupportedChanges,
  };
  return {
    ...packWithoutHash,
    packHash: digest(packWithoutHash),
  };
}

export function verifyContextPackHash(pack: ContextPack): boolean {
  const { packHash, ...packWithoutHash } = pack;
  return digest(packWithoutHash) === packHash;
}

export function renderContextPackJson(pack: ContextPack): string {
  return `${canonicalJson(pack, 2)}\n`;
}

function markdownCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\n", "<br>");
}

function displayLocation(location: SourceLocation): string {
  return `${location.path}:${location.startLine}-${location.endLine}`;
}

function codeFence(content: string): string {
  const longestFence = Math.max(
    0,
    ...[...content.matchAll(/`+/gu)].map((match) => match[0].length),
  );
  return "`".repeat(Math.max(3, longestFence + 1));
}

export function renderContextPackMarkdown(pack: ContextPack): string {
  const lines: string[] = [
    "# PatchDocket Context Pack",
    "",
    `- Pack hash: \`${pack.packHash}\``,
    `- Analysis: \`${pack.provenance.analysisId}\``,
    `- Repository: \`${pack.provenance.repositoryId}\``,
    `- Revision: \`${pack.provenance.revision}\``,
    `- Source budget: ${pack.budget.usedCharacters}/${pack.budget.maxCharacters} characters, ${pack.budget.estimatedTokens}/${pack.budget.maxTokens} estimated tokens`,
    "",
    "## Changed symbols",
    "",
    "| Symbol | Change | Location | Source |",
    "| --- | --- | --- | --- |",
    ...pack.changedSymbols.map(
      (symbol) =>
        `| ${markdownCell(symbol.label)} (\`${markdownCell(symbol.symbolId)}\`) | ${symbol.changeKind} | \`${markdownCell(displayLocation(symbol.location))}\` | ${symbol.sourceStatus} |`,
    ),
    "",
    "## Ordered source snippets",
    "",
  ];

  if (pack.snippets.length === 0) lines.push("_No source snippets fit the pack._", "");
  for (const snippet of pack.snippets) {
    const fence = codeFence(snippet.content);
    lines.push(
      `### \`${snippet.path}:${snippet.startLine}-${snippet.endLine}\``,
      "",
      `Snippet \`${snippet.id}\` · ${snippet.characterCount} characters · ${snippet.estimatedTokens} estimated tokens${snippet.truncated ? " · truncated" : ""}`,
      "",
      fence,
      snippet.content,
      fence,
      "",
    );
  }

  lines.push(
    "## Context obligations",
    "",
    "| Node | Reason | Score | Evidence |",
    "| --- | --- | ---: | --- |",
    ...pack.context.map(
      (entry) =>
        `| ${markdownCell(entry.label)} (\`${markdownCell(entry.nodeId)}\`) | ${markdownCell(entry.reason)} | ${entry.score} | \`${entry.evidencePathId}\` |`,
    ),
    "",
    "## Owed tests and commands",
    "",
    "| Test | Command | Reason | Evidence |",
    "| --- | --- | --- | --- |",
    ...pack.owedTests.map(
      (test) =>
        `| ${markdownCell(test.label)} | \`${markdownCell(test.command)}\` | ${markdownCell(test.reason)} | \`${test.evidencePathId}\` |`,
    ),
    "",
    "## Exact evidence paths",
    "",
  );

  if (pack.evidencePaths.length === 0) lines.push("_No evidence paths._", "");
  for (const pathValue of pack.evidencePaths) {
    lines.push(
      `### \`${pathValue.id}\``,
      "",
      `${pathValue.ownerType} \`${pathValue.ownerId}\` · score ${pathValue.score} · ${pathValue.reason}`,
      "",
      "| Node | Kind | Label | Location |",
      "| --- | --- | --- | --- |",
      ...pathValue.nodes.map(
        (node) =>
          `| \`${node.id}\` | ${node.kind} | ${markdownCell(node.label)} | ${node.location === undefined ? "" : `\`${markdownCell(displayLocation(node.location))}\``} |`,
      ),
      "",
      "| Edge | From | To | Confidence | Evidence |",
      "| --- | --- | --- | ---: | --- |",
      ...pathValue.edges.map(
        (edge) =>
          `| ${edge.kind} (\`${edge.id}\`) | \`${edge.from}\` | \`${edge.to}\` | ${edge.confidence} | ${edge.evidence === undefined ? "" : `\`${markdownCell(displayLocation(edge.evidence))}\``} |`,
      ),
      "",
    );
  }

  lines.push(
    "## Unsupported changes",
    "",
    "| Location | Source |",
    "| --- | --- |",
    ...pack.unsupportedChanges.map(
      (change) =>
        `| \`${markdownCell(displayLocation(change.location))}\` | ${change.sourceStatus} |`,
    ),
    "",
    "## Source location resolution",
    "",
    "| Location | Status | Detail |",
    "| --- | --- | --- |",
    ...pack.sourceLocations.map(
      (source) =>
        `| \`${markdownCell(displayLocation(source))}\` | ${source.status} | ${markdownCell(source.detail ?? "")} |`,
    ),
    "",
    "## Provenance",
    "",
    `Generated by \`${pack.provenance.generator}@${pack.provenance.generatorVersion}\` from analysis digest \`${pack.provenance.analysisHash}\`. Source paths are repository-relative to \`${pack.provenance.sourceRoot}\`.`,
    "",
  );
  return `${lines.join("\n")}\n`;
}
