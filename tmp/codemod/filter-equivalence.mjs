// Path-filter equivalence: for every workflow `paths` / `paths-ignore` list,
// the files matched on main (fc6240ab7), mapped through the moves performed so
// far, must equal the files matched by the current filters at HEAD.
// Also covers globs in scripts/tsconfig/tsconfig.account-metadata.json includes.
// usage: node tmp/codemod/filter-equivalence.mjs [main=fc6240ab7] [head=HEAD]
import { createRequire } from "node:module";
import path from "node:path";
import { REPO, git, globToRegExp, loadMap, allMoves } from "./lib.mjs";

const require = createRequire(path.join(REPO, "package.json"));
const YAML = require("yaml");
const MAIN = process.argv[2] ?? "fc6240ab7";
const HEAD = process.argv[3] ?? "HEAD";
const ls = (rev) => git(["ls-tree", "-r", "--name-only", "-z", rev]).split("\0").filter(Boolean);
const mainFiles = ls(MAIN);
const headFiles = new Set(ls(HEAD));
const moves = allMoves(loadMap());
const performed = new Map([...moves].filter(([a, b]) => !headFiles.has(a) && headFiles.has(b)));
const mapped = (f) => performed.get(f) ?? f;
// universe: main files that still exist (under their mapped path) at HEAD
const universe = mainFiles.filter((f) => headFiles.has(mapped(f)));

function matcher(patterns) {
  const compiled = patterns.map((p) => (p.startsWith("!") ? [false, globToRegExp(p.slice(1))] : [true, globToRegExp(p)]));
  return (f) => { let r = false; for (const [pos, re] of compiled) if (re.test(f)) r = pos; return r; };
}
const filtersOf = (rev) => {
  const out = new Map();
  for (const wf of ls(rev).filter((f) => /^\.github\/workflows\/.*\.ya?ml$/.test(f))) {
    let doc;
    try { doc = YAML.parse(git(["show", `${rev}:${wf}`])); } catch { continue; }
    const on = doc?.on ?? doc?.true;
    if (!on || typeof on !== "object") continue;
    for (const [ev, cfg] of Object.entries(on)) {
      if (!cfg || typeof cfg !== "object") continue;
      for (const key of ["paths", "paths-ignore"]) if (Array.isArray(cfg[key])) out.set(`${wf} ${ev}.${key}`, cfg[key]);
    }
  }
  // tsconfig include globs that select web files
  for (const tc of ["scripts/tsconfig/tsconfig.account-metadata.json"]) {
    try {
      const j = JSON.parse(git(["show", `${rev}:${tc}`]));
      const inc = (j.include ?? []).map((p) => path.posix.normalize(path.posix.join(path.posix.dirname(tc), p)));
      out.set(`${tc} include`, inc);
    } catch {}
  }
  return out;
};
import { readFileSync as rf, existsSync as ex } from "node:fs";
const wpath = new URL("./filter-widening.json", import.meta.url);
const WIDENING = ex(wpath) ? JSON.parse(rf(wpath, "utf8")) : {};
const before = filtersOf(MAIN);
const after = filtersOf(HEAD);
let failed = false;
for (const [key, pats] of before) {
  const now = after.get(key);
  if (!now) { console.log("MISSING FILTER", key); failed = true; continue; }
  const m0 = matcher(pats), m1 = matcher(now);
  const exp = new Set(universe.filter((f) => m0(f)).map(mapped));
  const got = new Set(universe.map(mapped).filter((f) => m1(f)));
  const lost = [...exp].filter((f) => !got.has(f));
  const extra = [...got].filter((f) => !exp.has(f));
  const touchesWeb = pats.some((p) => p.replace(/^!/, "").startsWith("apps/web"));
  const widen = WIDENING[key];
  const allowedExtra = widen ? extra.filter((f) => widen.files.includes(f)) : [];
  if (widen && allowedExtra.length === extra.length && !lost.length && !pats.some((p) => p.startsWith("!")) ) {
    console.log(`WIDENED ${key}: +${extra.length} allowlisted (${widen.reason.slice(0, 80)}...)`);
    continue;
  }
  if (lost.length || extra.length) {
    failed = true;
    console.log(`DIFF ${key}: expected=${exp.size} got=${got.size} lost=${lost.length} extra=${extra.length}`);
    for (const f of lost.slice(0, 15)) console.log("   lost ", f);
    for (const f of extra.slice(0, 15)) console.log("   extra", f);
    if (process.env.DUMP_EXTRA) console.log("EXTRA_JSON " + JSON.stringify({ key, extra }));
  } else if (touchesWeb) console.log(`ok ${key}: ${exp.size} files`);
}
for (const key of after.keys()) if (!before.has(key)) console.log("NEW FILTER (not compared)", key);
console.log(`filters compared=${before.size} performed moves=${performed.size} ${failed ? "FAILED" : "EQUIVALENT"}`);
process.exit(failed ? 1 : 0);
