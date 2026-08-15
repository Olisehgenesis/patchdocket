import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { IndexedFile, PatchScenario } from "./types.js";

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".json"]);
const IGNORED_DIRECTORIES = new Set(["dist", "node_modules", "scenarios"]);

export function tokenize(input: string): string[] {
  return input
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .match(/[a-z0-9_]{2,}/g) ?? [];
}

export function extractSymbols(content: string): string[] {
  const symbols = new Set<string>();
  let className: string | undefined;
  let classDepth = -1;
  let depth = 0;

  for (const line of content.split("\n")) {
    const classMatch = line.match(/\b(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/);
    const declaredClass = classMatch?.[1];
    if (declaredClass) {
      className = declaredClass;
      classDepth = depth;
      symbols.add(className);
    }

    const functionMatch = line.match(/\b(?:export\s+)?function\s+([A-Za-z_$][\w$]*)/);
    const declaredFunction = functionMatch?.[1];
    if (declaredFunction) {
      symbols.add(declaredFunction);
    }

    const interfaceMatch = line.match(/\b(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/);
    const declaredInterface = interfaceMatch?.[1];
    if (declaredInterface) {
      symbols.add(declaredInterface);
    }

    if (className) {
      const methodMatch = line.match(/^\s*(?:public\s+|private\s+|protected\s+|async\s+)*(?!constructor\b)([A-Za-z_$][\w$]*)\s*\(/);
      const declaredMethod = methodMatch?.[1];
      if (declaredMethod && !["if", "for", "while", "switch", "catch"].includes(declaredMethod)) {
        symbols.add(`${className}.${declaredMethod}`);
      }
    }

    depth += (line.match(/{/g) ?? []).length - (line.match(/}/g) ?? []).length;
    if (className && depth <= classDepth) {
      className = undefined;
      classDepth = -1;
    }
  }

  return [...symbols].sort();
}

async function listFiles(root: string, relative = ""): Promise<string[]> {
  const entries = await readdir(path.join(root, relative), { withFileTypes: true });
  const nested = await Promise.all(entries
    .sort((left, right) => left.name.localeCompare(right.name))
    .filter((entry) => !IGNORED_DIRECTORIES.has(entry.name))
    .map(async (entry) => {
      const child = path.posix.join(relative, entry.name);
      return entry.isDirectory() ? listFiles(root, child) : [child];
    }));
  return nested.flat();
}

export async function indexFixture(root: string): Promise<IndexedFile[]> {
  const paths = (await listFiles(root))
    .filter((filePath) => SOURCE_EXTENSIONS.has(path.extname(filePath)))
    .filter((filePath) => filePath !== "package.json" && filePath !== "tsconfig.json");
  return Promise.all(paths.map(async (filePath) => {
    const content = await readFile(path.join(root, filePath), "utf8");
    return {
      path: filePath,
      content,
      terms: tokenize(`${filePath} ${content}`),
      symbols: extractSymbols(content),
      isTest: /(^|\/)(test|tests)\//.test(filePath) || /\.test\.[jt]sx?$/.test(filePath)
    };
  }));
}

function assertStringArray(value: unknown, field: string): asserts value is string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`${field} must be an array of strings`);
  }
}

export function validateScenarios(value: unknown): PatchScenario[] {
  if (!Array.isArray(value)) {
    throw new Error("scenario manifest must be an array");
  }
  const ids = new Set<string>();
  for (const [index, item] of value.entries()) {
    if (!item || typeof item !== "object") {
      throw new Error(`scenario[${index}] must be an object`);
    }
    const scenario = item as Partial<PatchScenario>;
    if (!scenario.id || !scenario.title || !scenario.diff || !scenario.groundTruth) {
      throw new Error(`scenario[${index}] is missing required fields`);
    }
    if (ids.has(scenario.id)) {
      throw new Error(`duplicate scenario id: ${scenario.id}`);
    }
    ids.add(scenario.id);
    assertStringArray(scenario.groundTruth.affectedFiles, `${scenario.id}.affectedFiles`);
    assertStringArray(scenario.groundTruth.affectedSymbols, `${scenario.id}.affectedSymbols`);
    assertStringArray(scenario.groundTruth.owedTests, `${scenario.id}.owedTests`);
    assertStringArray(scenario.groundTruth.disconnectedFiles, `${scenario.id}.disconnectedFiles`);
    if (scenario.groundTruth.disconnectedFiles.length === 0) {
      throw new Error(`${scenario.id} must include at least one disconnected file`);
    }
  }
  return (value as PatchScenario[]).slice().sort((left, right) => left.id.localeCompare(right.id));
}

export async function loadScenarios(manifestPath: string): Promise<PatchScenario[]> {
  return validateScenarios(JSON.parse(await readFile(manifestPath, "utf8")) as unknown);
}
