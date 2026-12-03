import { buildModel } from "./model.ts";
const m = buildModel();
const roots = process.argv[2]!.split(",");
const goal = new RegExp(process.argv[3]!);
const cut = new RegExp(process.argv[4] ?? "^$");
const adj = new Map<string, string[]>();
for (const e of m.graph.edges) if (!cut.test(`${e.from}>${e.to}`)) adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
const prev = new Map<string, string>();
const q = [...roots];
for (const r of roots) prev.set(r, "");
let shown = 0;
while (q.length) {
  const c = q.shift()!;
  if (goal.test(c) && shown < 3) {
    const chain = [c];
    for (let s = prev.get(c)!; s; s = prev.get(s)!) chain.unshift(s);
    console.log(chain.map((x) => x.replace("apps/web/src/features/", "")).join(" -> "));
    shown++;
  }
  for (const t of adj.get(c) ?? []) if (!prev.has(t)) (prev.set(t, c), q.push(t));
}
console.log("reached", prev.size);
