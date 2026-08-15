import { promises as fs } from "node:fs";
import path from "node:path";
import ts from "typescript";
import type {
  EdgeKind,
  GraphEdge,
  GraphNode,
  RepositoryGraph,
  SourceLocation,
} from "@patchproof/shared";
import { stableId } from "./ids.js";

const SOURCE_EXTENSION = /\.(?:ts|tsx)$/;
const TEST_FILE = /(?:^|\/)(?:__tests__\/.*|[^/]*\.(?:test|spec))\.(?:ts|tsx)$/;
const ROUTE_METHODS = new Set([
  "all",
  "delete",
  "get",
  "head",
  "options",
  "patch",
  "post",
  "put",
  "use",
]);

export interface AnalyzeRepositoryOptions {
  repositoryPath: string;
  revision?: string;
  exclude?: readonly string[];
}

interface DeclarationRecord {
  node: ts.Node;
  graphNode: GraphNode;
}

function normalizePath(value: string): string {
  return value.replaceAll(path.sep, "/");
}

function locationOf(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  relativePath: string,
): SourceLocation {
  return {
    path: relativePath,
    startLine: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
    endLine: sourceFile.getLineAndCharacterOfPosition(node.getEnd()).line + 1,
  };
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) &&
    (ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false);
}

function isExported(node: ts.Node): boolean {
  return (
    hasModifier(node, ts.SyntaxKind.ExportKeyword) ||
    hasModifier(node, ts.SyntaxKind.DefaultKeyword)
  );
}

function declarationName(node: ts.Node): string | undefined {
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) ||
    ts.isEnumDeclaration(node)
  ) {
    return node.name?.getText() ?? (isExported(node) ? "default" : undefined);
  }
  if (ts.isMethodDeclaration(node) && node.name) {
    return node.name.getText();
  }
  if (
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
    ts.isVariableDeclaration(node.parent) &&
    ts.isIdentifier(node.parent.name)
  ) {
    return node.parent.name.text;
  }
  return undefined;
}

function declarationSymbol(node: ts.Node, checker: ts.TypeChecker): ts.Symbol | undefined {
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) ||
    ts.isEnumDeclaration(node) ||
    ts.isMethodDeclaration(node)
  ) {
    return node.name ? checker.getSymbolAtLocation(node.name) : undefined;
  }
  if (
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
    ts.isVariableDeclaration(node.parent)
  ) {
    return checker.getSymbolAtLocation(node.parent.name);
  }
  return undefined;
}

function isDeclarationExported(node: ts.Node): boolean {
  if (isExported(node)) return true;
  return (
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
    ts.isVariableDeclaration(node.parent) &&
    ts.isVariableDeclarationList(node.parent.parent) &&
    ts.isVariableStatement(node.parent.parent.parent) &&
    isExported(node.parent.parent.parent)
  );
}

function declarationKind(node: ts.Node): string | undefined {
  if (ts.isClassDeclaration(node)) return "class";
  if (ts.isInterfaceDeclaration(node)) return "interface";
  if (ts.isTypeAliasDeclaration(node)) return "type";
  if (ts.isEnumDeclaration(node)) return "enum";
  if (ts.isMethodDeclaration(node)) return "method";
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node)
  ) {
    return "function";
  }
  return undefined;
}

function enclosingNames(node: ts.Node): string[] {
  const names: string[] = [];
  let current = node.parent;
  while (current && !ts.isSourceFile(current)) {
    const name = declarationName(current);
    if (name) names.unshift(name);
    current = current.parent;
  }
  return names;
}

function isTestCall(node: ts.CallExpression): boolean {
  const expression = node.expression;
  if (ts.isIdentifier(expression)) {
    return expression.text === "it" || expression.text === "test";
  }
  return (
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    (expression.expression.text === "it" || expression.expression.text === "test")
  );
}

function stringArgument(node: ts.CallExpression, index: number): string | undefined {
  const argument = node.arguments[index];
  return argument && (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument))
    ? argument.text
    : undefined;
}

function routeDetails(
  node: ts.CallExpression,
): { method: string; route: string } | undefined {
  if (!ts.isPropertyAccessExpression(node.expression)) return undefined;
  const method = node.expression.name.text.toLowerCase();
  if (!ROUTE_METHODS.has(method)) return undefined;
  const route = stringArgument(node, 0);
  return route === undefined ? undefined : { method, route };
}

function configReadDetails(
  node: ts.Node,
): { key: string; source: string } | undefined {
  if (ts.isPropertyAccessExpression(node)) {
    const container = node.expression;
    if (
      ts.isPropertyAccessExpression(container) &&
      ts.isIdentifier(container.expression) &&
      container.expression.text === "process" &&
      container.name.text === "env"
    ) {
      return { key: node.name.text, source: "process.env" };
    }
    if (
      ts.isPropertyAccessExpression(container) &&
      ts.isMetaProperty(container.expression) &&
      container.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
      container.name.text === "env"
    ) {
      return { key: node.name.text, source: "import.meta.env" };
    }
  }

  if (
    ts.isElementAccessExpression(node) &&
    node.argumentExpression &&
    (ts.isStringLiteral(node.argumentExpression) ||
      ts.isNoSubstitutionTemplateLiteral(node.argumentExpression))
  ) {
    const container = node.expression;
    if (
      ts.isPropertyAccessExpression(container) &&
      ts.isIdentifier(container.expression) &&
      container.expression.text === "process" &&
      container.name.text === "env"
    ) {
      return { key: node.argumentExpression.text, source: "process.env" };
    }
    if (
      ts.isPropertyAccessExpression(container) &&
      ts.isMetaProperty(container.expression) &&
      container.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
      container.name.text === "env"
    ) {
      return { key: node.argumentExpression.text, source: "import.meta.env" };
    }
  }

  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "get" &&
    ts.isPropertyAccessExpression(node.expression.expression) &&
    ts.isIdentifier(node.expression.expression.expression) &&
    node.expression.expression.expression.text === "Deno" &&
    node.expression.expression.name.text === "env"
  ) {
    const key = stringArgument(node, 0);
    return key === undefined ? undefined : { key, source: "Deno.env" };
  }

  return undefined;
}

function isTopLevelExecution(node: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current && !ts.isSourceFile(current)) {
    if (ts.isFunctionLike(current) || ts.isClassStaticBlockDeclaration(current)) {
      return false;
    }
    current = current.parent;
  }
  return current !== undefined;
}

async function collectSourceFiles(
  root: string,
  excludedDirectories: ReadonlySet<string>,
): Promise<string[]> {
  const files: string[] = [];

  async function visit(directory: string): Promise<void> {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (entry.isDirectory() && excludedDirectories.has(entry.name)) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(absolute);
      } else if (
        entry.isFile() &&
        SOURCE_EXTENSION.test(entry.name) &&
        !entry.name.endsWith(".d.ts")
      ) {
        files.push(absolute);
      }
    }
  }

  await visit(root);
  return files;
}

function compilerOptions(root: string): ts.CompilerOptions {
  const configPath = ts.findConfigFile(root, ts.sys.fileExists);
  if (!configPath) {
    return {
      allowJs: false,
      jsx: ts.JsxEmit.Preserve,
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      noEmit: true,
      skipLibCheck: true,
      target: ts.ScriptTarget.ES2022,
    };
  }
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  if (config.error) {
    throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"));
  }
  return ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath)).options;
}

export async function analyzeRepository(
  options: AnalyzeRepositoryOptions,
): Promise<RepositoryGraph> {
  const root = path.resolve(options.repositoryPath);
  const revision = options.revision ?? "working-tree";
  const excluded = new Set([
    ".git",
    "dist",
    "node_modules",
    ...(options.exclude ?? []),
  ]);
  const rootNames = await collectSourceFiles(root, excluded);
  const program = ts.createProgram({ rootNames, options: compilerOptions(root) });
  const checker = program.getTypeChecker();
  const repositoryName = path.basename(root);
  const repositoryId = stableId("repository", repositoryName);
  const nodes: GraphNode[] = [
    {
      id: repositoryId,
      kind: "repository",
      label: repositoryName,
      metadata: { revision },
    },
  ];
  const edges: GraphEdge[] = [];
  const nodeIds = new Set([repositoryId]);
  const edgeIds = new Set<string>();
  const fileNodes = new Map<string, GraphNode>();
  const declarationByNode = new Map<ts.Node, DeclarationRecord>();
  const declarationBySymbol = new Map<ts.Symbol, DeclarationRecord>();
  const testByCall = new Map<ts.CallExpression, GraphNode>();
  const duplicateCounts = new Map<string, number>();

  function addNode(node: GraphNode): void {
    if (!nodeIds.has(node.id)) {
      nodeIds.add(node.id);
      nodes.push(node);
    }
  }

  function addEdge(
    kind: EdgeKind,
    from: string,
    to: string,
    confidence: number,
    evidence?: SourceLocation,
  ): void {
    const id = stableId("edge", kind, from, to);
    if (!edgeIds.has(id)) {
      edgeIds.add(id);
      edges.push({
        id,
        kind,
        from,
        to,
        confidence,
        ...(evidence === undefined ? {} : { evidence }),
      });
    }
  }

  const sourceFiles = program
    .getSourceFiles()
    .filter((sourceFile) => rootNames.includes(sourceFile.fileName))
    .sort((left, right) => left.fileName.localeCompare(right.fileName));

  for (const sourceFile of sourceFiles) {
    const relativePath = normalizePath(path.relative(root, sourceFile.fileName));
    const fileNode: GraphNode = {
      id: stableId("file", repositoryId, relativePath),
      kind: "file",
      label: relativePath,
      location: { path: relativePath, startLine: 1, endLine: sourceFile.getLineAndCharacterOfPosition(sourceFile.end).line + 1 },
      metadata: { test: TEST_FILE.test(relativePath) },
    };
    fileNodes.set(relativePath, fileNode);
    addNode(fileNode);
    addEdge("CONTAINS", repositoryId, fileNode.id, 1);

    const visitDeclarations = (node: ts.Node): void => {
      const name = declarationName(node);
      const symbolKind = declarationKind(node);
      if (name && symbolKind) {
        const qualifiedName = [...enclosingNames(node), name].join(".");
        const duplicateKey = `${relativePath}\u001f${symbolKind}\u001f${qualifiedName}`;
        const duplicateIndex = duplicateCounts.get(duplicateKey) ?? 0;
        duplicateCounts.set(duplicateKey, duplicateIndex + 1);
        const graphNode: GraphNode = {
          id: stableId("symbol", repositoryId, relativePath, symbolKind, qualifiedName, String(duplicateIndex)),
          kind: "symbol",
          label: qualifiedName,
          location: locationOf(sourceFile, node, relativePath),
          metadata: {
            symbolKind,
            exported: isDeclarationExported(node),
          },
        };
        const record = { node, graphNode };
        declarationByNode.set(node, record);
        const symbol = declarationSymbol(node, checker);
        if (symbol) declarationBySymbol.set(symbol, record);
        addNode(graphNode);
        addEdge("DECLARES", fileNode.id, graphNode.id, 1, graphNode.location);
      }

      if (TEST_FILE.test(relativePath) && ts.isCallExpression(node) && isTestCall(node)) {
        const testName = stringArgument(node, 0) ?? "<dynamic test name>";
        const testKey = `${relativePath}\u001ftest\u001f${testName}`;
        const testIndex = duplicateCounts.get(testKey) ?? 0;
        duplicateCounts.set(testKey, testIndex + 1);
        const testNode: GraphNode = {
          id: stableId("test", repositoryId, relativePath, testName, String(testIndex)),
          kind: "test",
          label: testName,
          location: locationOf(sourceFile, node, relativePath),
          metadata: { dynamicName: testName === "<dynamic test name>" },
        };
        testByCall.set(node, testNode);
        addNode(testNode);
        addEdge("CONTAINS", fileNode.id, testNode.id, 1, testNode.location);
      }
      ts.forEachChild(node, visitDeclarations);
    };
    visitDeclarations(sourceFile);
  }

  function resolvedRecord(expression: ts.Node): DeclarationRecord | undefined {
    let symbol = checker.getSymbolAtLocation(expression);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
      symbol = checker.getAliasedSymbol(symbol);
    }
    if (!symbol) return undefined;
    const direct = declarationBySymbol.get(symbol);
    if (direct) return direct;
    for (const declaration of symbol.declarations ?? []) {
      const record =
        declarationByNode.get(declaration) ??
        (ts.isVariableDeclaration(declaration) && declaration.initializer
          ? declarationByNode.get(declaration.initializer)
          : undefined);
      if (record) return record;
    }
    return undefined;
  }

  function ownerOf(node: ts.Node, fileNode: GraphNode): GraphNode {
    let current: ts.Node | undefined = node;
    while (current && !ts.isSourceFile(current)) {
      if (ts.isCallExpression(current)) {
        const test = testByCall.get(current);
        if (test) return test;
      }
      const declaration = declarationByNode.get(current);
      if (declaration) return declaration.graphNode;
      current = current.parent;
    }
    return fileNode;
  }

  for (const sourceFile of sourceFiles) {
    const relativePath = normalizePath(path.relative(root, sourceFile.fileName));
    const fileNode = fileNodes.get(relativePath);
    if (!fileNode) continue;

    const visitFacts = (node: ts.Node): void => {
      if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) {
        const implementation = declarationByNode.get(node);
        for (const clause of node.heritageClauses ?? []) {
          const edgeKind =
            clause.token === ts.SyntaxKind.ImplementsKeyword ? "IMPLEMENTS" : "EXTENDS";
          for (const inheritedType of clause.types) {
            const contract = resolvedRecord(inheritedType.expression);
            if (implementation && contract) {
              addEdge(
                edgeKind,
                implementation.graphNode.id,
                contract.graphNode.id,
                1,
                locationOf(sourceFile, inheritedType, relativePath),
              );
            }
          }
        }
      }

      if (ts.isTypeReferenceNode(node)) {
        const owner = ownerOf(node, fileNode);
        const referenced = resolvedRecord(node.typeName);
        if (referenced && owner.id !== referenced.graphNode.id) {
          addEdge(
            "REFERENCES_TYPE",
            owner.id,
            referenced.graphNode.id,
            1,
            locationOf(sourceFile, node, relativePath),
          );
        }
      }

      if (ts.isImportTypeNode(node) && node.qualifier) {
        const owner = ownerOf(node, fileNode);
        const referenced = resolvedRecord(node.qualifier);
        if (referenced && owner.id !== referenced.graphNode.id) {
          addEdge(
            "REFERENCES_TYPE",
            owner.id,
            referenced.graphNode.id,
            1,
            locationOf(sourceFile, node, relativePath),
          );
        }
      }

      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const specifier = node.moduleSpecifier.text;
        const resolved = ts.resolveModuleName(
          specifier,
          path.resolve(root, relativePath),
          program.getCompilerOptions(),
          ts.sys,
        ).resolvedModule;
        let target: GraphNode | undefined;
        if (resolved && path.resolve(resolved.resolvedFileName).startsWith(`${root}${path.sep}`)) {
          const targetPath = normalizePath(path.relative(root, resolved.resolvedFileName))
            .replace(/\.d\.ts$/, ".ts");
          target = fileNodes.get(targetPath);
        }
        if (!target) {
          target = {
            id: stableId("file", repositoryId, "external", specifier),
            kind: "file",
            label: specifier,
            metadata: { external: true },
          };
          addNode(target);
        }
        addEdge("IMPORTS", fileNode.id, target.id, 1, locationOf(sourceFile, node, relativePath));
      }

      const configRead = configReadDetails(node);
      if (configRead) {
        const configNode: GraphNode = {
          id: stableId("config", repositoryId, configRead.key),
          kind: "config",
          label: configRead.key,
          metadata: { source: configRead.source },
        };
        addNode(configNode);
        addEdge(
          "READS_CONFIG",
          ownerOf(node, fileNode).id,
          configNode.id,
          1,
          locationOf(sourceFile, node, relativePath),
        );
      }

      if (ts.isCallExpression(node)) {
        const evidence = locationOf(sourceFile, node, relativePath);
        const route = routeDetails(node);
        if (route) {
          const routeKey = `${relativePath}\u001froute\u001f${route.method}\u001f${route.route}`;
          const routeIndex = duplicateCounts.get(routeKey) ?? 0;
          duplicateCounts.set(routeKey, routeIndex + 1);
          const entrypoint: GraphNode = {
            id: stableId(
              "entrypoint",
              repositoryId,
              relativePath,
              route.method,
              route.route,
              String(routeIndex),
            ),
            kind: "entrypoint",
            label: `${route.method.toUpperCase()} ${route.route}`,
            location: evidence,
            metadata: { method: route.method.toUpperCase(), route: route.route },
          };
          addNode(entrypoint);
          addEdge("CONTAINS", fileNode.id, entrypoint.id, 1, evidence);
          addEdge("REGISTERS", ownerOf(node, fileNode).id, entrypoint.id, 1, evidence);
          for (const handler of node.arguments.slice(1)) {
            const record = resolvedRecord(handler);
            if (record) {
              addEdge("DISPATCHES_TO", entrypoint.id, record.graphNode.id, 1, evidence);
            } else if (ts.isArrowFunction(handler) || ts.isFunctionExpression(handler)) {
              const inline = declarationByNode.get(handler);
              if (inline) addEdge("DISPATCHES_TO", entrypoint.id, inline.graphNode.id, 1, evidence);
            }
          }
        }

        if (!route) {
          const target = resolvedRecord(node.expression);
          if (target) {
            const owner = ownerOf(node, fileNode);
            addEdge(
              "CALLS",
              owner.id,
              target.graphNode.id,
              1,
              evidence,
            );
            if (owner.kind === "test") {
              addEdge("COVERS", owner.id, target.graphNode.id, 1, evidence);
            }
            if (
              owner.id === fileNode.id &&
              !TEST_FILE.test(relativePath) &&
              isTopLevelExecution(node)
            ) {
              addEdge("STARTS_WITH", fileNode.id, target.graphNode.id, 1, evidence);
            }
          }
        }
      }

      ts.forEachChild(node, visitFacts);
    };
    visitFacts(sourceFile);
  }

  nodes.sort((left, right) => left.id.localeCompare(right.id));
  edges.sort((left, right) => left.id.localeCompare(right.id));
  return { repositoryId, revision, nodes, edges };
}
