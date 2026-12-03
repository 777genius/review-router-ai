import { plan } from "./decide.ts";
const p = plan();
const owner = process.argv[2]!;
for (const d of p.decisions.filter((d) => d.owner.split("/")[0] === owner))
  console.log(`${d.surface ?? "LEAVE"} ${d.importer.replace("apps/web/src/features/", "")}:${d.stmt.line} -> ${d.target.replace("apps/web/src/features/", "")} ${d.reason}`);
