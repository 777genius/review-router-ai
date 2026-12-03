import fs from "node:fs"; import path from "node:path"; import { execSync } from "node:child_process";
const root = process.cwd(); const web = path.join(root, "apps/web");
const map = JSON.parse(fs.readFileSync(path.join(web, "architecture/feature-map.json"), "utf8"));
const order = Object.fromEntries(map.features.map((f) => [f.name, f.order]));
const files = execSync("cd apps/web && find app src -type f \\( -name '*.ts' -o -name '*.tsx' \\)", { encoding: "utf8" }).trim().split("\n");
fs.writeFileSync("tmp/web-map/files-now.txt", files.join("\n"));
execSync(`node tmp/web-map/graph.mjs "${root}" tmp/web-map/files-now.txt > tmp/web-map/graph-now.json`, { maxBuffer: 1 << 28 });
const g = JSON.parse(fs.readFileSync("tmp/web-map/graph-now.json", "utf8"));
const featOf = (f) => { const m = f.match(/^src\/features\/([^/]+)\//); return m ? m[1] : null; };
const isTest = (f) => /\.test\.|\.test-|test-support/.test(f);
const up = {};
for (const f of files) { if (isTest(f)) continue; const a = featOf(f); if (!a) continue; for (const e of g[f].edges) { if (isTest(e.to)) continue; const b = featOf(e.to); if (!b || a === b) continue; if (order[a] < order[b]) (up[`${a}(${order[a]}) -> ${b}(${order[b]})`] ??= []).push(`${f.replace("src/features/", "")} -> ${e.to.replace("src/features/", "")}${e.typeOnly ? " [t]" : ""}`); } }
for (const [k, v] of Object.entries(up)) console.log("# " + k + "\n" + v.join("\n"));
