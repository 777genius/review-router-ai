// Verify curated surfaces on disk: client safety of public/ui, RSC safety, no client -> server.ts.
import { buildModel, importsOf, readSrc, resolveSpec } from "./model.ts";
const m = buildModel();
let bad = 0;
const surfaces = [...m.files].filter((f) => m.place(f).scope === "feature" && (m.place(f) as any).area === "surface");
const importersOf = new Map<string, Array<{ from: string; typeOnly: boolean }>>();
for (const e of m.graph.edges) {
  if (!surfaces.includes(e.to)) continue;
  importersOf.set(e.to, [...(importersOf.get(e.to) ?? []), { from: e.from, typeOnly: e.typeOnly }]);
}
for (const s of surfaces.sort()) {
  const kind = (m.place(s) as any).surface as string;
  const values: string[] = [];
  for (const st of importsOf(s, readSrc(s))) {
    if (st.kind !== "reexport") { console.log(`BAD ${s}: non re-export statement`); bad++; continue; }
    const t = resolveSpec(s, st.specifier, m.files);
    if (!t) { console.log(`BAD ${s}: unresolved ${st.specifier}`); bad++; continue; }
    if (!st.declTypeOnly && st.names.some((n) => !n.typeOnly)) values.push(t);
  }
  const imps = importersOf.get(s) ?? [];
  if (kind === "server") {
    for (const i of imps) {
      if (m.facts(i.from)?.test) continue;
      if (m.clientGraph.has(i.from) && m.facts(i.from)?.directive !== "use server") {
        console.log(`BAD client-graph ${i.from} imports ${s}${i.typeOnly ? " (type)" : ""}`); bad++;
      }
    }
    continue;
  }
  for (const t of values) {
    const u = m.clientUnsafe(t);
    if (u) { console.log(`BAD ${s}: value source ${t} is client-unsafe: ${u}`); bad++; }
  }
  const rsc = imps.filter((i) => !i.typeOnly && !m.facts(i.from)?.test && m.rscGraph.has(i.from) && m.facts(i.from)?.directive !== "use client");
  if (rsc.length)
    for (const t of values) {
      const c = m.clientOnlyApi(t);
      if (c) { console.log(`BAD ${s}: server-graph importers (${rsc.map((i) => i.from).join(", ")}) load ${t} using client-only API ${c}`); bad++; }
    }
}
// Every surface name is imported through the surface by some other file.
const used = new Map<string, Set<string>>();
for (const f of m.files) {
  if (!/\.[cm]?[jt]sx?$/u.test(f) || m.place(f).scope === "excluded") continue;
  let stmts;
  try {
    stmts = importsOf(f, readSrc(f));
  } catch {
    continue;
  }
  for (const st of stmts) {
    const t = resolveSpec(f, st.specifier, m.files);
    if (!t || !surfaces.includes(t)) continue;
    const set = used.get(t) ?? new Set<string>();
    used.set(t, set);
    if (st.hasNamespace || st.kind === "export-all") set.add("*");
    for (const n of st.names) set.add(n.imported);
  }
}
for (const s of surfaces) {
  const names = importsOf(s, readSrc(s)).flatMap((st) => st.names.map((n) => n.local));
  const u = used.get(s) ?? new Set();
  if (u.has("*")) continue;
  for (const n of names)
    if (!u.has(n)) {
      console.log(`BAD ${s}: ${n} is not imported through the surface`);
      bad++;
    }
}
console.log(`surfaces ${surfaces.length}, problems ${bad}`);
process.exit(bad ? 1 : 0);
