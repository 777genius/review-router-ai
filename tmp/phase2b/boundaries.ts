// Informational: target-layout boundary findings (ratchet/strict rules) whose source is an inbound-http handler.
import { buildSourceGraph } from "../../scripts/web-feature-slices/source-graph.ts";
import { layoutContext, loadProfile } from "../../scripts/web-feature-slices/profile.ts";
import { checkBoundaries } from "../../scripts/web-feature-slices/rules.ts";
const repo = process.cwd();
const profile = loadProfile(repo, "apps/web/architecture/consumer-module-profile.json");
const graph = buildSourceGraph(repo, "apps/web");
const all = checkBoundaries(graph, profile, layoutContext(profile));
const mine = all.filter((d) => (d.path ?? "").includes("/adapters/inbound-http/"));
const byRule = new Map<string, number>();
for (const d of mine) byRule.set(`${d.rule} ${d.from} -> ${d.to}`, (byRule.get(`${d.rule} ${d.from} -> ${d.to}`) ?? 0) + 1);
console.log(`all boundary findings: ${all.length}; from inbound-http: ${mine.length}`);
for (const [k, v] of [...byRule].sort()) console.log(`  ${v}  ${k}`);
for (const d of mine.slice(0, 3)) console.log("  e.g.", d.path, d.message.slice(0, 160));
