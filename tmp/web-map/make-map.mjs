import fs from "node:fs";
import path from "node:path";
import { classify } from "./classify.mjs";
const g = JSON.parse(fs.readFileSync(new URL("./graph.json", import.meta.url)));
const ov = JSON.parse(fs.readFileSync(new URL("./overrides.json", import.meta.url)));
const webRoot = path.resolve(new URL(".", import.meta.url).pathname, "../../apps/web");
const isTest = (f) => /\.test\.|\.test-|test-support|\.spec\./.test(f);
const ROUTE = /^(page|layout|loading|error|not-found|route|template|default|global-error|opengraph-image|twitter-image|icon|apple-icon|manifest|robots|sitemap)\.(ts|tsx)$/;
const all = Object.keys(g);
const prod = all.filter((f) => !isTest(f));
const featOf = {}; for (const f of prod) featOf[f] = ov[f] ?? classify(f);
const SUB = [["personal", /(^|\/)(personal-|workspace-personal-accounts)/], ["limits", /(^|\/)account-limits/], ["lifecycle", /(^|\/)(account-lifecycle|account-workspace-use|choose-for-reviews)/], ["native", /(^|\/)(native-|legacy-oauth-)/]];
const subOf = (f, feat) => (feat === "account-gateway" ? SUB.find(([, re]) => re.test(f))?.[0] ?? null : null);
const head = (f) => fs.readFileSync(path.join(webRoot, f), "utf8").slice(0, 400);
const useServer = (f) => /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*["']use server["']/.test(head(f));
const base = (f) => path.basename(f);
function layerPath(f, feat) {
  const b = base(f);
  const m = f.match(/^src\/features\/[^/]+\/(domain|application|adapters|interface)\/(.*)$/);
  if (m) return `${m[1]}/${m[2]}`;
  if (f.startsWith("src/features/")) return `application/${f.split("/").slice(3).join("/")}`;
  if (f.startsWith("src/server/")) { const rest = f.slice("src/server/".length); return `adapters/server/${rest}`; }
  const nested = f.match(/^app\/(?!dashboard\/)([^/]+)\/(.+)\/[^/]+$/); if (nested && !/^(api)$/.test(nested[1]) ) { const dir = nested[1] + "/" + nested[2]; const layer = /\.tsx$/.test(b) ? "interface/components" : "application"; return layer + "/" + dir + "/" + b; }
  if (useServer(f)) return `adapters/actions/${b}`;
  if (/-api\.(ts)$/.test(b)) return `adapters/outbound-http/${b}`;
  if (/\.tsx$/.test(b)) return `interface/components/${b}`;
  return `application/${b}`;
}
const SPLIT = new Set(["app/dashboard/actions.ts","app/dashboard/dashboard-copy.ts","app/dashboard/dashboard-workspace-page.tsx"]);
const map = {}; const notes = [];
const target = (f, feat) => {
  if (feat === "vendor") return `vendor/react-bits/${f.replace("app/vendor/react-bits/", "")}`;
  if (feat === "app-root") return f;
  if (feat.startsWith("platform:")) return `src/platform/${feat.slice(9)}/${base(f)}`;
  if (ROUTE.test(base(f)) && f.startsWith("app/")) return f;
  const sub = subOf(f, feat);
  const lp = layerPath(f, feat);
  return `src/features/${feat}/${sub ? `features/${sub}/` : ""}${lp}`;
};
for (const f of prod) { const feat = featOf[f]; if (SPLIT.has(f)) { map[f] = { feature: "SPLIT", sub: null, kind: "split-hub", target: null }; continue; } const isRoute = ROUTE.test(base(f)) && f.startsWith("app/"); map[f] = { feature: feat === "app-root" ? null : feat, sub: subOf(f, feat), kind: isRoute || feat === "app-root" ? "route" : feat === "vendor" ? "vendor" : "module", target: target(f, feat) }; }
// routes: record the destination feature separately by their imports (to be moved in phase 2)
for (const f of prod) if (map[f].kind === "route" && !map[f].feature) { const c = {}; for (const e of g[f].edges) { const t = featOf[e.to]; if (t && t !== "app-root" && !t.startsWith("platform:") && t !== "vendor") c[t] = (c[t] ?? 0) + 1; } const best = Object.entries(c).sort((a, b) => b[1] - a[1])[0]; map[f].routeOwner = best ? best[0] : null; }
for (const f of prod) if (map[f].kind === "route" && map[f].feature === undefined) {}
// tests
const TOV = { "app/agent-discovery.test.ts": "marketing", "app/font-loading.contract.test.ts": "site-identity", "app/dashboard/actions-codex-rotating-contract.test.ts": "SPLIT", "app/dashboard/actions-hosted-workflow-recovery.test-support.test.ts": "SPLIT", "app/dashboard/actions-hosted-workflow-recovery.test-support.ts": "SPLIT", "src/server/codex-reseed-bootstrap.test.ts": "codex-oauth-rotating", "src/server/dashboard-read-scaling.postgres.test.ts": "dashboard-workspace" };
const stem = (f) => f.replace(/\.(test|spec)\.(ts|tsx|mts)$/, "").replace(/\.test-support\.(ts|tsx)$/, "").replace(/\.(ts|tsx|mts)$/, "");
const byStem = {}; for (const f of prod) byStem[stem(f)] = f;
for (const f of all.filter(isTest)) {
  let subj, suffix = ""; { const d = path.dirname(f); let b0 = path.basename(f).replace(/\.(ts|tsx|mts)$/, ""); const ext = path.basename(f).match(/\.(ts|tsx|mts)$/)[0]; let tail = ""; while (true) { const cand = path.join(d, b0); if (byStem[cand]) { subj = byStem[cand]; suffix = tail + ext; break; } const i = b0.lastIndexOf("."); if (i < 0) break; tail = b0.slice(i) + tail; b0 = b0.slice(0, i); } }
  let feat = subj ? map[subj].feature ?? featOf[subj] : null; let how = subj ? "stem" : null;
  if (!subj) { const c = {}; for (const e of g[f].edges) { const t = featOf[e.to]; if (t && t !== "app-root" && t !== "vendor") c[t] = (c[t] ?? 0) + 1; } const best = Object.entries(c).sort((a, b) => b[1] - a[1])[0]; if (best) { feat = best[0]; how = "imports"; } }
  if (!feat) { const c2 = classify(f.replace(/\.(test|spec|real|postgres|test-support)(\..*)?\.(ts|tsx|mts)$/, ".ts")); if (c2 !== "UNASSIGNED") { feat = c2; how = "name"; } }
  if (!feat || feat.startsWith("HUB:")) { const tov = TOV[f]; if (tov) { feat = tov; how = "override"; } }
  if (feat && feat.startsWith("HUB:")) feat = "SPLIT";
  if (!feat) { notes.push(`unmapped test ${f}`); continue; }
  let t;
  if (feat === "SPLIT" || (subj && map[subj].feature === "SPLIT")) { t = null; feat = "SPLIT"; } else if (subj) { const s = map[subj].target; if (!s) { t = null; } else { t = s.replace(/\.(ts|tsx|mts)$/, "") + suffix; } }
  else { const sub = subOf(f, feat); t = feat.startsWith("platform:") ? `src/platform/${feat.slice(9)}/${base(f)}` : `src/features/${feat}/${sub ? `features/${sub}/` : ""}${layerPath(f, feat)}`; }
  map[f] = { feature: feat.startsWith("platform:") ? feat : feat, sub: null, kind: "test", target: t, testHow: how };
}
// assets
const assetOwner = (f) => { if (f.startsWith("app/fonts")) return ["site-identity", `src/features/site-identity/interface/fonts/${base(f)}`]; if (f === "app/favicon.ico") return [null, f]; if (f === "app/globals.css") return [null, f]; if (f === "app/home-landing.css") return ["marketing", "src/features/marketing/interface/components/home-landing.css"]; if (f.startsWith("app/vendor")) return ["vendor", `vendor/react-bits/${f.replace("app/vendor/react-bits/", "")}`]; if (f.endsWith("history.module.css")) return ["review-history", f]; if (f.endsWith("statistics.module.css")) return ["review-statistics", f]; if (f.includes("mcp-catalog-data")) return ["context-tools", "src/features/context-tools/adapters/server/mcp-catalog-data/" + base(f)]; if (f.endsWith("provider-logo-provenance.md")) return ["provider-catalog", "src/features/provider-catalog/interface/components/provider-logo-provenance.md"]; return [null, f]; };
const assets = [];
(function walk(d) { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) { if (n === "node_modules" || n === ".next") continue; walk(p); } else if (!/\.(ts|tsx|mts)$/.test(n)) assets.push(path.relative(webRoot, p)); } })(path.join(webRoot, "app")); (function walk(d) { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else if (!/\.(ts|tsx|mts)$/.test(n)) assets.push(path.relative(webRoot, p)); } })(path.join(webRoot, "src"));
for (const f of assets) { const [feat, t] = assetOwner(f); map[f] = { feature: feat, sub: null, kind: "asset", target: t }; }
// collisions
const seen = {}; for (const [f, v] of Object.entries(map)) { (seen[v.target] ??= []).push(f); }
const coll = Object.entries(seen).filter(([, v]) => v.length > 1);
fs.writeFileSync(new URL("./feature-map.json", import.meta.url), JSON.stringify(map, null, 1));
const counts = {}; for (const v of Object.values(map)) { const k = v.feature ?? "(route/app)"; counts[k] = (counts[k] ?? 0) + 1; }
console.log("entries", Object.keys(map).length, "collisions", coll.length, "notes", notes.length);
console.log(Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} ${k}`).join("\n"));
for (const c of coll.slice(0, 20)) console.log("COLLISION", c[0], c[1].join(" | "));
for (const n of notes.slice(0, 20)) console.log(n);
