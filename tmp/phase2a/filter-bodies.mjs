// Path filters for moved page bodies: every workflow `paths`/`paths-ignore`
// list must select a new body file exactly when the base version of the list
// selected the page it came from, and must still select the thin page as before.
// (filter-equivalence.mjs only sees files that exist on main; new files are here.)
// usage: node tmp/phase2a/filter-bodies.mjs <base> <page>=<body1>[,<body2>] ...
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { globToRegExp } from "../codemod/lib.mjs";

const REPO = path.resolve(new URL("../..", import.meta.url).pathname);
const require = createRequire(path.join(REPO, "package.json"));
const YAML = require("yaml");
const args = process.argv.slice(2);
// --widen=<list key>|<file>: a documented widening (selected now, not before) of a list without negations.
const widen = new Set(args.filter((a) => a.startsWith("--widen=")).map((a) => a.slice(8)));
const [base, ...specs] = args.filter((a) => !a.startsWith("--"));
const git = (args) => execFileSync("git", args, { cwd: REPO, encoding: "utf8" });

function lists(readFile) {
  const out = new Map();
  const dir = ".github/workflows";
  for (const name of readdirSync(path.join(REPO, dir)).filter((f) => /\.ya?ml$/.test(f))) {
    let doc;
    try { doc = YAML.parse(readFile(`${dir}/${name}`)); } catch { continue; }
    const on = doc?.on ?? doc?.true;
    if (!on || typeof on !== "object") continue;
    for (const [event, cfg] of Object.entries(on))
      for (const key of ["paths", "paths-ignore"])
        if (cfg && Array.isArray(cfg[key])) out.set(`${name} ${event}.${key}`, cfg[key]);
  }
  return out;
}
const matcher = (patterns) => {
  const compiled = patterns.map((p) => (p.startsWith("!") ? [false, globToRegExp(p.slice(1))] : [true, globToRegExp(p)]));
  return (file) => { let hit = false; for (const [positive, re] of compiled) if (re.test(file)) hit = positive; return hit; };
};
const before = lists((f) => { try { return git(["show", `${base}:${f}`]); } catch { return ""; } });
const after = lists((f) => readFileSync(path.join(REPO, f), "utf8"));
let failures = 0;
for (const [key, patterns] of before) {
  const now = after.get(key);
  if (!now) { console.log(`MISSING ${key}`); failures += 1; continue; }
  const [m0, m1] = [matcher(patterns), matcher(now)];
  for (const spec of specs) {
    const [page, list] = spec.split("=");
    const expected = m0(page);
    for (const file of [page, ...list.split(",")]) {
      if (m1(file) && !expected && widen.has(`${key}|${file}`) && !now.some((p) => p.startsWith("!"))) {
        console.log(`WIDENED ${key}: ${file} (documented)`);
      } else if (m1(file) !== expected) {
        failures += 1;
        console.log(`DIFF ${key}: ${file} ${m1(file) ? "selected" : "not selected"}, but ${page} was ${expected ? "selected" : "not selected"} at ${base}`);
      } else if (expected && file !== page) console.log(`ok   ${key}: ${file} (as ${page})`);
    }
  }
}
console.log(failures ? `${failures} filter difference(s)` : "page bodies select exactly as their pages did");
process.exit(failures ? 1 : 0);
