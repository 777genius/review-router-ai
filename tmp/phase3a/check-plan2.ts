// Plan-level surface safety: public/ui value sources client-safe; RSC importers never load client-only API modules.
import { plan, surfaceFile } from "./decide.ts";
const p = plan();
const m = p.model;
type Entry = { rsc: Set<string>; client: Set<string>; values: Set<string> };
const S = new Map<string, Entry>();
const get = (k: string) => S.get(k) ?? (S.set(k, { rsc: new Set(), client: new Set(), values: new Set() }), S.get(k)!);
for (const d of p.decisions) {
  if (!d.surface) continue;
  const e = get(surfaceFile(d.owner, d.surface));
  const value = !d.typeOnlyStmt && d.names.some((n) => !n.typeOnly && n.kind !== "type");
  if (!d.test && !d.typeOnlyStmt) {
    if (m.rscGraph.has(d.importer) && m.facts(d.importer)?.directive !== "use client") e.rsc.add(d.importer);
    if (m.clientGraph.has(d.importer) && m.facts(d.importer)?.directive !== "use server") e.client.add(d.importer);
  }
  if (value) e.values.add(d.target);
  if (d.republished && value) get(surfaceFile(d.to, d.surface)).values.add(d.target);
}
let bad = 0;
for (const [k, e] of [...S].sort()) {
  if (k.endsWith("/server.ts")) {
    if (e.client.size) { console.log(`BAD ${k} client importers ${[...e.client].join(",")}`); bad++; }
    continue;
  }
  for (const t of e.values) {
    const u = m.clientUnsafe(t);
    if (u) { console.log(`BAD ${k}: ${t} unsafe ${u}`); bad++; }
    const c = m.clientOnlyApi(t);
    if (c && e.rsc.size) { console.log(`BAD ${k}: ${t} client-only ${c}; rsc importers ${[...e.rsc].join(",")}`); bad++; }
    else if (c) console.log(`note ${k}: ${t} client-only API, no RSC importer yet`);
  }
}
console.log("problems", bad);
