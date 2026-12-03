// Phase 3b simulation: with a hypothetical file->feature remap and every deep
// cross-feature import rerouted through the target feature's surface, which
// load-time cycles between features remain? `node tmp/phase3b/sim.ts <overrides.json>`
// overrides.json: { "moves": { "<path or prefix/>": "<feature>" }, "dropEdges": ["from -> to"], "kind": {"path": "public|ui|server"} }
import { readFileSync } from "node:fs";
import { buildSourceGraph } from "../../scripts/web-feature-slices/source-graph.ts";
import { layoutContext, loadProfile } from "../../scripts/web-feature-slices/profile.ts";
import { placeOf } from "../../scripts/web-feature-slices/layout.ts";

const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/u, "");
const profile = loadProfile(REPO, "apps/web/architecture/consumer-module-profile.json");
const layout = layoutContext(profile);
const graph = buildSourceGraph(REPO, profile.module.root);
const ov = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], "utf8")) : { moves: {} };
const moves: [string, string][] = Object.entries(ov.moves ?? {});
const drop = new Set<string>(ov.dropEdges ?? []);
const kindOv: Record<string, string> = ov.kind ?? {};
const short = (p: string) => p.replace(/^apps\/web\/src\/features\//u, "");
const featureOf = (p: string): string | null => {
  for (const [k, f] of moves) if (p === k || (k.endsWith("/") && p.startsWith(k))) return f;
  const pl = placeOf(p, layout);
  return pl.scope === "feature" ? pl.feature : null;
};
const isCurated = (p: string) => {
  const pl = placeOf(p, layout);
  return pl.scope === "feature" && (pl.area === "surface" || (pl.area === "adapters" && pl.adapterKind === "actions"));
};
const surfaceKind = (p: string): string => {
  if (kindOv[p]) return kindOv[p]!;
  const pl = placeOf(p, layout);
  if (pl.scope !== "feature") return "public";
  if (pl.area === "domain" || pl.area === "application") return "public";
  if (pl.area === "adapters") return pl.adapterKind === "outbound-http" ? "ui" : "server";
  if (pl.area === "interface") {
    const d = graph.files.get(p)?.directive;
    return d === "use client" ? "ui" : "server";
  }
  return "public";
};
const root = (f: string) => {
  const [t, s] = f.split("/");
  return s ? `apps/web/src/features/${t}/features/${s}` : `apps/web/src/features/${t}`;
};
const adj = new Map<string, Set<string>>();
const add = (a: string, b: string) => (adj.get(a) ?? adj.set(a, new Set()).get(a)!).add(b);
const owner = new Map<string, string>();
for (const e of graph.edges) {
  if (e.typeOnly) continue;
  const fa = graph.files.get(e.from);
  if (!fa || fa.test) continue;
  if (drop.has(`${short(e.from)} -> ${short(e.to)}`)) continue;
  const [A, B] = [featureOf(e.from), featureOf(e.to)];
  if (A) owner.set(e.from, A);
  if (B) owner.set(e.to, B);
  if (A && B && A !== B && !isCurated(e.to)) {
    const s = `${root(B)}/${surfaceKind(e.to)}.ts`;
    owner.set(s, B);
    add(e.from, s);
    add(s, e.to);
  } else add(e.from, e.to);
}
// Tarjan SCC
let idx = 0;
const index = new Map<string, number>(), low = new Map<string, number>(), on = new Set<string>(), st: string[] = [];
const sccs: string[][] = [];
const nodes = new Set<string>([...adj.keys(), ...[...adj.values()].flatMap((s) => [...s])]);
const strong = (v: string) => {
  const stack: [string, Iterator<string>][] = [[v, (adj.get(v) ?? new Set()).values()]];
  index.set(v, idx); low.set(v, idx); idx++; st.push(v); on.add(v);
  while (stack.length) {
    const [n, it] = stack[stack.length - 1]!;
    const nx = it.next();
    if (!nx.done) {
      const w = nx.value;
      if (!index.has(w)) { index.set(w, idx); low.set(w, idx); idx++; st.push(w); on.add(w); stack.push([w, (adj.get(w) ?? new Set()).values()]); }
      else if (on.has(w)) low.set(n, Math.min(low.get(n)!, index.get(w)!));
    } else {
      stack.pop();
      if (stack.length) { const p = stack[stack.length - 1]![0]; low.set(p, Math.min(low.get(p)!, low.get(n)!)); }
      if (low.get(n) === index.get(n)) { const c: string[] = []; let w: string; do { w = st.pop()!; on.delete(w); c.push(w); } while (w !== n); if (c.length > 1) sccs.push(c); }
    }
  }
};
for (const n of nodes) if (!index.has(n)) strong(n);
let bad = 0;
for (const c of sccs) {
  const fs = new Set(c.map((p) => owner.get(p) ?? "?"));
  if (fs.size < 2) continue;
  bad++;
  console.log(`\n## SCC ${c.length} files, features: ${[...fs].join(", ")}`);
  // print the cross-feature edges inside the SCC
  const inC = new Set(c);
  for (const a of c) for (const b of adj.get(a) ?? []) if (inC.has(b) && owner.get(a) !== owner.get(b)) console.log(`  ${short(a)} [${owner.get(a)}] -> ${short(b)} [${owner.get(b)}]`);
}
console.log(`\ncross-feature load SCCs: ${bad}`);
