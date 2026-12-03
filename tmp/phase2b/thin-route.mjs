// Phase 2b: make a Next.js route handler file thin. Every top-level statement
// of route.ts except imports and segment config (literal `dynamic`, `runtime`,
// `revalidate`, `maxDuration`, `fetchCache`, `preferredRegion`, `dynamicParams`)
// moves byte-identically into the feature's inbound-http adapter; an exported
// HTTP method `M` is renamed to `handleM` there (the only edit). The route
// keeps its imports for segment config (none: they are literals), imports the
// handlers and binds them: `export const POST = handlePost;`.
// usage: node tmp/phase2b/thin-route.mjs <route> <target> [--dry]   (repo-relative paths)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const REPO = path.resolve(new URL("../..", import.meta.url).pathname);
const require = createRequire(path.join(REPO, "package.json"));
const { parseSync } = require("oxc-parser");

const [routePath, targetPath] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const dry = process.argv.includes("--dry");
if (!routePath || !targetPath) throw new Error("usage: thin-route.mjs <route> <target>");
if (existsSync(path.join(REPO, targetPath))) throw new Error(`target exists: ${targetPath}`);

export const SEGMENT = new Set(["dynamic", "dynamicParams", "revalidate", "fetchCache", "runtime", "preferredRegion", "maxDuration"]);
export const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"];
const handlerName = (method) => `handle${method[0]}${method.slice(1).toLowerCase()}`;

const src = readFileSync(path.join(REPO, routePath), "utf8");
const parsed = parseSync(path.basename(routePath), src, { lang: "ts", sourceType: "module" });
if (parsed.errors.length) throw new Error(parsed.errors.map((e) => e.message).join("; "));

let previousEnd = 0;
const statements = parsed.program.body.map((node) => {
  const text = src.slice(previousEnd, node.end).trim();
  const start = node.end - text.length;
  previousEnd = node.end;
  return { node, text, start };
});

const declaredNames = (node) => {
  const decl = node.type === "ExportNamedDeclaration" || node.type === "ExportDefaultDeclaration" ? node.declaration : node;
  if (!decl) return [];
  if (decl.type === "VariableDeclaration") return decl.declarations.map((d) => d.id.name);
  return decl.id?.name ? [decl.id.name] : [];
};

function references(node) {
  const out = new Set();
  const visit = (n, parent, key) => {
    if (!n || typeof n.type !== "string") return;
    if (n.type === "Identifier") {
      const skip =
        ((parent?.type === "Property" || parent?.type === "TSPropertySignature" || parent?.type === "MethodDefinition" || parent?.type === "PropertyDefinition") && key === "key" && !parent.computed) ||
        (parent?.type === "MemberExpression" && key === "property" && !parent.computed) ||
        (parent?.type === "TSQualifiedName" && key === "right");
      if (!skip) out.add(n.name);
    }
    for (const k of Object.keys(n)) {
      if (k === "start" || k === "end" || k === "loc" || k === "range" || k === "parent") continue;
      const v = n[k];
      if (Array.isArray(v)) for (const c of v) visit(c, n, k);
      else if (v && typeof v.type === "string") visit(v, n, k);
    }
  };
  visit(node, null, null);
  return out;
}

const isLiteral = (init) => init && (init.type === "Literal" || init.type === "StringLiteral" || init.type === "NumericLiteral" || init.type === "BooleanLiteral");
const imports = statements.filter((s) => s.node.type === "ImportDeclaration");
const rest = statements.filter((s) => s.node.type !== "ImportDeclaration");
const kept = [];
const moved = [];
const methods = [];
for (const s of rest) {
  const n = s.node;
  if (n.type === "ExportNamedDeclaration" && n.declaration?.type === "VariableDeclaration") {
    const names = declaredNames(n);
    if (names.every((name) => SEGMENT.has(name))) {
      if (!n.declaration.declarations.every((d) => isLiteral(d.init))) throw new Error(`segment config ${names} is not a literal`);
      kept.push(s);
      continue;
    }
  }
  if (n.type === "ExportDefaultDeclaration" || n.type === "ExportAllDeclaration" || (n.type === "ExportNamedDeclaration" && !n.declaration))
    throw new Error(`unsupported export form: ${s.text.slice(0, 60)}`);
  if (n.type === "ExportNamedDeclaration") {
    const decl = n.declaration;
    const names = declaredNames(n);
    if (names.length !== 1 || !METHODS.includes(names[0])) throw new Error(`exported non-method ${names}`);
    const id = decl.type === "FunctionDeclaration" ? decl.id : decl.declarations.length === 1 ? decl.declarations[0].id : null;
    if (!id) throw new Error(`method ${names[0]} has an unsupported form`);
    methods.push({ method: names[0], handler: handlerName(names[0]), stmt: s, id });
  }
  moved.push(s);
}
if (methods.length === 0) throw new Error("no HTTP method export");

const keptDeclared = new Set(kept.flatMap((s) => declaredNames(s.node)));
const movedRefs = new Set(moved.flatMap((s) => [...references(s.node)]));
for (const name of keptDeclared) if (movedRefs.has(name)) throw new Error(`moved code reads segment config ${name}`);
const movedDeclared = new Set(moved.flatMap((s) => declaredNames(s.node)));
for (const { handler } of methods) if (movedDeclared.has(handler)) throw new Error(`name clash ${handler}`);
for (const { method, stmt } of methods)
  for (const other of moved) if (other !== stmt && references(other.node).has(method)) throw new Error(`moved code reads method ${method}`);

// Moved text: the method identifier becomes handleM (exact span edit).
const movedText = moved.map((s) => {
  const m = methods.find((x) => x.stmt === s);
  if (!m) return s.text;
  const at = m.id.start - s.start;
  if (s.text.slice(at, at + m.method.length) !== m.method) throw new Error("rename span mismatch");
  return s.text.slice(0, at) + m.handler + s.text.slice(at + m.method.length);
});

const rel = (fromFile, toFile) => {
  let r = path.posix.relative(path.posix.dirname(fromFile), toFile);
  if (!r.startsWith(".")) r = `./${r}`;
  return r;
};
const resolveRelative = (fromFile, spec) => path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));

function importFor(stmt, used, file) {
  const n = stmt.node;
  let spec = n.source.value;
  if (spec.startsWith(".")) spec = rel(file, resolveRelative(routePath, spec));
  const quoted = JSON.stringify(spec);
  if (n.specifiers.length === 0) return `import ${quoted};`;
  const keep = n.specifiers.filter((sp) => used.has(sp.local.name));
  if (keep.length === 0) return null;
  const typeAll = n.importKind === "type" ? "type " : "";
  const def = keep.find((sp) => sp.type === "ImportDefaultSpecifier");
  const ns = keep.find((sp) => sp.type === "ImportNamespaceSpecifier");
  const named = keep.filter((sp) => sp.type === "ImportSpecifier").map((sp) => {
    const imported = sp.imported.type === "Identifier" ? sp.imported.name : JSON.stringify(sp.imported.value);
    const t = sp.importKind === "type" ? "type " : "";
    return imported === sp.local.name ? `${t}${imported}` : `${t}${imported} as ${sp.local.name}`;
  });
  const parts = [];
  if (def) parts.push(def.local.name);
  if (ns) parts.push(`* as ${ns.local.name}`);
  if (named.length) parts.push(`{ ${named.join(", ")} }`);
  return `import ${typeAll}${parts.join(", ")} from ${quoted};`;
}

const targetImports = imports.map((s) => importFor(s, movedRefs, targetPath)).filter(Boolean);
const targetSource = `${targetImports.join("\n")}\n\n${movedText.join("\n\n")}\n`;

const keptRefs = new Set(kept.flatMap((s) => [...references(s.node)]));
const routeImports = imports.filter((s) => s.node.specifiers.length > 0).map((s) => importFor(s, keptRefs, routePath)).filter(Boolean);
const featureSpec = rel(routePath, targetPath).replace(/\.ts$/, "");
routeImports.push(`import { ${methods.map((m) => m.handler).join(", ")} } from ${JSON.stringify(featureSpec)};`);
const bindings = methods.map((m) => `export const ${m.method} = ${m.handler};`).join("\n");
// Segment config keeps its original grouping: adjacent statements keep the
// whitespace that separated them; otherwise a blank line.
let keptText = "";
kept.forEach((s, i) => {
  if (i === 0) { keptText = s.text; return; }
  const prev = kept[i - 1];
  const adjacent = statements.indexOf(s) === statements.indexOf(prev) + 1;
  keptText += (adjacent ? src.slice(prev.node.end, s.start) : "\n\n") + s.text;
});
const routeSource = `${routeImports.join("\n")}\n\n${[keptText, bindings].filter(Boolean).join("\n\n")}\n`;

const report = { route: routePath, target: targetPath, kept: [...keptDeclared], methods: methods.map((m) => `${m.method}->${m.handler}`), moved: [...movedDeclared] };
console.log(JSON.stringify(report));
if (dry) {
  console.log(`----- route\n${routeSource}----- target (head)\n${targetSource.split("\n").slice(0, 25).join("\n")}`);
  process.exit(0);
}
mkdirSync(path.dirname(path.join(REPO, targetPath)), { recursive: true });
writeFileSync(path.join(REPO, targetPath), targetSource);
writeFileSync(path.join(REPO, routePath), routeSource);
const log = path.join(REPO, "tmp/phase2b/thin-log.jsonl");
writeFileSync(log, `${existsSync(log) ? readFileSync(log, "utf8") : ""}${JSON.stringify(report)}\n`);
