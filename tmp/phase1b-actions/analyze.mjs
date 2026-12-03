// Dependency analysis of apps/web/app/dashboard/actions.ts (phase 1b).
//   node tmp/phase1b-actions/analyze.mjs [path] > tmp/phase1b-actions/analysis.json
import { readFileSync } from "node:fs";
import { parseSync } from "oxc-parser";

const path = process.argv[2] ?? "apps/web/app/dashboard/actions.ts";
const source = readFileSync(path, "utf8");
const { program, errors } = parseSync(path, source, { sourceType: "module" });
if (errors.length) throw new Error("parse errors");

const lineOf = (offset) => source.slice(0, offset).split("\n").length;

const imports = new Map(); // local name -> {specifier, imported, isType}
const decls = [];
for (const node of program.body) {
  if (node.type === "ImportDeclaration") {
    for (const spec of node.specifiers) {
      imports.set(spec.local.name, {
        specifier: node.source.value,
        imported: spec.imported?.name ?? spec.type,
        isType: node.importKind === "type" || spec.importKind === "type",
      });
    }
    continue;
  }
  if (node.type === "ExpressionStatement") {
    decls.push({ name: "<directive>", kind: node.type, exported: false, node });
    continue;
  }
  const exported = node.type === "ExportNamedDeclaration";
  const d = exported ? node.declaration : node;
  const names = d.id?.name
    ? [d.id.name]
    : (d.declarations ?? []).map((x) => x.id.name);
  decls.push({ name: names.join(","), kind: d.type, exported, node });
}

const topNames = new Set(decls.flatMap((d) => d.name.split(",")));

function collect(node, out) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const n of node) collect(n, out);
    return;
  }
  if (
    (node.type === "Identifier" || node.type === "JSXIdentifier") &&
    typeof node.name === "string"
  )
    out.add(node.name);
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") continue;
    if (value && typeof value === "object") collect(value, out);
  }
}

const result = decls.map((d) => {
  const ids = new Set();
  collect(d.node, ids);
  const self = new Set(d.name.split(","));
  const usesTop = [...ids].filter((n) => topNames.has(n) && !self.has(n));
  const usesImports = [...ids]
    .filter((n) => imports.has(n))
    .map((n) => ({ name: n, ...imports.get(n) }));
  return {
    name: d.name,
    kind: d.kind,
    exported: d.exported,
    async: d.node.declaration?.async ?? d.node.async ?? false,
    start: lineOf(d.node.start),
    end: lineOf(d.node.end),
    lines: lineOf(d.node.end) - lineOf(d.node.start) + 1,
    usesTop,
    usesImports,
  };
});

// reverse: who uses each top decl
const usedBy = {};
for (const r of result)
  for (const u of r.usesTop) (usedBy[u] ??= []).push(r.name);
for (const r of result) r.usedBy = usedBy[r.name] ?? [];

console.log(JSON.stringify({ imports: Object.fromEntries(imports), decls: result }, null, 1));
