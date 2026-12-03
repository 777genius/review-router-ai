// Add feature-map entries for new files (key = target = path under apps/web).
// The map keeps three sorted groups (modules/routes, tests, assets); a new
// entry goes to its sorted position inside the group of its kind.
// usage: node tmp/phase2a/map-add.mjs <feature|null> <kind> <apps/web/...> ...
import { readFileSync, writeFileSync } from "node:fs";
const [feature, kind, ...files] = process.argv.slice(2);
const p = "apps/web/architecture/feature-map.json";
const m = JSON.parse(readFileSync(p, "utf8"));
const groupOf = (entry) => (entry.kind === "test" ? 1 : entry.kind === "asset" ? 2 : 0);
let list = Object.entries(m.entries);
for (const f of files) {
  const key = f.replace(/^apps\/web\//, "");
  if (m.entries[key]) throw new Error(`entry exists: ${key}`);
  const entry = { feature: feature === "null" ? null : feature, sub: null, kind, target: key };
  const g = groupOf(entry);
  let at = list.findIndex(([k, v]) => groupOf(v) > g || (groupOf(v) === g && k > key));
  if (at === -1) at = list.length;
  list.splice(at, 0, [key, entry]);
}
m.entries = Object.fromEntries(list);
writeFileSync(p, `${JSON.stringify(m, null, 2)}\n`);
console.log(`added ${files.length}`);
