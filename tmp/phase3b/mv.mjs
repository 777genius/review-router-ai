// Phase 3b mover: git mv explicit pairs and rewrite every reference; updates feature-map targets/owners.
// usage: node tmp/phase3b/mv.mjs <pairs.json> [--dry]   pairs.json: [["apps/web/...from", "apps/web/...to"], ...]
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import {
  REPO, git, listRepoFiles, isCodeFile, collectSpans, FileIndex, resolveLiteral, resolveToken,
  WEB_TOKEN, norm, resolveBase, styledBase, formatSpec, mapDir, globToRegExp, MAP_PATH,
} from "../codemod/lib.mjs";

const pairsPath = process.argv[2];
const dry = process.argv.includes("--dry");
const sel = path.basename(pairsPath, ".json");
const M = new Map(JSON.parse(readFileSync(pairsPath, "utf8")));
if (M.size === 0) throw new Error("no moves");
for (const [from, to] of M) {
  if (!existsSync(path.join(REPO, from))) throw new Error(`missing source ${from}`);
  if (existsSync(path.join(REPO, to))) throw new Error(`target exists ${to}`);
}

const files = listRepoFiles();
const idx = new FileIndex(files);
const reg = JSON.parse(readFileSync(path.join(REPO, "apps/web/architecture/path-references.json"), "utf8"));
const HISTORICAL = reg.historicalRoots;
const isHistorical = (f) => HISTORICAL.some((h) => (h.endsWith("/") ? f.startsWith(h) : f === h)) || f.startsWith("apps/web/architecture/");
const frozenHistoricalArtifacts = new Set(["docs/release-evidence/activation-catalog-policy-v29-schema-v5-independent-review.md"]);

const edits = new Map(); // file(old path) -> [{start,end,text,why}]
const manual = [];
const addEdit = (f, start, end, text, why) => { (edits.get(f) ?? edits.set(f, []).get(f)).push({ start, end, text, why }); };
const lineOf = (src, pos) => src.slice(0, pos).split("\n").length;
const newLoc = (f) => M.get(f) ?? f;
const touchesMoved = (dir) => { const p = dir + "/"; for (const k of M.keys()) if (k.startsWith(p)) return true; return false; };

function rewriteToken(f, src, absStart, token) {
  const t = resolveToken(idx, token);
  if (!t) {
    // unresolved token: flag when it points into a directory with moving files
    if ([...M.keys()].some((k) => k.startsWith(token))) manual.push({ file: f, line: lineOf(src, absStart), token, why: "unresolved token is a prefix of a moved file" });
    return;
  }
  if (t.glob) {
    const re = globToRegExp(t.token);
    const hit = [...M.keys()].filter((k) => re.test(k));
    if (hit.length) manual.push({ file: f, line: lineOf(src, absStart), token: t.token, why: `glob matches ${hit.length} moved file(s)` });
    return;
  }
  if (t.kind === "dir") {
    if (touchesMoved(t.target)) manual.push({ file: f, line: lineOf(src, absStart), token: t.token, why: "directory token with moved files" });
    return;
  }
  const to = M.get(t.target);
  if (!to) return;
  const end = absStart + t.token.length;
  if ((edits.get(f) ?? []).some((e) => e.start < end && absStart < e.end)) return; // already rewritten (md link)
  const nt = styledBase(to, t);
  addEdit(f, absStart, absStart + t.token.length, nt, "token");
}

// ------------------------------------------------------------------ code files
let scanned = 0;
for (const f of files) {
  if (!isCodeFile(f)) continue;
  if (isHistorical(f)) continue;
  const src = readFileSync(path.join(REPO, f), "utf8");
  const moving = M.has(f);
  // cheap prefilter
  if (!moving && !src.includes("apps/web") && !src.includes("./") && !src.includes("@/")) continue;
  let spans;
  try { spans = collectSpans(f, src); } catch (e) { if (moving || src.includes("apps/web")) throw e; continue; }
  scanned++;
  const fNew = newLoc(f);
  for (const s of spans) {
    if (s.kind === "string" || (s.kind === "template" && s.tplCount === 1)) {
      const r = resolveLiteral(idx, f, s.value);
      if (r) {
        if (r.kind === "dir") {
          const D = r.target;
          const webInner = /^apps\/web\/(app|src|vendor)(\/|$)/.test(D);
          const d2 = webInner ? mapDir(idx, M, D) : D;
          if (r.value === "." || r.value === "..") {
            if (moving && /URL|resolve|join|readdir|import|require/.test(s.callee ?? "")) manual.push({ file: f, line: lineOf(src, s.start), token: s.value, why: "bare dot path literal in moving file (not rewritten)", ctx: s.callee });
            continue;
          }
          if (d2 === null) { manual.push({ file: f, line: lineOf(src, s.start), token: s.value, why: `directory literal (${r.via}) into a split directory; not rewritten`, ctx: s.callee }); continue; }
          if (d2 === D && (!moving || r.via !== "rel")) continue;
          const nv = formatSpec(r.via, fNew, d2, r.trailingSlash);
          if (nv !== s.value) {
            addEdit(f, s.start, s.end, nv, `dir:${r.via}:${s.callee ?? ""}`);
            manual.push({ file: f, line: lineOf(src, s.start), token: s.value, why: `directory literal rewritten -> ${nv} (review)`, ctx: s.callee, auto: true });
          }
          continue;
        }
        const T2 = M.get(r.target) ?? r.target;
        if (T2 === r.target && (fNew === f || r.via !== "rel")) continue;
        const nv = formatSpec(r.via, fNew, styledBase(T2, r), r.trailingSlash);
        if (nv !== s.value) addEdit(f, s.start, s.end, nv, `literal:${r.via}:${s.callee ?? ""}`);
        continue;
      }
    }
    if (s.kind === "template" && s.tplCount > 1 && s.tplIndex === 0 && /^\.\.?\//.test(s.value)) {
      const cut = s.value.lastIndexOf("/") + 1;
      const prefix = s.value.slice(0, cut);
      const base = norm(path.posix.join(path.posix.dirname(f), prefix)).replace(/\/$/, "");
      if (idx.isDir(base) || idx.isFile(base)) {
        const d2 = /^apps\/web\/(app|src|vendor)(\/|$)/.test(base) ? mapDir(idx, M, base) : base;
        if (d2 === null) { manual.push({ file: f, line: lineOf(src, s.start), token: s.value, why: "template prefix dir is split" }); }
        else if (d2 !== base || moving) {
          let np = path.posix.relative(path.posix.dirname(fNew), d2);
          np = (np.startsWith("..") ? np : "./" + np) + "/";
          if (prefix !== np) { addEdit(f, s.start, s.start + cut, np, "template-prefix"); manual.push({ file: f, line: lineOf(src, s.start), token: s.value, why: `template prefix rewritten -> ${np} (review)` , auto: true }); }
        }
      } else if (moving) manual.push({ file: f, line: lineOf(src, s.start), token: s.value, why: "unresolved relative template prefix in moving file" });
    }
    for (const m of s.value.matchAll(WEB_TOKEN)) rewriteToken(f, src, s.start + m.index, m[0]);
  }
}

// ------------------------------------------------------------------ text files
const TEXT = /\.(md|mdx|yml|yaml|json|txt|sh|toml|html)$|(^|\/)(NOTICE|\.dockerignore|\.gitignore|\.prettierignore)$/;
for (const f of files) {
  if (isCodeFile(f) || !TEXT.test(f)) continue;
  if (f.includes("node_modules/") || f.startsWith("tmp/") || frozenHistoricalArtifacts.has(f)) continue;
  if (f === "pnpm-lock.yaml" || f.startsWith("apps/web/architecture/")) continue;
  const src = readFileSync(path.join(REPO, f), "utf8");
  const fNew = newLoc(f);
  if (/\.mdx?$/.test(f)) {
    for (const m of src.matchAll(/\]\(\s*(<?)([^)\s>]+)(>?)(?:\s+"[^"]*")?\s*\)/g)) {
      const raw = m[2];
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("#") || raw.startsWith("/")) continue;
      const sm = raw.match(/^([^#]*?)((?::\d+(?::\d+)?)?(?:#.*)?)$/);
      const p = sm[1], suffix = sm[2];
      let decoded; try { decoded = decodeURI(p); } catch { continue; }
      const base = norm(path.posix.join(path.posix.dirname(f), decoded));
      const r = resolveBase(idx, base);
      if (!r) continue;
      let T2;
      if (r.kind === "dir") { const d2 = mapDir(idx, M, r.target); if (d2 === null) { manual.push({ file: f, line: lineOf(src, m.index), token: raw, why: "md link to split dir" }); continue; } T2 = d2; }
      else T2 = M.get(r.target) ?? r.target;
      if (T2 === r.target && fNew === f) continue;
      let np = path.posix.relative(path.posix.dirname(fNew), styledBase(T2, r));
      if (np === "") np = ".";
      if (p.startsWith("./") && !np.startsWith("../")) np = "./" + np;
      const encoded = p === decoded ? np : encodeURI(np);
      const start = m.index + m[0].indexOf(raw, 1);
      addEdit(f, start, start + p.length, encoded, "md-link");
      if (suffix && /^:\d/.test(suffix)) manual.push({ file: f, line: lineOf(src, m.index), token: raw, why: "md link with line anchor (line numbers unchanged by a move)", auto: true });
    }
  }
  if (isHistorical(f)) continue;
  for (const m of src.matchAll(WEB_TOKEN)) rewriteToken(f, src, m.index, m[0]);
}

// ------------------------------------------------------------------ apply
const summary = {};
for (const [f, list] of edits) {
  list.sort((a, b) => b.start - a.start);
  for (let i = 1; i < list.length; i++) if (list[i].end > list[i - 1].start) throw new Error(`overlapping edits in ${f}`);
  summary[f] = list.length;
}
mkdirSync(new URL("./out", import.meta.url), { recursive: true });
writeFileSync(new URL(`./out/${sel}.report.json`, import.meta.url), JSON.stringify({ moves: [...M], edits: [...edits].map(([f, l]) => [f, l.map((e) => ({ ...e }))]), manual }, null, 1));
console.log(`selection=${sel} moves=${M.size} scanned=${scanned} editedFiles=${edits.size} edits=${[...edits.values()].reduce((a, l) => a + l.length, 0)} manual=${manual.length}`);
for (const m of manual) console.log("MANUAL", `${m.file}:${m.line}`, JSON.stringify(m.token), m.why, m.ctx ?? "");
if (dry) process.exit(0);

const srcs = new Map();
for (const f of edits.keys()) srcs.set(f, readFileSync(path.join(REPO, f), "utf8"));
for (const [from, to] of M) {
  mkdirSync(path.dirname(path.join(REPO, to)), { recursive: true });
  git(["mv", from, to]);
}
for (const [f, list] of edits) {
  let s = srcs.get(f);
  for (const e of list) s = s.slice(0, e.start) + e.text + s.slice(e.end);
  writeFileSync(path.join(REPO, newLoc(f)), s);
}
// feature-map: retarget entries and recompute owners from the new path
const map = JSON.parse(readFileSync(MAP_PATH, "utf8"));
const local = (p) => p.slice("apps/web/".length);
const subs = map.subFeatures ?? {};
const ownerOf = (rel) => {
  const m = rel.match(/^src\/features\/([^/]+)\/(?:features\/([^/]+)\/)?/);
  if (!m) { const p = rel.match(/^src\/platform\/([^/]+)\//); return p ? { feature: `platform:${p[1]}`, sub: null } : null; }
  const top = m[1];
  const sub = m[2] && (subs[top] ?? []).includes(m[2]) ? m[2] : null;
  return { feature: top, sub };
};
let retargeted = 0;
for (const [from, to] of M) {
  const lf = local(from), lt = local(to);
  let hit = false;
  for (const [k, v] of Object.entries(map.entries)) {
    if (v.target === lf || (k === lf && (v.target === null || v.target === k))) {
      v.target = lt;
      const o = ownerOf(lt);
      if (o && v.feature !== "SPLIT") { v.feature = o.feature; v.sub = o.sub; }
      hit = true; retargeted++;
    }
  }
  if (!hit) console.log("MAP-MISS", lf);
}
writeFileSync(MAP_PATH, JSON.stringify(map, null, 2) + "\n");
console.log(`applied; map entries retargeted=${retargeted}`);
