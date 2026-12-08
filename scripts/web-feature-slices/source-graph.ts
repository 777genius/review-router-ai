import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import {
  collectModuleImportRecords,
  computedModuleImport,
  isSyntaxNode,
  parseSourceAst,
  walkSourceAst,
} from "../lib/module-import-specifiers.ts";
import type {
  ModuleImportRecord,
  SyntaxNode,
} from "../lib/module-import-specifiers.ts";
import { isCodePath, isTestPath } from "./layout.ts";

export type Directive = "use client" | "use server";

/** One export of a `"use server"` module; only async functions are actions. */
export type ServerExport = Readonly<{
  name: string;
  line: number;
  async: boolean;
}>;

export type FileFacts = Readonly<{
  path: string;
  test: boolean;
  directive: Directive | null;
  imports: readonly ModuleImportRecord[];
  /** Lines of `export * from` statements. */
  exportAll: readonly number[];
  /** Lines of top-level statements other than directives and `export {..} from`. */
  ownStatements: readonly number[];
  serverExports: readonly ServerExport[];
  /** Lines of functions whose body starts with `"use server"`. */
  inlineServerActions: readonly number[];
}>;

export type ImportEdge = Readonly<{
  from: string;
  to: string;
  typeOnly: boolean;
  reexport: boolean;
  line: number;
}>;

export type UnresolvedImport = Readonly<{
  from: string;
  specifier: string;
  line: number;
}>;

export type SourceGraph = Readonly<{
  /** Every file below the module root, repository-relative with `/`. */
  files: ReadonlyMap<string, FileFacts>;
  edges: readonly ImportEdge[];
  unresolved: readonly UnresolvedImport[];
  emptyDirectories: readonly string[];
}>;

const skippedDirectories = new Set([
  "node_modules",
  "out",
  "coverage",
  "test-results",
  "playwright-report",
]);

function walk(
  repoRoot: string,
  directory: string,
  files: string[],
  empty: string[],
): void {
  const entries = readdirSync(join(repoRoot, directory), {
    withFileTypes: true,
  }).filter(
    (entry) =>
      !entry.name.startsWith(".") &&
      !(entry.isDirectory() && skippedDirectories.has(entry.name)),
  );
  if (entries.length === 0) empty.push(directory);
  for (const entry of entries) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) walk(repoRoot, path, files, empty);
    else if (entry.isFile()) files.push(path);
  }
}

function directiveOf(statements: readonly unknown[]): Directive | null {
  for (const statement of statements) {
    if (!isSyntaxNode(statement) || typeof statement.directive !== "string")
      return null;
    if (
      statement.directive === "use client" ||
      statement.directive === "use server"
    )
      return statement.directive;
  }
  return null;
}

const isAsyncFunction = (node: unknown): boolean =>
  isSyntaxNode(node) &&
  (node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression") &&
  node.async === true;

function identifierName(node: unknown): string {
  return isSyntaxNode(node) && typeof node.name === "string"
    ? node.name
    : isSyntaxNode(node) && typeof node.value === "string"
      ? node.value
      : "<computed>";
}

function bodyOf(node: SyntaxNode): readonly unknown[] {
  return Array.isArray(node.body) ? node.body : [];
}

/** Exports of a `"use server"` module with whether each is an async function. */
function serverExportsOf(
  program: SyntaxNode,
  lineOf: (node: SyntaxNode) => number,
): ServerExport[] {
  const locals = new Map<string, boolean>();
  const declare = (declaration: unknown): void => {
    if (!isSyntaxNode(declaration)) return;
    if (
      declaration.type === "FunctionDeclaration" &&
      isSyntaxNode(declaration.id)
    )
      locals.set(identifierName(declaration.id), declaration.async === true);
    if (
      declaration.type === "VariableDeclaration" &&
      Array.isArray(declaration.declarations)
    )
      for (const declarator of declaration.declarations)
        if (isSyntaxNode(declarator))
          locals.set(
            identifierName(declarator.id),
            declaration.kind === "const" && isAsyncFunction(declarator.init),
          );
  };
  for (const statement of bodyOf(program)) {
    if (!isSyntaxNode(statement)) continue;
    declare(
      statement.type === "ExportNamedDeclaration"
        ? statement.declaration
        : statement,
    );
  }
  const exports: ServerExport[] = [];
  for (const statement of bodyOf(program)) {
    if (!isSyntaxNode(statement)) continue;
    const line = lineOf(statement);
    if (statement.type === "ExportNamedDeclaration") {
      if (statement.exportKind === "type") continue;
      const declaration = statement.declaration;
      if (isSyntaxNode(declaration)) {
        if (declaration.type === "FunctionDeclaration")
          exports.push({
            name: identifierName(declaration.id),
            line,
            async: declaration.async === true,
          });
        else if (
          declaration.type === "VariableDeclaration" &&
          Array.isArray(declaration.declarations)
        )
          for (const declarator of declaration.declarations) {
            const name = isSyntaxNode(declarator)
              ? identifierName(declarator.id)
              : "<computed>";
            exports.push({ name, line, async: locals.get(name) === true });
          }
        else if (
          declaration.type !== "TSTypeAliasDeclaration" &&
          declaration.type !== "TSInterfaceDeclaration" &&
          !(declaration.declare === true)
        )
          exports.push({
            name: identifierName(declaration.id),
            line,
            async: false,
          });
        continue;
      }
      for (const specifier of Array.isArray(statement.specifiers)
        ? statement.specifiers
        : []) {
        if (!isSyntaxNode(specifier) || specifier.exportKind === "type")
          continue;
        exports.push({
          name: identifierName(specifier.exported),
          line,
          // A re-export cannot be proven here; actions are defined in place.
          async:
            !statement.source &&
            locals.get(identifierName(specifier.local)) === true,
        });
      }
    } else if (statement.type === "ExportDefaultDeclaration") {
      const declaration = statement.declaration;
      exports.push({
        name: "default",
        line,
        async:
          isAsyncFunction(declaration) ||
          (isSyntaxNode(declaration) &&
            declaration.type === "Identifier" &&
            locals.get(identifierName(declaration)) === true),
      });
    } else if (
      statement.type === "ExportAllDeclaration" &&
      statement.exportKind !== "type"
    ) {
      exports.push({ name: "*", line, async: false });
    } else if (statement.type === "TSExportAssignment") {
      exports.push({ name: "export=", line, async: false });
    }
  }
  return exports;
}

function factsOf(path: string, source: string): FileFacts {
  const parsed = parseSourceAst(path, source);
  const starts = [0];
  for (let index = 0; index < source.length; index += 1)
    if (source.charCodeAt(index) === 10) starts.push(index + 1);
  const lineOf = (node: SyntaxNode): number => {
    const offset = typeof node.start === "number" ? node.start : 0;
    let [low, high] = [0, starts.length - 1];
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((starts[middle] ?? 0) <= offset) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
  const statements = bodyOf(parsed.root);
  const directive = directiveOf(statements);
  const exportAll: number[] = [];
  const ownStatements: number[] = [];
  for (const statement of statements) {
    if (!isSyntaxNode(statement) || typeof statement.directive === "string")
      continue;
    if (statement.type === "ExportAllDeclaration")
      exportAll.push(lineOf(statement));
    else if (!(statement.type === "ExportNamedDeclaration" && statement.source))
      ownStatements.push(lineOf(statement));
  }
  const inlineServerActions: number[] = [];
  walkSourceAst(parsed.root, (node) => {
    if (
      (node.type === "FunctionDeclaration" ||
        node.type === "FunctionExpression" ||
        node.type === "ArrowFunctionExpression") &&
      isSyntaxNode(node.body) &&
      directiveOf(bodyOf(node.body)) === "use server"
    )
      inlineServerActions.push(lineOf(node));
  });
  return {
    path,
    test: isTestPath(path),
    directive,
    imports: collectModuleImportRecords(parsed),
    exportAll,
    ownStatements,
    serverExports:
      directive === "use server" ? serverExportsOf(parsed.root, lineOf) : [],
    inlineServerActions,
  };
}

const resolutionSuffixes = [
  "",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  "/index.ts",
  "/index.tsx",
  "/index.js",
];

/**
 * `null` for a module outside the module root (packages, node builtins),
 * `undefined` when a local specifier names no file.
 */
function resolve(
  from: string,
  specifier: string,
  moduleRoot: string,
  files: ReadonlySet<string>,
): string | null | undefined {
  if (specifier === computedModuleImport) return undefined;
  const bare = specifier.split("?")[0] ?? specifier;
  let base: string;
  if (bare.startsWith("@/")) base = `${moduleRoot}/src/${bare.slice(2)}`;
  else if (bare.startsWith("."))
    base = posix.normalize(posix.join(posix.dirname(from), bare));
  else return null;
  if (!base.startsWith(`${moduleRoot}/`)) return null;
  const stems = [base, base.replace(/\.[cm]?jsx?$/u, "")];
  for (const stem of stems)
    for (const suffix of resolutionSuffixes)
      if (files.has(stem + suffix)) return stem + suffix;
  return undefined;
}

/** Oxc graph of one module root: facts per file and resolved local edges. */
export function buildSourceGraph(
  repoRoot: string,
  moduleRoot: string,
): SourceGraph {
  const paths: string[] = [];
  const emptyDirectories: string[] = [];
  walk(repoRoot, moduleRoot, paths, emptyDirectories);
  const pathSet = new Set(paths);
  const files = new Map<string, FileFacts>();
  const edges: ImportEdge[] = [];
  const unresolved: UnresolvedImport[] = [];
  for (const path of paths.sort()) {
    const facts = isCodePath(path)
      ? factsOf(path, readFileSync(join(repoRoot, path), "utf8"))
      : {
          path,
          test: isTestPath(path),
          directive: null,
          imports: [],
          exportAll: [],
          ownStatements: [],
          serverExports: [],
          inlineServerActions: [],
        };
    files.set(path, facts);
    for (const record of facts.imports) {
      const to = resolve(path, record.specifier, moduleRoot, pathSet);
      if (to === null) continue;
      if (to === undefined)
        unresolved.push({
          from: path,
          specifier: record.specifier,
          line: record.line,
        });
      else
        edges.push({
          from: path,
          to,
          typeOnly: record.typeOnly,
          reexport: record.reexport,
          line: record.line,
        });
    }
  }
  return { files, edges, unresolved, emptyDirectories };
}
