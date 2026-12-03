// Phase 3b: dump boundary findings compactly. `node tmp/phase3b/findings.ts [rule]`
import { runWebFeatureSlicesCheck } from "../../scripts/web-feature-slices/run.ts";
const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/u, "");
const r = runWebFeatureSlicesCheck({ repoRoot: REPO, mode: "strict" });
const want = process.argv[2];
const short = (p: string) => p.replace(/^apps\/web\/src\/features\//u, "").replace(/^apps\/web\//u, "");
const by = new Map<string, number>();
for (const b of r.boundaries) {
  by.set(b.rule, (by.get(b.rule) ?? 0) + 1);
  if (want && !b.rule.includes(want)) continue;
  if (!want) continue;
  const m = b.message.replace(/apps\/web\/src\/features\//gu, "").replace(/apps\/web\//gu, "");
  console.log(`${b.rule} ${b.from} -> ${b.to} | ${short(b.path ?? "")}:${b.line ?? ""} | ${m}`);
}
if (!want) console.log([...by].map(([k, v]) => `${k}: ${v}`).join("\n"));
