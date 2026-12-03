// Scan every file outside apps/web for references to apps/web/{app,src,vendor} paths.
// Output: tmp/codemod/out/external-refs.json  [{file, line, kind, ctx, raw, target, targetKind}]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { REPO, listRepoFiles, isCodeFile, collectSpans, FileIndex, resolveLiteral, resolveToken, WEB_TOKEN, norm, resolveBase } from "./lib.mjs";

const files = listRepoFiles();
const idx = new FileIndex(files);
const out = [];
const lineOf = (src, pos) => src.slice(0, pos).split("\n").length;
const inWeb = (t) => /^apps\/web\/(app|src|vendor)(\/|$)/.test(t);
const TEXT_EXT = /\.(md|mdx|yml|yaml|json|txt|sh|py|toml|html|css)$|(^|\/)(NOTICE|LICENSE|Dockerfile[^/]*|\.dockerignore|\.gitignore|\.prettierignore)$/;

for (const f of files) {
  if (f.startsWith("apps/web/") || f.startsWith("tmp/") || f.includes("node_modules/")) continue;
  const abs = path.join(REPO, f);
  if (isCodeFile(f)) {
    let src;
    try { src = readFileSync(abs, "utf8"); } catch { continue; }
    if (!src.includes("apps/web") && !src.includes("@/")) continue;
    let spans;
    try { spans = collectSpans(f, src); } catch (e) { console.error("PARSE", f, e.message); continue; }
    for (const s of spans) {
      if (s.kind === "string" || (s.kind === "template" && s.tplCount === 1)) {
        const r = resolveLiteral(idx, f, s.value);
        if (r && inWeb(r.target)) { out.push({ file: f, line: lineOf(src, s.start), kind: "literal", ctx: s.callee, raw: s.value, target: r.target, targetKind: r.kind, via: r.via }); continue; }
      }
      // embedded tokens
      for (const m of s.value.matchAll(WEB_TOKEN)) {
        const t = resolveToken(idx, m[0]);
        out.push({ file: f, line: lineOf(src, s.start + m.index), kind: s.kind === "comment" ? "comment-token" : "token", ctx: s.callee, raw: m[0], target: t?.glob ? null : t?.target ?? null, targetKind: t?.glob ? "glob" : t?.kind ?? "missing" });
      }
    }
  } else if (TEXT_EXT.test(f)) {
    let src;
    try { src = readFileSync(abs, "utf8"); } catch { continue; }
    if (!src.includes("apps/web")) continue;
    for (const m of src.matchAll(WEB_TOKEN)) {
      const t = resolveToken(idx, m[0]);
      out.push({ file: f, line: lineOf(src, m.index), kind: "text-token", ctx: null, raw: m[0], target: t?.glob ? null : t?.target ?? null, targetKind: t?.glob ? "glob" : t?.kind ?? "missing" });
    }
    if (/\.mdx?$/.test(f)) {
      for (const m of src.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
        const raw = m[1];
        if (/^[a-z]+:/i.test(raw) || raw.startsWith("#")) continue;
        const p = raw.replace(/#.*$/, "").replace(/:\d+(?::\d+)?$/, "");
        const base = norm(path.posix.join(path.posix.dirname(f), decodeURI(p)));
        const r = resolveBase(idx, base);
        const target = r?.target ?? base;
        if (inWeb(target)) out.push({ file: f, line: lineOf(src, m.index), kind: "md-link", ctx: null, raw, target, targetKind: r?.kind ?? "missing" });
      }
    }
  }
}
mkdirSync(new URL("./out", import.meta.url), { recursive: true });
writeFileSync(new URL("./out/external-refs.json", import.meta.url), JSON.stringify(out, null, 1));
const byFile = {};
for (const o of out) (byFile[o.file] ??= []).push(o);
console.log("refs", out.length, "files", Object.keys(byFile).length);
for (const [f, l] of Object.entries(byFile)) {
  const kinds = {}; for (const o of l) kinds[o.kind + ":" + o.targetKind] = (kinds[o.kind + ":" + o.targetKind] ?? 0) + 1;
  console.log(f, JSON.stringify(kinds));
}
