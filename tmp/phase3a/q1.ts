import { plan } from "./decide.ts";
const p = plan();
const m = p.model;
const rows = p.decisions.filter((d) => d.surface === "server" && (m.clientGraph.has(d.importer) || m.facts(d.importer)?.directive === "use client"));
for (const d of rows) console.log(d.importer, d.stmt.line, d.target, d.typeOnlyStmt, m.facts(d.importer)?.directive, d.test);
console.log(rows.length);
