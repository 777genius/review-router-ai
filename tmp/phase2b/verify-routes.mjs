// Verifies thin route handlers (phase 2b) against a base commit:
//  A. every non-import top-level statement of route.ts@base appears
//     byte-identically (with leading comments) exactly once: in the thin route
//     (segment config) or in the handler file. The only allowed edit is the
//     method identifier `M` -> `handleM` of an exported HTTP method.
//  B. the handler holds nothing but import declarations and moved statements;
//     every imported binding resolves to the module and name the route imported
//     at base (no new dependency); its exports are exactly the handleM set.
//  C. the thin route holds nothing but one import of the handlers from the
//     handler file, the kept segment config (literals, byte-identical) and one
//     `export const M = handleM;` per method of the base route; the exported
//     names (methods + segment config) equal the base route's.
// usage: node tmp/phase2b/verify-routes.mjs <base> <route>=<handler> ...
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const REPO = path.resolve(new URL("../..", import.meta.url).pathname);
const require = createRequire(path.join(REPO, "package.json"));
const { parseSync } = require("oxc-parser");
const [base, ...specs] = process.argv.slice(2);
const show = (p) => execFileSync("git", ["show", `${base}:${p}`], { cwd: REPO, encoding: "utf8" });
const read = (p) => readFileSync(path.join(REPO, p), "utf8");
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
const SEGMENT = new Set(["dynamic", "dynamicParams", "revalidate", "fetchCache", "runtime", "preferredRegion", "maxDuration"]);
const handlerName = (m) => `handle${m[0]}${m.slice(1).toLowerCase()}`;
let failures = 0;
const fail = (m) => { failures += 1; console.log(`FAIL ${m}`); };

function statements(file, source) {
  const r = parseSync(path.basename(file), source, { lang: "ts", sourceType: "module" });
  if (r.errors.length) throw new Error(`${file}: ${r.errors[0].message}`);
  let prev = 0;
  return r.program.body.map((node) => {
    const chunk = source.slice(prev, node.end).trim();
    const start = node.end - chunk.length;
    prev = node.end;
    const isImport = node.type === "ImportDeclaration";
    const decl = node.type === "ExportNamedDeclaration" ? node.declaration : node;
    const names = decl?.type === "VariableDeclaration" ? decl.declarations.map((d) => d.id.name) : decl?.id?.name ? [decl.id.name] : [];
    const exported = node.type === "ExportNamedDeclaration";
    return { node, chunk, start, isImport, names, name: names.join(",") || node.type, exported };
  });
}
const exts = [".ts", ".tsx", "/index.ts", "/index.tsx", ""];
function resolveModule(from, spec) {
  let abs;
  if (spec.startsWith(".")) abs = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  else if (spec.startsWith("@/")) abs = `apps/web/src/${spec.slice(2)}`;
  else return spec;
  for (const e of exts) if (existsSync(path.join(REPO, abs + e))) return abs + e;
  return `UNRESOLVED:${abs}`;
}
function bindings(file, stmts) {
  const out = new Map();
  for (const s of stmts.filter((x) => x.isImport)) {
    const mod = resolveModule(file, s.node.source.value);
    if (s.node.specifiers.length === 0) out.set(`side-effect:${mod}`, `side-effect:${mod}`);
    for (const sp of s.node.specifiers) {
      const imported = sp.type === "ImportDefaultSpecifier" ? "default" : sp.type === "ImportNamespaceSpecifier" ? "*" : (sp.imported.name ?? sp.imported.value);
      const kind = s.node.importKind === "type" || sp.importKind === "type" ? "type " : "";
      out.set(sp.local.name, `${kind}${mod}#${imported}`);
    }
  }
  return out;
}
/** Statement text of a base method declaration with its identifier renamed. */
function renamed(s) {
  const decl = s.node.declaration;
  const id = decl.type === "FunctionDeclaration" ? decl.id : decl.declarations[0].id;
  const at = id.start - s.start;
  return s.chunk.slice(0, at) + handlerName(id.name) + s.chunk.slice(at + id.name.length);
}

const table = [];
for (const spec of specs) {
  const [route, handler] = spec.split("=");
  const original = statements(route, show(route));
  const originalBindings = bindings(route, original);
  const baseExports = original.filter((s) => s.exported).flatMap((s) => s.names).sort();
  const baseMethods = baseExports.filter((n) => METHODS.has(n));
  const remaining = new Map();
  for (const s of original.filter((x) => !x.isImport)) {
    const isMethod = s.exported && s.names.length === 1 && METHODS.has(s.names[0]);
    remaining.set(isMethod ? renamed(s) : s.chunk, { ...s, isMethod });
  }
  const placed = [];
  // C: thin route
  const thin = statements(route, read(route));
  const thinExports = thin.filter((s) => s.exported).flatMap((s) => s.names).sort();
  if (JSON.stringify(thinExports) !== JSON.stringify(baseExports)) fail(`${route}: exports ${thinExports} differ from base ${baseExports}`);
  const thinImports = thin.filter((s) => s.isImport);
  const handlerResolved = handler;
  const bound = new Set();
  if (thinImports.length !== 1) fail(`${route}: expected exactly one import (the handlers), found ${thinImports.length}`);
  for (const s of thinImports) {
    const mod = resolveModule(route, s.node.source.value);
    if (mod !== handlerResolved) fail(`${route}: imports ${mod}, not the handler ${handler}`);
    for (const sp of s.node.specifiers) {
      if (sp.type !== "ImportSpecifier" || sp.imported.name !== sp.local.name || s.node.importKind === "type") fail(`${route}: unexpected import specifier ${sp.local.name}`);
      else bound.add(sp.local.name);
    }
  }
  const bindingsSeen = [];
  for (const s of thin) {
    if (s.isImport) continue;
    const entry = remaining.get(s.chunk);
    if (entry && !entry.isMethod && s.names.every((n) => SEGMENT.has(n))) { placed.push(`${s.name}@route`); remaining.delete(s.chunk); continue; }
    const d = s.node.declaration;
    const ok = s.exported && d?.type === "VariableDeclaration" && d.kind === "const" && d.declarations.length === 1 && METHODS.has(d.declarations[0].id.name) && d.declarations[0].init?.type === "Identifier" && d.declarations[0].init.name === handlerName(d.declarations[0].id.name) && bound.has(d.declarations[0].init.name);
    if (ok) { bindingsSeen.push(d.declarations[0].id.name); continue; }
    fail(`${route}: statement ${s.name} is neither kept segment config nor a method binding`);
  }
  if (JSON.stringify(bindingsSeen.sort()) !== JSON.stringify([...baseMethods].sort())) fail(`${route}: bindings ${bindingsSeen} differ from base methods ${baseMethods}`);
  if (JSON.stringify([...bound].sort()) !== JSON.stringify(baseMethods.map(handlerName).sort())) fail(`${route}: imports ${[...bound]} differ from the handler names`);
  // A(moved) + B: handler
  const moved = statements(handler, read(handler));
  for (const [local, target] of bindings(handler, moved)) {
    if (originalBindings.get(local) !== target) fail(`${handler}: import ${local} -> ${target} is not an import of ${route}@${base} (${originalBindings.get(local) ?? "none"})`);
  }
  const handlerExports = moved.filter((s) => s.exported).flatMap((s) => s.names).sort();
  if (JSON.stringify(handlerExports) !== JSON.stringify(baseMethods.map(handlerName).sort())) fail(`${handler}: exports ${handlerExports} are not exactly ${baseMethods.map(handlerName)}`);
  for (const s of moved) {
    if (s.isImport) continue;
    if (s.node.type !== "ExportNamedDeclaration" && s.node.type.startsWith("Export")) fail(`${handler}: unexpected ${s.node.type}`);
    const entry = remaining.get(s.chunk);
    if (entry === undefined || (entry.names.every((n) => SEGMENT.has(n)) && entry.exported)) { fail(`${handler}: ${s.name} is not byte-identical to a statement of ${route}@${base}`); continue; }
    placed.push(`${s.name}${entry.isMethod ? `(${entry.names[0]})` : ""}`);
    remaining.delete(s.chunk);
  }
  if (remaining.size) fail(`${route}: not placed exactly once: ${[...remaining.values()].map((s) => s.name).join(", ")}`);
  const total = original.filter((x) => !x.isImport).length;
  table.push({ route, handler, total, placed });
  console.log(`${failures ? "" : "OK "}${route}: ${total} statements -> ${placed.join(", ")}`);
}
console.log(failures ? `${failures} failure(s)` : `all ${specs.length} routes verified`);
process.exit(failures ? 1 : 0);
