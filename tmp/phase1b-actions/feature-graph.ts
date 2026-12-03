// Observed production feature graph of apps/web (top-level features, type
// edges included), with the edges that reach each feature listed by file.
//   node tmp/phase1b-actions/feature-graph.ts [from] [to]
import { resolve } from "node:path";
import { loadProfile, layoutContext } from "../../scripts/web-feature-slices/profile.ts";
import { placeOf, topFeatureOf } from "../../scripts/web-feature-slices/layout.ts";
import { buildSourceGraph } from "../../scripts/web-feature-slices/source-graph.ts";

const repoRoot = resolve(import.meta.dirname, "../..");
const profile = loadProfile(repoRoot, "apps/web/architecture/consumer-module-profile.json");
const context = layoutContext(profile);
const graph = buildSourceGraph(repoRoot, profile.module.root);

const featureOf = (path: string): string | null => {
  const placement = placeOf(path, context);
  return placement.scope === "feature" ? topFeatureOf(placement.feature) : null;
};

const edges = new Map<string, Set<string>>();
for (const edge of graph.edges) {
  const from = graph.files.get(edge.from);
  if (from === undefined || from.test) continue;
  const a = featureOf(edge.from);
  const b = featureOf(edge.to);
  if (a === null || b === null || a === b) continue;
  const key = `${a} -> ${b}`;
  if (!edges.has(key)) edges.set(key, new Set());
  edges.get(key)!.add(`${edge.from.replace("apps/web/src/features/", "")} -> ${edge.to.replace("apps/web/src/features/", "")}${edge.typeOnly ? " (type)" : ""}`);
}
const [qa, qb] = process.argv.slice(2);
if (qa !== undefined) {
  for (const [key, files] of edges)
    if (key.startsWith(`${qa} -> `) && (qb === undefined || key === `${qa} -> ${qb}`))
      console.log(key, "\n  " + [...files].join("\n  "));
} else console.log(JSON.stringify([...edges.keys()].sort(), null, 1));
