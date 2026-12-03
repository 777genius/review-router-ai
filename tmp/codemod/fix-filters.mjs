// Propose (and with --apply, insert) workflow path-filter entries that restore
// exact equivalence after a move in the working tree.
// usage: node tmp/codemod/fix-filters.mjs [--apply]
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { REPO, git, globToRegExp, loadMap, allMoves, listRepoFiles } from "./lib.mjs";

const require = createRequire(path.join(REPO, "package.json"));
const YAML = require("yaml");
const MAIN = "fc6240ab7";
const apply = process.argv.includes("--apply");
const mainFiles = git(["ls-tree", "-r", "--name-only", "-z", MAIN]).split("\0").filter(Boolean);
const head = listRepoFiles();
const headSet = new Set(head);
const moves = allMoves(loadMap());
const performed = new Map([...moves].filter(([a, b]) => !headSet.has(a) && headSet.has(b)));
const mapped = (f) => performed.get(f) ?? f;
const universe = mainFiles.filter((f) => headSet.has(mapped(f)));
const uniMapped = universe.map(mapped);
const matcher = (patterns) => {
  const c = patterns.map((p) => (p.startsWith("!") ? [false, globToRegExp(p.slice(1))] : [true, globToRegExp(p)]));
  return (f) => { let r = false; for (const [pos, re] of c) if (re.test(f)) r = pos; return r; };
};

/** Compress a set of files into dir/** globs where a directory is entirely inside `want` and outside `avoid`. */
function compress(files, want, avoid) {
  const out = new Set();
  const covered = new Set();
  for (const f of [...files].sort()) {
    if (covered.has(f)) continue;
    let best = null;
    let d = path.posix.dirname(f);
    while (d.startsWith("apps/web/src/") || d.startsWith("apps/web/vendor") || d.startsWith("apps/web/app/")) {
      const under = uniMapped.filter((x) => x.startsWith(d + "/"));
      if (under.length && under.every((x) => want.has(x) && !avoid.has(x))) best = d; else break;
      d = path.posix.dirname(d);
    }
    if (best && uniMapped.filter((x) => x.startsWith(best + "/")).length > 1) {
      out.add(best + "/**");
      for (const x of uniMapped) if (x.startsWith(best + "/")) covered.add(x);
    } else { out.add(f); covered.add(f); }
  }
  return [...out].sort();
}

const wfs = head.filter((f) => /^\.github\/workflows\/.*\.ya?ml$/.test(f));
let changed = 0;
for (const wf of wfs) {
  let text = readFileSync(path.join(REPO, wf), "utf8");
  let mainText;
  try { mainText = git(["show", `${MAIN}:${wf}`]); } catch { continue; }
  const d0 = YAML.parse(mainText), d1 = YAML.parse(text);
  const on0 = d0?.on, on1 = d1?.on;
  if (!on0 || typeof on0 !== "object") continue;
  for (const [ev, cfg] of Object.entries(on0)) {
    for (const key of ["paths", "paths-ignore"]) {
      if (!cfg || !Array.isArray(cfg[key])) continue;
      const now = on1?.[ev]?.[key];
      const m0 = matcher(cfg[key]), m1 = matcher(now);
      const exp = new Set(universe.filter(m0).map(mapped));
      const got = new Set(uniMapped.filter(m1));
      const lost = [...exp].filter((f) => !got.has(f));
      const extra = [...got].filter((f) => !exp.has(f));
      if (!lost.length && !extra.length) continue;
      const notExp = new Set(uniMapped.filter((f) => !exp.has(f)));
      const addPos = compress(lost, exp, notExp);
      const addNeg = compress(extra, notExp, exp).map((p) => "!" + p);
      console.log(`${wf} ${ev}.${key}: lost=${lost.length} extra=${extra.length}`);
      for (const p of addPos) console.log("  + " + p);
      for (const p of addNeg) console.log("  + " + p);
      if (!apply) continue;
      // insert positives after the last positive apps/web entry, negatives after the last entry of the list
      const lines = text.split("\n");
      const entries = now;
      // locate this list in text: find the block under `${ev}:` then `${key}:`
      let evLine = lines.findIndex((l) => new RegExp(`^  ${ev.replace(/[-_]/g, "[-_]")}:`).test(l));
      let keyLine = lines.findIndex((l, i) => i > evLine && new RegExp(`^\\s+${key}:\\s*$`).test(l));
      if (evLine < 0 || keyLine < 0) throw new Error(`cannot locate ${wf} ${ev}.${key}`);
      let end = keyLine + 1;
      const itemIndent = lines[end].match(/^(\s*)-/)[1];
      while (end < lines.length && new RegExp(`^${itemIndent}- `).test(lines[end])) end++;
      const items = lines.slice(keyLine + 1, end);
      let lastPos = -1, lastAny = items.length - 1;
      items.forEach((l, i) => { if (/^\s*- "?apps\/web/.test(l)) lastPos = i; });
      const fmt = (p) => `${itemIndent}- "${p}"`;
      const newItems = [...items];
      if (addNeg.length) newItems.splice(lastAny + 1, 0, ...addNeg.map(fmt));
      if (addPos.length) newItems.splice(lastPos + 1, 0, ...addPos.map(fmt));
      lines.splice(keyLine + 1, items.length, ...newItems);
      text = lines.join("\n");
      void entries;
      changed++;
    }
  }
  if (apply) writeFileSync(path.join(REPO, wf), text);
}
console.log(apply ? `applied to ${changed} lists` : "dry");
