// Modules that joined the client graph since the phase-3a start, with the surface that pulled them.
import { statSync } from "node:fs";
import { join } from "node:path";
import { buildModel, REPO } from "./model.ts";
import { buildSourceGraph } from "../../scripts/web-feature-slices/source-graph.ts";
const m = buildModel();
const snap = buildSourceGraph(join(REPO, "tmp/phase3a/start-snapshot"), "apps/web");
// start client graph
const rt = new Map<string, string[]>();
for (const e of snap.edges) if (!e.typeOnly) rt.set(e.from, [...(rt.get(e.from) ?? []), e.to]);
const start = new Set<string>();
const q: string[] = [];
for (const f of snap.files.values()) if (!f.test && f.directive === "use client") (start.add(f.path), q.push(f.path));
while (q.length) { const c = q.shift()!; if (snap.files.get(c)?.directive === "use server") continue; for (const t of rt.get(c) ?? []) if (!start.has(t)) (start.add(t), q.push(t)); }
const added = [...m.clientGraph].filter((p) => !start.has(p) && !/\/(public|ui|server)\.ts$/u.test(p));
let bytes = 0;
const rows = added.map((p) => { const b = statSync(join(REPO, p)).size; bytes += b; return [b, p] as const; }).sort((a, b) => b[0] - a[0]);
for (const [b, p] of rows) console.log(b, p.replace("apps/web/src/features/", ""));
console.log("added modules", added.length, "source bytes", bytes, "start client modules", start.size, "now", m.clientGraph.size);
