// Phase 4a helpers: parse a module with eslint-parser-oxc (oxc AST + typescript-eslint
// scope manager) and describe its top-level statements, their declared names and the
// module-scope variables each statement references.
import { createRequire } from "node:module";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

export const repo = path.resolve(new URL("../..", import.meta.url).pathname);
const toolchainRequire = createRequire(
  realpathSync(path.join(repo, "node_modules/stack-toolchain/package.json")),
);
const parser = toolchainRequire("eslint-parser-oxc");

export function parse(code, filePath) {
  return parser.parseForESLint(code, {
    filePath,
    sourceType: "module",
    ecmaVersion: "latest",
    jsxPragma: null,
    range: true,
    loc: true,
    comment: true,
  });
}

function patternNames(node, out) {
  if (node == null) return out;
  switch (node.type) {
    case "Identifier":
      out.push(node.name);
      break;
    case "ObjectPattern":
      for (const prop of node.properties)
        patternNames(prop.type === "RestElement" ? prop.argument : prop.value, out);
      break;
    case "ArrayPattern":
      for (const element of node.elements) patternNames(element, out);
      break;
    case "RestElement":
      patternNames(node.argument, out);
      break;
    case "AssignmentPattern":
      patternNames(node.left, out);
      break;
    default:
      break;
  }
  return out;
}

function declarationNames(node) {
  if (node == null) return [];
  switch (node.type) {
    case "VariableDeclaration":
      return node.declarations.flatMap((d) => patternNames(d.id, []));
    case "FunctionDeclaration":
    case "TSDeclareFunction":
    case "ClassDeclaration":
    case "TSTypeAliasDeclaration":
    case "TSInterfaceDeclaration":
    case "TSEnumDeclaration":
      return node.id ? [node.id.name] : [];
    case "TSModuleDeclaration":
      return node.id?.type === "Identifier" ? [node.id.name] : [];
    default:
      return [];
  }
}

const typeKinds = new Set(["TSTypeAliasDeclaration", "TSInterfaceDeclaration"]);

/** Top-level statements with their text chunk (leading comments + trailing same-line comments). */
export function analyze(code, filePath) {
  const result = parse(code, filePath);
  const { ast, scopeManager } = result;
  const comments = ast.comments ?? [];
  const body = ast.body;
  const statements = body.map((node, index) => {
    let kind = "other";
    let names = [];
    let exported = false;
    let declaration = node;
    if (node.type === "ImportDeclaration") kind = "import";
    else if (node.type === "ExportNamedDeclaration") {
      if (node.declaration) {
        kind = "declaration";
        exported = true;
        declaration = node.declaration;
        names = declarationNames(node.declaration);
      } else kind = node.source ? "reexport" : "export-list";
    } else if (node.type === "ExportDefaultDeclaration") kind = "export-default";
    else if (node.type === "ExportAllDeclaration") kind = "reexport";
    else if (node.type === "ExpressionStatement" && node.directive) kind = "directive";
    else {
      names = declarationNames(node);
      if (names.length > 0) kind = "declaration";
    }
    return {
      index,
      node,
      kind,
      names,
      exported,
      typeOnly: typeKinds.has(declaration.type),
      declarationType: declaration.type,
      start: node.range[0],
      end: node.range[1],
    };
  });
  // Attach comments: same line as the previous statement end -> trailing of it; else leading of next.
  for (const statement of statements) {
    statement.chunkStart = statement.start;
    statement.chunkEnd = statement.end;
  }
  // Trailing: a comment on the same line right after a statement belongs to it.
  const attached = new Set();
  for (const comment of comments) {
    const [cs, ce] = comment.range;
    const prev = [...statements].reverse().find((st) => st.end <= cs);
    if (prev && !code.slice(prev.end, cs).includes("\n") && !statements.some((st) => st.start >= prev.end && st.start < cs)) {
      prev.chunkEnd = Math.max(prev.chunkEnd, ce);
      attached.add(comment);
    }
  }
  // Leading: comments directly above a statement (no blank line in between) belong to it;
  // a comment separated by a blank line stays where it is.
  for (const statement of statements) {
    const prevEnd = statements[statement.index - 1]?.chunkEnd ?? 0;
    const before = comments.filter((c) => !attached.has(c) && c.range[1] <= statement.chunkStart && c.range[0] >= prevEnd);
    for (let i = before.length - 1; i >= 0; i -= 1) {
      const c = before[i];
      const gap = code.slice(c.range[1], statement.chunkStart);
      if (/\S/u.test(gap) || (gap.match(/\n/gu) ?? []).length > 1) break;
      statement.chunkStart = c.range[0];
      attached.add(c);
    }
  }
  const moduleScope = scopeManager.scopes.find((scope) => scope.type === "module");
  const statementAt = (offset) => {
    let lo = 0;
    let hi = statements.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const s = statements[mid];
      if (offset < s.start) hi = mid - 1;
      else if (offset >= s.end) lo = mid + 1;
      else return s;
    }
    return null;
  };
  // variable name -> { defs: statement indexes, refs: [{statement, type, value}] }
  const variables = new Map();
  for (const variable of moduleScope.variables) {
    const defs = new Set();
    for (const def of variable.defs) {
      const owner = statementAt(def.name.range[0]);
      if (owner) defs.add(owner.index);
    }
    const refs = [];
    for (const reference of variable.references) {
      const owner = statementAt(reference.identifier.range[0]);
      if (!owner) continue;
      if (defs.has(owner.index) && reference.init) continue;
      refs.push({
        statement: owner.index,
        type: reference.isTypeReference,
        value: reference.isValueReference,
      });
    }
    variables.set(variable.name, {
      name: variable.name,
      defs: [...defs],
      refs,
      importBinding: variable.defs.some((def) => def.type === "ImportBinding"),
    });
  }
  return { code, ast, scopeManager, statements, variables, comments };
}

const extensions = ["", ".ts", ".tsx", ".mts", ".js", ".jsx", "/index.ts", "/index.tsx"];

/** Resolve an import specifier to an absolute file path, or null for packages. */
export function resolveSpecifier(fromFile, specifier) {
  let base;
  if (specifier.startsWith(".")) base = path.resolve(path.dirname(fromFile), specifier);
  else if (specifier.startsWith("@/") && fromFile.startsWith(path.join(repo, "apps/web/")))
    base = path.join(repo, "apps/web/src", specifier.slice(2));
  else return null;
  for (const extension of extensions) {
    const candidate = base + extension;
    if (existsSync(candidate) && !candidate.endsWith("/")) {
      try {
        if (readFileSync(candidate)) return candidate;
      } catch {
        // directory
      }
    }
  }
  if (base.endsWith(".js")) {
    for (const extension of [".ts", ".tsx"]) {
      const candidate = base.slice(0, -3) + extension;
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/** Specifier from `fromFile` to `toFile` in the same style as `like` (relative or `@/`). */
export function specifierFor(fromFile, toFile, like) {
  const stripped = toFile.replace(/\.(tsx?|mts)$/u, "");
  if (like?.startsWith("@/")) return `@/${path.relative(path.join(repo, "apps/web/src"), stripped)}`;
  let relative = path.relative(path.dirname(fromFile), stripped);
  if (!relative.startsWith(".")) relative = `./${relative}`;
  if (like && /\.(tsx?|js)$/u.test(like)) {
    const extension = like.match(/\.(tsx?|js)$/u)[0];
    relative += extension === ".js" ? ".js" : path.extname(toFile);
  }
  return relative;
}

export function lineOf(code, offset) {
  let line = 1;
  for (let i = 0; i < offset; i += 1) if (code.charCodeAt(i) === 10) line += 1;
  return line;
}
