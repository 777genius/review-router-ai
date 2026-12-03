// Compare the working baseline against HEAD: any key that grew or appeared fails.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
const P = "apps/web/architecture/web-boundaries.baseline.json";
const ref = process.argv[2] ?? "HEAD";
const old = JSON.parse(execFileSync("git", ["show", `${ref}:${P}`], { encoding: "utf8" }));
const cur = JSON.parse(readFileSync(P, "utf8"));
const flat = (b) => {
  const m = new Map();
  const list = Array.isArray(b) ? b : b.entries ?? b.findings ?? [];
  for (const e of list) m.set(`${e.rule} ${e.from} -> ${e.to}`, e.count ?? 1);
  return m;
};
const a = flat(old), b = flat(cur);
let up = 0, sumA = 0, sumB = 0;
for (const v of a.values()) sumA += v;
for (const v of b.values()) sumB += v;
for (const [k, v] of b) if ((a.get(k) ?? 0) < v) { up++; console.log("GREW", k, a.get(k) ?? 0, "->", v); }
const byRule = (m) => { const r = {}; for (const [k, v] of m) { const x = k.split(" ")[0]; r[x] = (r[x] ?? 0) + v; } return r; };
console.log("total", sumA, "->", sumB, "grew keys", up);
console.log(JSON.stringify(byRule(a)));
console.log(JSON.stringify(byRule(b)));
