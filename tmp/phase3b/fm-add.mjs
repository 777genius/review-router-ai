// Phase 3b: add feature-map entries for new files (key = target = path relative to apps/web).
//   node tmp/phase3b/fm-add.mjs apps/web/src/features/x/application/a.ts ...
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/u, "");
const MAP_PATH = path.join(REPO, "apps/web/architecture/feature-map.json");
const map = JSON.parse(readFileSync(MAP_PATH, "utf8"));
const subs = map.subFeatures ?? {};
const ownerOf = (rel) => {
  const m = rel.match(/^src\/features\/([^/]+)\/(?:features\/([^/]+)\/)?/u);
  if (m) {
    const sub = m[2] && (subs[m[1]] ?? []).includes(m[2]) ? m[2] : null;
    return { feature: m[1], sub };
  }
  const p = rel.match(/^src\/platform\/([^/]+)\//u);
  if (p) return { feature: `platform:${p[1]}`, sub: null };
  if (rel.startsWith("src/composition/")) return { feature: null, sub: null, composition: true };
  throw new Error(`no owner for ${rel}`);
};
for (const arg of process.argv.slice(2)) {
  const rel = arg.replace(/^apps\/web\//u, "");
  if (map.entries[rel]) {
    console.log("exists", rel);
    continue;
  }
  const o = ownerOf(rel);
  const test = /\.test\.(ts|tsx)$/u.test(rel);
  const kind = test ? "test" : o.composition ? "composition" : "module";
  map.entries[rel] = { feature: o.feature, sub: o.sub, kind, target: rel };
  console.log("added", rel, o.feature, o.sub, kind);
}
writeFileSync(MAP_PATH, JSON.stringify(map, null, 2) + "\n");
