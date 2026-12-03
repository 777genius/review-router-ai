import { readFileSync } from "node:fs";
import { join } from "node:path";
import { plan, surfaceFile } from "./decide.ts";
import { REPO, importsOf, readSrc } from "./model.ts";
const p = plan();
const m = p.model;
type Entry = { importers: Set<string>; values: Set<string> };
const surfaces = new Map<string, Entry>();
for (const d of p.decisions) {
  if (!d.surface) continue;
  const key = surfaceFile(d.owner, d.surface);
  const e = surfaces.get(key) ?? { importers: new Set(), values: new Set() };
  surfaces.set(key, e);
  if (!d.test) e.importers.add(d.importer);
  const value = !d.typeOnlyStmt && d.names.some((n) => !n.typeOnly && n.kind !== "type");
  if (value) e.values.add(d.target);
}
// Client-only React/Next APIs that break in the react-server graph.
const clientOnly = /\b(useState|useEffect|useLayoutEffect|useReducer|useRef|useContext|createContext|useTransition|useOptimistic|useActionState|useSyncExternalStore|useDeferredValue|useImperativeHandle|useInsertionEffect|useFormStatus|useRouter|usePathname|useSearchParams|useParams|useSelectedLayoutSegment)\b/u;
const runtime = new Map<string, string[]>();
for (const e of m.graph.edges) if (!e.typeOnly) runtime.set(e.from, [...(runtime.get(e.from) ?? []), e.to]);
const unsafe = (start: string): string | null => {
  const seen = new Set([start]);
  const q = [start];
  while (q.length) {
    const cur = q.shift()!;
    if (m.facts(cur)?.directive === "use client") continue;
    if (/\.[jt]sx?$/u.test(cur)) {
      const names = importsOf(cur, readSrc(cur))
        .filter((st) => ["react", "react-dom", "next/navigation", "react-dom/client"].includes(st.specifier) && !st.declTypeOnly)
        .flatMap((st) => st.names.filter((n) => !n.typeOnly).map((n) => n.imported));
      if (names.some((n) => clientOnly.test(n))) return `${cur} (${names.filter((n) => clientOnly.test(n)).join(",")})`;
    }
    for (const to of runtime.get(cur) ?? []) if (!seen.has(to)) (seen.add(to), q.push(to));
  }
  return null;
};
for (const [key, e] of [...surfaces].sort()) {
  if (key.endsWith("/server.ts")) continue;
  const server = [...e.importers].filter((f) => m.facts(f)?.directive !== "use client" && !m.clientGraph.has(f));
  const both = [...e.importers].filter((f) => m.facts(f)?.directive !== "use client" && m.rscGraph.has(f));
  if (server.length + both.length === 0) continue;
  for (const t of e.values) {
    if (m.facts(t)?.directive === "use client") continue;
    const bad = unsafe(t);
    if (bad) console.log(`${key.replace("apps/web/src/features/", "")}: ${t.replace("apps/web/src/features/", "")} reaches client-only API in ${bad.replace("apps/web/src/features/", "")}; server importers ${new Set([...server, ...both]).size}`);
  }
}
// sanity: how many value modules in ui/public surfaces are non-"use client" and use client-only APIs at all
let n = 0;
for (const [key, e] of surfaces) {
  if (key.endsWith("/server.ts")) continue;
  for (const t of e.values) if (m.facts(t)?.directive !== "use client" && unsafe(t)) n++;
}
console.log("ui/public value modules that reach client-only APIs (any importer):", n);
console.log("surfaces with server-side importers:", [...surfaces].filter(([k, e]) => !k.endsWith("/server.ts") && [...e.importers].some((f) => m.facts(f)?.directive !== "use client" && !m.clientGraph.has(f))).map(([k]) => k.replace("apps/web/src/features/", "")).join(" "));
