// For each route.ts: owner from the feature map, the features its imports reach,
// the feature-map order, and whether owner -> target is a declared use edge.
import { readFileSync } from "node:fs";
import { buildSourceGraph } from "../../scripts/web-feature-slices/source-graph.ts";
import { layoutContext, loadProfile } from "../../scripts/web-feature-slices/profile.ts";
import { placeOf, scopeOf, topFeatureOf } from "../../scripts/web-feature-slices/layout.ts";
const repo = process.cwd();
const profile = loadProfile(repo, "apps/web/architecture/consumer-module-profile.json");
const map = JSON.parse(readFileSync("apps/web/architecture/feature-map.json", "utf8"));
const order = new Map<string, number>(map.features.map((f: { name: string; order: number }) => [f.name, f.order]));
const ctx = layoutContext(profile);
const graph = buildSourceGraph(repo, "apps/web");
const declared = new Set(profile.useEdges.map((e) => `${e.from} -> ${e.to}`));
const routes = [...graph.files.keys()].filter((p) => p.startsWith("apps/web/app/") && p.endsWith("/route.ts")).sort();
for (const route of routes) {
  const entry = map.entries[route.slice("apps/web/".length)];
  const owner: string | null = entry?.feature ?? null;
  const targets = new Map<string, Set<string>>();
  for (const edge of graph.edges) {
    if (edge.from !== route) continue;
    const pl = placeOf(edge.to, ctx);
    const scope = scopeOf(pl);
    if (!targets.has(scope)) targets.set(scope, new Set());
    targets.get(scope)!.add(`${edge.to.split("/").slice(-3).join("/")}${edge.typeOnly ? "(type)" : ""}`);
  }
  const ownerOrder = owner === null ? -1 : (order.get(owner) ?? -1);
  const parts: string[] = [];
  let maxOrder = -1; let maxFeature = "";
  for (const [scope, files] of targets) {
    if (!/^[a-z]/.test(scope) || scope === "app" || scope.startsWith("platform:")) { parts.push(`  ${scope}`); continue; }
    const top = topFeatureOf(scope);
    const o = order.get(top) ?? -99;
    if (o > maxOrder) { maxOrder = o; maxFeature = top; }
    const same = owner !== null && (top === owner);
    const status = same ? "own" : declared.has(`${owner} -> ${scope}`) ? "declared" : o >= ownerOrder ? "UPWARD" : "new-edge";
    parts.push(`  ${status.padEnd(8)} ${scope}(${o}) ${[...files].join(", ")}`);
  }
  console.log(`${route.slice(13)}  owner=${owner}(${ownerOrder})${maxOrder > ownerOrder ? `  !! max dep ${maxFeature}(${maxOrder})` : ""}`);
  for (const p of parts) console.log(p);
}
