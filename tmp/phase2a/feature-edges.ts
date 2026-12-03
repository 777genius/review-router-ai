// Feature-level edges of the given files (from the checker's oxc graph), with their declaration status.
import { buildSourceGraph } from "../../scripts/web-feature-slices/source-graph.ts";
import { layoutContext, loadProfile } from "../../scripts/web-feature-slices/profile.ts";
import { placeOf, scopeOf } from "../../scripts/web-feature-slices/layout.ts";
const repo = process.cwd();
const profile = loadProfile(repo, "apps/web/architecture/consumer-module-profile.json");
const ctx = layoutContext(profile);
const graph = buildSourceGraph(repo, "apps/web");
const files = new Set(process.argv.slice(2));
const declared = new Set(profile.useEdges.map((e) => `${e.from} -> ${e.to}`));
const seen = new Map<string, string[]>();
for (const edge of graph.edges) {
  if (!files.has(edge.from)) continue;
  const [a, b] = [placeOf(edge.from, ctx), placeOf(edge.to, ctx)];
  if (a.scope !== "feature" || b.scope !== "feature") continue;
  const [fa, fb] = [scopeOf(a), scopeOf(b)];
  if (fa === fb || fb.startsWith(`${fa}/`) || fa.startsWith(`${fb}/`)) continue;
  const key = `${fa} -> ${fb}`;
  seen.set(key, [...(seen.get(key) ?? []), edge.from.split("/").at(-1) ?? ""]);
}
for (const [key, from] of [...seen].sort()) console.log(`${declared.has(key) ? "declared  " : "UNDECLARED"} ${key}  (${[...new Set(from)].join(", ")})`);
