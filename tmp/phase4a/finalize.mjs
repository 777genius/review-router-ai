// Usage: node tmp/phase4a/finalize.mjs <source> [<new module> ...]
// Registers new modules in apps/web/architecture/feature-map.json and lowers or removes
// the `webMaxLinesCeilings` entry of the source in eslint.config.mjs.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { repo } from "./lib.mjs";

const [source, ...added] = process.argv.slice(2);
const mapPath = path.join(repo, "apps/web/architecture/feature-map.json");
const map = JSON.parse(readFileSync(mapPath, "utf8"));
for (const file of added) {
  const key = path.relative("apps/web", file);
  if (map.entries[key]) {
    console.log(`already mapped ${key}`);
    continue;
  }
  let entry;
  if (key.startsWith("src/composition/"))
    entry = { feature: null, sub: null, kind: "composition", target: key };
  else {
    const parts = key.split("/");
    if (parts[0] !== "src" || parts[1] !== "features") throw new Error(`unexpected ${key}`);
    const feature = parts[2];
    const sub = parts[3] === "features" && (map.subFeatures[feature] ?? []).includes(parts[4]) ? parts[4] : null;
    entry = { feature, sub, kind: "module", target: key };
  }
  map.entries[key] = entry;
  console.log(`mapped ${key} -> ${entry.feature ?? "composition"}${entry.sub ? `/${entry.sub}` : ""}`);
}
writeFileSync(mapPath, `${JSON.stringify(map, null, 2)}\n`);

// Every ceiling follows its file: lowered to the actual size, removed at <= 600, never raised.
const eslintPath = path.join(repo, "eslint.config.mjs");
let eslint = readFileSync(eslintPath, "utf8");
for (const match of [...eslint.matchAll(/^  "(apps\/web\/[^"]+)": (\d+),\n/gmu)]) {
  const [line, file, ceiling] = match;
  const lines = readFileSync(path.join(repo, file), "utf8").split("\n").length - 1;
  if (lines === Number(ceiling)) continue;
  if (lines > Number(ceiling)) throw new Error(`grew: ${file} ${ceiling} -> ${lines}`);
  if (lines <= 600) {
    eslint = eslint.replace(line, "");
    console.log(`ceiling removed: ${file} ${ceiling} -> ${lines}`);
  } else {
    eslint = eslint.replace(line, `  "${file}": ${lines},\n`);
    console.log(`ceiling lowered: ${file} ${ceiling} -> ${lines}`);
  }
}
writeFileSync(eslintPath, eslint);
void source;
