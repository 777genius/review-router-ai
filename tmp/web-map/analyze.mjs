import fs, { readFileSync } from "node:fs";
import { classify, HUBS } from "./classify.mjs";
const g = JSON.parse(readFileSync(new URL("./graph.json", import.meta.url)));
const overrides = JSON.parse(readFileSync(new URL("./overrides.json", import.meta.url), "utf8").toString() || "{}");
const isTest = (f) => /\.test\.|\.test-|test-support|\.spec\./.test(f);
const prod = Object.keys(g).filter((f) => !isTest(f));
const feat = {}; for (const f of prod) feat[f] = overrides[f] ?? classify(f);
const ignore = JSON.parse(fs.readFileSync(new URL("./ignore-edges.json", import.meta.url), "utf8")).map((r) => new RegExp(r));
const SPLIT = new Set(["app/dashboard/actions.ts","app/dashboard/dashboard-copy.ts","app/dashboard/dashboard-workspace-page.tsx"]);
const exclude = new Set(process.argv.includes("--keep-hubs") ? [] : prod.filter((f) => SPLIT.has(f)));
const un = prod.filter((f) => feat[f] === "UNASSIGNED");
console.log("prod", prod.length, "unassigned", un.length); if (process.argv.includes("--list-un")) console.log(un.join("\n"));
const edges = {}; const fileEdges = {};
for (const f of prod) { if (exclude.has(f)) continue; for (const e of g[f].edges) { const t = e.to; if (!feat[t] || exclude.has(t) || ignore.some((r) => r.test(`${f}->${t}`))) continue; const a = feat[f], b = feat[t]; if (a === b || a === "app-root" || b === "vendor") continue; (edges[a] ??= {})[b] = (edges[a][b] ?? 0) + 1; ((fileEdges[`${a}>${b}`]) ??= []).push(`${f} -> ${t}${e.typeOnly ? " [type]" : ""}`); } }
// Tarjan
const nodes = [...new Set([...Object.keys(edges), ...Object.values(edges).flatMap(Object.keys)])];
let idx = 0; const st = [], on = new Set(), ix = {}, low = {}, sccs = [];
const dfs = (v) => { ix[v] = low[v] = idx++; st.push(v); on.add(v); for (const w of Object.keys(edges[v] ?? {})) { if (ix[w] === undefined) { dfs(w); low[v] = Math.min(low[v], low[w]); } else if (on.has(w)) low[v] = Math.min(low[v], ix[w]); } if (low[v] === ix[v]) { const c = []; let w; do { w = st.pop(); on.delete(w); c.push(w); } while (w !== v); if (c.length > 1) sccs.push(c); } };
for (const n of nodes) if (ix[n] === undefined) dfs(n);
console.log("SCCs:", sccs.map((c) => `${c.length}: ${c.sort().join(",")}`).join("\n"));
const pairs = []; for (const a of nodes) for (const b of nodes) if (a < b && edges[a]?.[b] && edges[b]?.[a]) pairs.push(`${a} <-> ${b} (${edges[a][b]}/${edges[b][a]})`);
console.log("mutual pairs:\n" + pairs.join("\n"));
import("node:fs").then((fs) => fs.writeFileSync(new URL("./fileEdges.json", import.meta.url), JSON.stringify(fileEdges, null, 1)));
