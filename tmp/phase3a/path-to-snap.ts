import { join } from "node:path";
import { buildSourceGraph } from "../../scripts/web-feature-slices/source-graph.ts";
const root = join(new URL("../..", import.meta.url).pathname, process.argv[4] ?? "tmp/phase3a/start-snapshot");
const g = buildSourceGraph(root, "apps/web");
const roots = process.argv[2]!.split(",");
const goal = new RegExp(process.argv[3]!);
const adj = new Map<string, string[]>();
for (const e of g.edges) adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
const prev = new Map<string, string>();
const q = [...roots];
for (const r of roots) prev.set(r, "");
const hits: string[] = [];
while (q.length) {
  const c = q.shift()!;
  if (goal.test(c)) hits.push(c);
  for (const t of adj.get(c) ?? []) if (!prev.has(t)) (prev.set(t, c), q.push(t));
}
console.log("reached files", prev.size, "goal hits", hits);
