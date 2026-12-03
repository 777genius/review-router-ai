// Declared useEdges without any import edge in apps/web (tests included).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { importsOf, resolveSpec } from "../phase3a/model.ts";
const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/u, "");
const profile = JSON.parse(readFileSync(join(REPO, "apps/web/architecture/consumer-module-profile.json"), "utf8"));
const subs: Record<string, string[]> = profile.subFeatures ?? {};
const walk = (dir: string, out: string[]) => {
  for (const e of readdirSync(join(REPO, dir), { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mts)$/u.test(e.name) && !e.name.endsWith(".d.ts")) out.push(p);
  }
};
const all: string[] = [];
walk("apps/web", all);
const files = new Set(all);
const owner = (f: string): string | null => {
  const m = f.match(/^apps\/web\/src\/features\/([^/]+)\/(?:features\/([^/]+)\/)?/u);
  if (!m) return null;
  return m[2] && (subs[m[1]!] ?? []).includes(m[2]) ? `${m[1]}/${m[2]}` : m[1]!;
};
const used = new Set<string>();
for (const f of all) {
  const from = owner(f);
  if (!from) continue;
  let stmts;
  try { stmts = importsOf(f, readFileSync(join(REPO, f), "utf8")); } catch { continue; }
  for (const s of stmts) {
    const t = resolveSpec(f, s.specifier, files);
    if (!t) continue;
    const to = owner(t);
    if (to && to !== from) used.add(`${from} -> ${to}`);
  }
}
const declared = profile.useEdges.map((e: { from: string; to: string }) => `${e.from} -> ${e.to}`);
const unused = declared.filter((d: string) => !used.has(d));
console.log(`declared=${declared.length} unused=${unused.length}`);
for (const u of unused) console.log("UNUSED", u);
