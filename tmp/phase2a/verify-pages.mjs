// Verifies thin pages (phase 2a) against a base commit:
//  A. every non-import top-level statement of page@base appears byte-identically
//     (with leading comments) exactly once: in the thin page (Next.js
//     convention exports that stay) or in a new feature file. The only allowed
//     edit is the export keyword: `export default function X` -> `export function X`
//     and `export ` added to a moved statement the thin page reads.
//  B. new feature files hold nothing but import declarations besides moved
//     statements; every imported binding resolves to the module and name the
//     page imported at base (no new dependency appears).
//  C. the thin page holds nothing but imports, the kept statements and one
//     `export default function Page` that renders the moved component.
// usage: node tmp/phase2a/verify-pages.mjs <base> <page>=<new1>[,<new2>] ...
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
let failures = 0;
const fail = (m) => { failures += 1; console.log(`FAIL ${m}`); };

function statements(file, source) {
  const r = parseSync(path.basename(file), source, { lang: "tsx", sourceType: "module" });
  if (r.errors.length) throw new Error(`${file}: ${r.errors[0].message}`);
  let prev = 0;
  return r.program.body.map((node) => {
    const chunk = source.slice(prev, node.end).trim();
    prev = node.end;
    const isImport = node.type === "ImportDeclaration";
    const decl = node.type === "ExportNamedDeclaration" || node.type === "ExportDefaultDeclaration" ? node.declaration : node;
    const name = decl?.id?.name ?? decl?.declarations?.map((d) => d.id.name).join(",") ?? node.type;
    return { node, chunk, isImport, name };
  });
}
const exts = [".ts", ".tsx", "/index.ts", "/index.tsx", ""];
function resolveModule(from, spec) {
  let abs;
  if (spec.startsWith(".")) abs = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  else if (spec.startsWith("@/")) abs = `apps/web/src/${spec.slice(2)}`;
  else return spec;
  for (const e of exts) if (existsSync(path.join(REPO, abs + e))) return abs + e;
  return abs;
}
function bindings(file, stmts) {
  const out = new Map();
  for (const s of stmts.filter((x) => x.isImport)) {
    const mod = resolveModule(file, s.node.source.value);
    if (s.node.specifiers.length === 0) out.set(`side-effect:${mod}`, `side-effect:${mod}`);
    for (const sp of s.node.specifiers) {
      const imported = sp.type === "ImportDefaultSpecifier" ? "default" : sp.type === "ImportNamespaceSpecifier" ? "*" : (sp.imported.name ?? sp.imported.value);
      out.set(sp.local.name, `${mod}#${imported}`);
    }
  }
  return out;
}
const variants = (chunk) => [chunk];
const normalize = (chunk) => chunk.replace(/^((?:\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/))*\s*)export (default )?/u, "$1");

for (const spec of specs) {
  const [page, list] = spec.split("=");
  const news = list ? list.split(",") : [];
  const original = statements(page, show(page));
  const originalBindings = bindings(page, original);
  const thin = statements(page, read(page));
  const remaining = new Map();
  for (const s of original.filter((x) => !x.isImport)) remaining.set(s.chunk, s);
  const placed = [];
  // C + A(kept): thin page statements
  let wrappers = 0;
  for (const s of thin) {
    if (s.isImport) continue;
    if (remaining.has(s.chunk)) { placed.push(`${s.name}@page`); remaining.delete(s.chunk); continue; }
    const n = s.node;
    const fn = n.type === "ExportDefaultDeclaration" ? n.declaration : null;
    const ret = fn?.body?.body;
    const ok = fn?.type === "FunctionDeclaration" && fn.id?.name === "Page" && ret?.length === 1 && ret[0].type === "ReturnStatement" && ret[0].argument?.type === "JSXElement";
    if (ok) { wrappers += 1; continue; }
    fail(`${page}: statement ${s.name} is neither kept from base nor the Page wrapper`);
  }
  if (wrappers !== 1) fail(`${page}: expected one Page wrapper, found ${wrappers}`);
  // A(moved) + B
  for (const file of news) {
    const moved = statements(file, read(file));
    const own = bindings(file, moved);
    for (const [local, target] of own) {
      if (originalBindings.get(local) !== target) fail(`${file}: import ${local} -> ${target} is not an import of ${page}@${base} (${originalBindings.get(local) ?? "none"})`);
    }
    for (const s of moved) {
      if (s.isImport) continue;
      const match = [...remaining.keys()].find((chunk) => chunk === s.chunk || normalize(chunk) === normalize(s.chunk));
      if (match === undefined) { fail(`${file}: ${s.name} is not byte-identical to a statement of ${page}@${base}`); continue; }
      const how = match === s.chunk ? "" : " (export keyword)";
      placed.push(`${s.name}@${path.basename(file)}${how}`);
      remaining.delete(match);
    }
  }
  if (remaining.size) fail(`${page}: not placed: ${[...remaining.values()].map((s) => s.name).join(", ")}`);
  console.log(`${failures ? "" : "OK "}${page}: ${original.filter((x) => !x.isImport).length} statements -> ${placed.join(", ")}`);
}
console.log(failures ? `${failures} failure(s)` : "all pages verified");
process.exit(failures ? 1 : 0);
