import { createRequire } from "node:module";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname, normalize, relative } from "node:path";
const REPO = process.argv[2];
const WEB = join(REPO, "apps/web");
const require = createRequire(join(REPO, "package.json"));
const { parseSync } = require("oxc-parser");
const files = readFileSync(process.argv[3], "utf8").trim().split("\n");
const fileSet = new Set(files);
const exts = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];
function resolve(from, spec) {
  let base;
  if (spec.startsWith("@/")) base = join("src", spec.slice(2));
  else if (spec.startsWith(".")) base = normalize(join(dirname(from), spec));
  else return null;
  base = base.replace(/\.js$/, "");
  for (const e of exts) { const c = base + e; if (fileSet.has(c)) return c; }
  for (const e of exts) { const c = base.replace(/\.tsx?$/, "") + e; if (fileSet.has(c)) return c; }
  return "UNRESOLVED:" + base;
}
function importsOf(f) {
  const src = readFileSync(join(WEB, f), "utf8");
  const r = parseSync(f, src);
  const out = [];
  const lineOf = (pos) => src.slice(0, pos).split("\n").length;
  for (const s of r.module.staticImports) {
    const typeOnly = s.entries.length > 0 && s.entries.every((e) => e.isType);
    // check declaration-level import type
    const text = src.slice(s.start, s.end);
    const declType = /^import\s+type\b/.test(text);
    out.push({ spec: s.moduleRequest.value, typeOnly: declType || typeOnly, line: lineOf(s.start), sideEffect: s.entries.length === 0 && !declType });
  }
  for (const s of r.module.staticExports) {
    for (const e of s.entries) if (e.moduleRequest) out.push({ spec: e.moduleRequest.value, typeOnly: e.isType, line: lineOf(s.start), reexport: true });
  }
  for (const d of r.module.dynamicImports) {
    const t = src.slice(d.moduleRequest.start, d.moduleRequest.end).replace(/^["'`]|["'`]$/g, "");
    out.push({ spec: t, typeOnly: false, line: lineOf(d.start), dynamic: true });
  }
  const directive = /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*["']use (client|server)["']/.exec(src)?.[1] ?? null;
  return { out, directive, lines: src.split("\n").length };
}
const graph = {};
for (const f of files) {
  const { out, directive, lines } = importsOf(f);
  graph[f] = { directive, lines, edges: out.map((i) => ({ ...i, to: resolve(f, i.spec) })).filter((i) => i.to) };
}
process.stdout.write(JSON.stringify(graph));
