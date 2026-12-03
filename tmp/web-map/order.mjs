import { readFileSync } from "node:fs";
const fe = JSON.parse(readFileSync(new URL("./fileEdges.json", import.meta.url)));
const E = {}; const nodes = new Set();
for (const k of Object.keys(fe)) { const [a, b] = k.split(">"); (E[a] ??= {})[b] = fe[k].length; nodes.add(a); nodes.add(b); }
// Eades-Lin-Smyth greedy FAS ordering; "depends on" a->b means b is lower. Order lowest first.
let rem = new Set(nodes); const s1 = [], s2 = [];
const outd = (v) => Object.entries(E[v] ?? {}).filter(([w]) => rem.has(w)).reduce((s, [, c]) => s + c, 0);
const ind = (v) => [...rem].reduce((s, u) => s + ((E[u] ?? {})[v] ?? 0), 0);
while (rem.size) {
  let moved = true;
  while (moved) { moved = false; for (const v of rem) { if (outd(v) === 0) { s2.unshift(v); rem.delete(v); moved = true; break; } } }
  for (const v of rem) { if (ind(v) === 0) { s1.push(v); rem.delete(v); moved = true; break; } }
  if (moved) continue;
  if (!rem.size) break;
  let best = null, bd = -Infinity; for (const v of rem) { const d = outd(v) - ind(v); if (d > bd) { bd = d; best = v; } } s1.push(best); rem.delete(best);
}
const order = [...s1, ...s2]; // highest first (s1 sources first = depend on others) ... lowest last
const pos = Object.fromEntries(order.map((v, i) => [v, i]));
console.log("order (top -> bottom):", order.join(" > "));
const back = [];
for (const a in E) for (const b in E[a]) if (pos[a] > pos[b]) back.push(`${a} -> ${b} (${E[a][b]})`);
console.log("back edges (lower depends on higher):\n" + back.join("\n"));
const fe2 = fe; for (const a in E) for (const b in E[a]) if (pos[a] > pos[b]) { console.log("\n# " + a + " -> " + b); console.log(fe2[`${a}>${b}`].join("\n")); }
