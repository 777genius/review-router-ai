// Phase 3b: feature graph with file-level edges and imported names.
// node tmp/phase3b/graph.ts            -> SCC + upward (by order) feature edges with files/names
// node tmp/phase3b/graph.ts A B        -> all file edges A -> B
import { join } from "node:path";
import { buildSourceGraph } from "../../scripts/web-feature-slices/source-graph.ts";
import { layoutContext, loadProfile, readJson } from "../../scripts/web-feature-slices/profile.ts";
import type { FeatureMap } from "../../scripts/web-feature-slices/profile.ts";
import { placeOf, scopeOf } from "../../scripts/web-feature-slices/layout.ts";
import { importsOf, readSrc, resolveSpec } from "../phase3a/model.ts";

const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/u, "");
const profile = loadProfile(REPO, "apps/web/architecture/consumer-module-profile.json");
const map = readJson<FeatureMap>(join(REPO, profile.enforcement.featureMap));
const order = new Map(map.features.map((f) => [f.name, f.order]));
const layout = layoutContext(profile);
const graph = buildSourceGraph(REPO, profile.module.root);
const files = new Set(graph.files.keys());
const short = (p: string) => p.replace(/^apps\/web\/src\/features\//u, "").replace(/^apps\/web\//u, "");
const top = (f: string) => f.split("/")[0]!;
const isAncestor = (a: string, n: string) => n.startsWith(`${a}/`);

type FE = { from: string; to: string; file: string; target: string; line: number; typeOnly: boolean; names: string };
const fileEdges: FE[] = [];
const nameCache = new Map<string, ReturnType<typeof importsOf>>();
const namesAt = (file: string, line: number, target: string): string => {
  let st = nameCache.get(file);
  if (!st) { st = importsOf(file, readSrc(file)); nameCache.set(file, st); }
  const hit = st.filter((s) => s.line === line && resolveSpec(file, s.specifier, files) === target);
  return hit.flatMap((s) => s.names.map((n) => (n.typeOnly ? `type ${n.imported}` : n.imported)).concat(s.hasDefault ? ["default"] : []).concat(s.hasNamespace ? ["*"] : [])).join(",");
};
for (const e of graph.edges) {
  const facts = graph.files.get(e.from);
  if (!facts || facts.test) continue;
  const [a, b] = [placeOf(e.from, layout), placeOf(e.to, layout)];
  if (a.scope !== "feature" || b.scope !== "feature") continue;
  if (a.feature === b.feature) continue;
  fileEdges.push({ from: a.feature, to: b.feature, file: e.from, target: e.to, line: e.line, typeOnly: e.typeOnly, names: "" });
}
const args = process.argv.slice(2);
if (args.length === 2) {
  for (const fe of fileEdges.filter((x) => x.from === args[0] && x.to === args[1]))
    console.log(`${short(fe.file)}:${fe.line} -> ${short(fe.target)} ${fe.typeOnly ? "[type]" : ""} {${namesAt(fe.file, fe.line, fe.target)}}`);
  process.exit(0);
}
// feature-level edges (excluding sub->ancestor upward)
const fedges = new Map<string, FE[]>();
for (const fe of fileEdges) {
  if (isAncestor(fe.to, fe.from)) continue;
  const k = `${fe.from}>${fe.to}`;
  (fedges.get(k) ?? fedges.set(k, []).get(k)!).push(fe);
}
// rank: top-level order; sub-features: parent order + tiny offsets for lateral analysis
const rank = (f: string) => order.get(top(f)) ?? -1;
console.log("== feature edges going UP by order (top-level) ==");
for (const [k, list] of [...fedges].sort()) {
  const [a, b] = k.split(">") as [string, string];
  if (top(a) === top(b)) continue;
  if (rank(b) < rank(a)) continue;
  console.log(`\n# ${a}(${rank(a)}) -> ${b}(${rank(b)}): ${list.length} file edges`);
  for (const fe of list) console.log(`  ${short(fe.file)}:${fe.line} -> ${short(fe.target)} ${fe.typeOnly ? "[type]" : ""} {${namesAt(fe.file, fe.line, fe.target)}}`);
}
console.log("\n== lateral sub-feature edges ==");
for (const [k, list] of [...fedges].sort()) {
  const [a, b] = k.split(">") as [string, string];
  if (top(a) !== top(b) || !a.includes("/") || !b.includes("/")) continue;
  console.log(`\n# ${a} -> ${b}: ${list.length}`);
  for (const fe of list) console.log(`  ${short(fe.file)}:${fe.line} -> ${short(fe.target)} ${fe.typeOnly ? "[type]" : ""} {${namesAt(fe.file, fe.line, fe.target)}}`);
}
