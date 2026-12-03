// Shared parsing helpers for the actions.ts split (phase 1b). Not committed.
import { execFileSync } from "node:child_process";
import { parseSync } from "oxc-parser";

export const BASE = "2a59fb16a";
export const HUB = "apps/web/app/dashboard/actions.ts";

export const git = (args) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
export const showBase = (path, base = BASE) => git(["show", `${base}:${path}`]);

export function parse(path, source) {
  const result = parseSync(path, source, { sourceType: "module", lang: path.endsWith("x") ? "tsx" : "ts" });
  if (result.errors.length > 0)
    throw new Error(`${path}: ${result.errors.map((e) => e.message).join("; ")}`);
  return result.program;
}

/** Identifier references of a subtree (bindings and non-computed keys excluded). */
export function references(node) {
  const out = new Set();
  const visit = (value, parent, key) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, parent, key);
      return;
    }
    if (value.type === "Identifier" || value.type === "JSXIdentifier") {
      const skip =
        (parent?.type === "MemberExpression" && key === "property" && !parent.computed) ||
        (parent?.type === "Property" && key === "key" && !parent.computed && !parent.shorthand) ||
        ((parent?.type === "MethodDefinition" || parent?.type === "PropertyDefinition" ||
          parent?.type === "TSPropertySignature" || parent?.type === "TSMethodSignature") &&
          key === "key" && !parent.computed) ||
        (parent?.type === "TSQualifiedName" && key === "right") ||
        (parent?.type === "LabeledStatement" || parent?.type === "BreakStatement" ||
          parent?.type === "ContinueStatement");
      if (!skip) out.add(value.name);
      // Parameters and declarators carry their type annotation on the identifier.
      if (value.typeAnnotation) visit(value.typeAnnotation, value, "typeAnnotation");
      return;
    }
    for (const [childKey, child] of Object.entries(value)) {
      if (childKey === "parent" || childKey === "start" || childKey === "end") continue;
      if (child && typeof child === "object") visit(child, value, childKey);
    }
  };
  visit(node, null, null);
  return out;
}

/**
 * Top-level statements of a module. `chunk` is the statement with its leading
 * comments (text since the previous statement, trimmed), `lead` the comments
 * alone and `body` the statement text without them.
 */
export function statements(path, source) {
  const program = parse(path, source);
  let previousEnd = 0;
  return program.body.map((node) => {
    const chunk = source.slice(previousEnd, node.end).trim();
    const lead = source.slice(previousEnd, node.start).trim();
    previousEnd = node.end;
    const isImport =
      node.type === "ImportDeclaration" ||
      ((node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") &&
        node.source != null);
    const isDirective = node.type === "ExpressionStatement" && node.directive != null;
    const exported = node.type === "ExportNamedDeclaration" && node.declaration != null;
    const declaration = exported ? node.declaration : node;
    const inner = source.slice(declaration.start, node.end);
    const name =
      declaration?.id?.name ??
      declaration?.declarations?.map((item) => item.id.name).join(",") ??
      (isImport ? `import:${node.source.value}` : node.type);
    const lines =
      source.slice(0, node.end).split("\n").length -
      source.slice(0, node.start).split("\n").length + 1;
    return { node, name, chunk, lead, body: source.slice(node.start, node.end), inner, exported, isImport, isDirective, lines, declaration };
  });
}
