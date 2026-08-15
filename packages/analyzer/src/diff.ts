import type { ChangedSymbol, GraphNode, SourceLocation } from "@patchproof/shared";

export type DiffChangeKind = "added" | "deleted";

export interface DiffRange extends SourceLocation {
  changeKind: DiffChangeKind;
}

export interface ChangedSymbolMapping {
  changedSymbols: ChangedSymbol[];
  unsupportedChanges: SourceLocation[];
}

function normalizeDiffPath(value: string): string | undefined {
  const path = value.split("\t", 1)[0]?.trim();
  if (!path || path === "/dev/null") {
    return undefined;
  }
  return path.replace(/^(?:a|b)\//, "").replaceAll("\\", "/");
}

function appendLine(
  ranges: DiffRange[],
  path: string | undefined,
  line: number,
  changeKind: DiffChangeKind,
): void {
  if (!path) {
    return;
  }
  const previous = ranges.at(-1);
  if (
    previous?.path === path &&
    previous.changeKind === changeKind &&
    previous.endLine + 1 === line
  ) {
    previous.endLine = line;
    return;
  }
  ranges.push({ path, startLine: line, endLine: line, changeKind });
}

export function parseUnifiedDiff(unifiedDiff: string): DiffRange[] {
  const ranges: DiffRange[] = [];
  let oldPath: string | undefined;
  let newPath: string | undefined;
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;

  for (const line of unifiedDiff.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      inHunk = false;
      oldPath = undefined;
      newPath = undefined;
      continue;
    }
    if (!inHunk && line.startsWith("--- ")) {
      oldPath = normalizeDiffPath(line.slice(4));
      continue;
    }
    if (!inHunk && line.startsWith("+++ ")) {
      newPath = normalizeDiffPath(line.slice(4));
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk || line.startsWith("\\ No newline at end of file")) {
      continue;
    }
    if (line.startsWith("+")) {
      appendLine(ranges, newPath, newLine, "added");
      newLine += 1;
    } else if (line.startsWith("-")) {
      appendLine(ranges, oldPath, oldLine, "deleted");
      oldLine += 1;
    } else {
      oldLine += 1;
      newLine += 1;
    }
  }

  return ranges;
}

function intersects(location: SourceLocation, range: DiffRange): boolean {
  return (
    location.path === range.path &&
    location.startLine <= range.endLine &&
    range.startLine <= location.endLine
  );
}

export function mapChangedRangesToSymbols(
  ranges: readonly DiffRange[],
  nodes: readonly GraphNode[],
): ChangedSymbolMapping {
  const symbols = nodes.filter(
    (node): node is GraphNode & { location: SourceLocation } =>
      node.kind === "symbol" && node.location !== undefined,
  );
  const kindsBySymbol = new Map<string, Set<DiffChangeKind>>();
  const unsupportedChanges: SourceLocation[] = [];

  for (const range of ranges) {
    const matches = symbols.filter((symbol) => intersects(symbol.location, range));
    if (matches.length === 0) {
      unsupportedChanges.push({
        path: range.path,
        startLine: range.startLine,
        endLine: range.endLine,
      });
    }
    for (const symbol of matches) {
      const kinds = kindsBySymbol.get(symbol.id) ?? new Set<DiffChangeKind>();
      kinds.add(range.changeKind);
      kindsBySymbol.set(symbol.id, kinds);
    }
  }

  const changedSymbols = [...kindsBySymbol.entries()]
    .map(([symbolId, kinds]): ChangedSymbol => {
      const symbol = symbols.find((candidate) => candidate.id === symbolId);
      if (!symbol) {
        throw new Error(`Mapped symbol ${symbolId} is missing`);
      }
      return {
        symbolId,
        changeKind:
          kinds.size === 2 ? "modified" : kinds.has("added") ? "added" : "deleted",
        location: symbol.location,
      };
    })
    .sort((left, right) => left.symbolId.localeCompare(right.symbolId));

  return { changedSymbols, unsupportedChanges };
}

export function mapUnifiedDiffToSymbols(
  unifiedDiff: string,
  nodes: readonly GraphNode[],
): ChangedSymbolMapping {
  return mapChangedRangesToSymbols(parseUnifiedDiff(unifiedDiff), nodes);
}
