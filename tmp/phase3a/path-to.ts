// Shortest import path (type edges included, as tsc follows them) from roots to a target predicate.
import { buildModel } from "./model.ts";
const m = buildModel();
const roots = process.argv[2]!.split(",");
const goal = new RegExp(process.argv[3]!);
const adj = new Map<string, string[]>();
for (const e of m.graph.edges) adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
const prev = new Map<string, string>();
const q = [...roots];
for (const r of roots) prev.set(r, "");
while (q.length) {
  const c = q.shift()!;
  if (goal.test(c) && !roots.includes(c)) {
    const chain = [c];
    for (let s = prev.get(c)!; s; s = prev.get(s)!) chain.unshift(s);
    console.log(chain.map((x) => x.replace("apps/web/src/features/", "")).join("\n  -> "));
    process.exit(0);
  }
  for (const t of adj.get(c) ?? []) if (!prev.has(t)) (prev.set(t, c), q.push(t));
}
console.log("unreachable");
