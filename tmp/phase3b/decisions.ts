// Print phase-3a decisions (surface choice or skip reason) for current deep imports.
import { plan } from "../phase3a/decide.ts";
const p = plan();
const filter = process.argv[2];
for (const d of p.decisions as any[]) {
  if (filter && !d.importer.includes(filter)) continue;
  console.log(`${d.importer.replace("apps/web/src/features/", "")} -> ${d.target.replace("apps/web/src/features/", "")} : ${d.surface ?? "SKIP " + (d.reason ?? "")}${d.republished ? " (republished)" : ""}`);
}
