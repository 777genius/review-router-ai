// Clean-move verifier: every file renamed/modified by a move commit equals its
// original up to path references (specifiers, string paths, tokens, md links)
// and prettier whitespace / trailing commas.
// usage: node tmp/codemod/verify-move.mjs [base=HEAD~1] [head=HEAD] [--allow file1,file2]
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import {
  git, isCodeFile, collectSpans, FileIndex, resolveLiteral, resolveToken, WEB_TOKEN, norm, resolveBase, loadMap, allMoves, mapDir,
} from "../codemod/lib.mjs";

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const base = args[0] ?? "HEAD~1";
const head = args[1] ?? "HEAD";
const allowArg = process.argv.find((a) => a.startsWith("--allow="));
const allow = new Set(allowArg ? allowArg.slice(8).split(",") : []);

const show = (rev, f) => git(["show", `${rev}:${f}`]);
const tree = (rev) => git(["ls-tree", "-r", "--name-only", "-z", rev]).split("\0").filter(Boolean);
const baseIdx = new FileIndex(tree(base));
const headIdx = new FileIndex(tree(head));
const map = loadMap();
const reg = JSON.parse(git(["show", `${head}:apps/web/architecture/path-references.json`]));
const HISTORICAL = (f) => reg.historicalRoots.some((h) => (h.endsWith("/") ? f.startsWith(h) : f === h)) || f.startsWith("apps/web/architecture/");
const MAP_MOVES = allMoves(map);

const diff = git(["diff", "-z", "--name-status", "-M30%", base, head]).split("\0").filter(Boolean);
const renames = new Map();
const modified = [];
const problems = [];
for (let i = 0; i < diff.length; ) {
  const st = diff[i++];
  if (st.startsWith("R")) { const a = diff[i++], b = diff[i++]; renames.set(a, b); if (st !== "R100") modified.push([a, b]); }
  else if (st === "M") { const a = diff[i++]; modified.push([a, a]); }
  else if (st === "A" || st === "D" || st.startsWith("C") || st === "T") { const a = diff[i++]; if (st.startsWith("C")) i++; problems.push(`${st} ${a}`); }
  else throw new Error(`status ${st}`);
}
// A rename is valid when the head map sends some key to b and the file sat at
// that key or at the key's target in the base map (a second move of a file).
const baseMap = JSON.parse(git(["show", `${base}:apps/web/architecture/feature-map.json`]));
const headMap = JSON.parse(git(["show", `${head}:apps/web/architecture/feature-map.json`]));
const validRename = (a, b) => Object.entries(headMap.entries).some(([k, v]) => v.target && `apps/web/${v.target}` === b && (`apps/web/${k}` === a || (baseMap.entries[k]?.target && `apps/web/${baseMap.entries[k].target}` === a)));
for (const [a, b] of renames) if (!validRename(a, b)) problems.push(`rename not in map: ${a} -> ${b}`);

const mapPath = (p) => renames.get(p) ?? p;
const mapDirC = (d) => { if (!/^apps\/web\/(app|src|vendor)(\/|$)/.test(d)) return d; const r = mapDir(baseIdx, renames, d); return r ?? d; };

function canon(file, src, idx, side) {
  // returns src with every resolvable path reference replaced by a canonical placeholder
  const reps = [];
  const fix = (t, kind) => (side === "base" ? (kind === "dir" ? mapDirC(t) : mapPath(t)) : t);
  const tokenReps = (s0, text) => {
    for (const m of text.matchAll(WEB_TOKEN)) {
      const t = resolveToken(idx, m[0]);
      if (!t || t.glob) continue;
      reps.push([s0 + m.index, s0 + m.index + t.token.length, `\u0001${fix(t.target, t.kind)}\u0001`]);
    }
  };
  if (isCodeFile(file)) {
    for (const s of collectSpans(file, src)) {
      if (s.kind === "string" || (s.kind === "template" && s.tplCount === 1)) {
        const r = resolveLiteral(idx, file, s.value);
        if (r && !(r.value === "." || r.value === "..")) { reps.push([s.start, s.end, `\u0001${fix(r.target, r.kind)}\u0001`]); continue; }
      }
      if (s.kind === "template" && s.tplCount > 1 && s.tplIndex === 0 && /^\.\.?\//.test(s.value)) {
        const cut = s.value.lastIndexOf("/") + 1;
        const b = norm(path.posix.join(path.posix.dirname(file), s.value.slice(0, cut))).replace(/\/$/, "");
        if (idx.isDir(b)) reps.push([s.start, s.start + cut, `\u0001${fix(b, "dir")}/\u0001`]);
      }
      tokenReps(s.start, s.value);
    }
  } else {
    if (/\.mdx?$/.test(file)) {
      for (const m of src.matchAll(/\]\(\s*(<?)([^)\s>]+)(>?)(?:\s+"[^"]*")?\s*\)/g)) {
        const raw = m[2];
        if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("#") || raw.startsWith("/")) continue;
        const p = raw.match(/^([^#]*?)((?::\d+(?::\d+)?)?(?:#.*)?)$/)[1];
        let d; try { d = decodeURI(p); } catch { continue; }
        const r = resolveBase(idx, norm(path.posix.join(path.posix.dirname(file), d)));
        if (!r) continue;
        const start = m.index + m[0].indexOf(raw, 1);
        reps.push([start, start + p.length, `\u0001${fix(r.target, r.kind)}\u0001`]);
      }
    }
    if (!HISTORICAL(file)) tokenReps(0, src);
  }
  reps.sort((a, b) => a[0] - b[0]);
  let out = "", pos = 0;
  for (const [s, e, t] of reps) { if (s < pos) continue; out += src.slice(pos, s) + t; pos = e; }
  return out + src.slice(pos);
}
const squash = (s) => s.replace(/\s+/g, "").replace(/,(?=[}\])])/g, "");

let clean = 0;
const dirty = [];
for (const [a, b] of modified) {
  const oldSrc = show(base, a), newSrc = show(head, b);
  let ca, cb;
  try { ca = canon(a, oldSrc, baseIdx, "base"); cb = canon(b, newSrc, headIdx, "head"); }
  catch (e) { dirty.push({ a, b, why: `parse: ${e.message}` }); continue; }
  if (squash(ca) === squash(cb)) { clean++; continue; }
  dirty.push({ a, b, ca, cb });
}
mkdirSync(new URL("./out/verify", import.meta.url), { recursive: true });
let failed = problems.length > 0;
for (const p of problems) console.log("PROBLEM", p);
for (const d of dirty) {
  const allowed = allow.has(d.b) || allow.has(d.a);
  console.log(allowed ? "ALLOWED-NONMECHANICAL" : "NOT-CLEAN", d.a === d.b ? d.a : `${d.a} -> ${d.b}`, d.why ?? "");
  if (d.ca) {
    const n = path.basename(d.b);
    writeFileSync(new URL(`./out/verify/${n}.base`, import.meta.url), d.ca);
    writeFileSync(new URL(`./out/verify/${n}.head`, import.meta.url), d.cb);
  }
  if (!allowed) failed = true;
}
console.log(`verify ${base}..${head}: renames=${renames.size} (R100=${renames.size - modified.filter(([a, b]) => a !== b).length}) modified=${modified.length} clean=${clean} dirty=${dirty.length} problems=${problems.length}`);
process.exit(failed ? 1 : 0);
