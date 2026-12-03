// One-shot: give every inbound-http route handler a name unique in its
// feature (`handle<Route><Method>`), so server.ts can re-export it by name.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { REPO, resolveSpec, importsOf } from "./model.ts";

const dry = process.argv.includes("--dry");
const words: Record<string, string> = { github: "GitHub", gitlab: "GitLab" };
const pascal = (base: string) =>
  base
    .split("-")
    .map((w) => words[w] ?? w[0]!.toUpperCase() + w.slice(1))
    .join("");

function walk(dir: string, out: string[]): string[] {
  for (const e of readdirSync(join(REPO, dir), { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(p, out);
    else if (/\.[cm]?[jt]sx?$/u.test(e.name)) out.push(p);
  }
  return out;
}
const all = walk("apps/web", []);
const files = new Set(all);
const handlers = all.filter((f) => /\/adapters\/inbound-http\/[^/]+-route\.ts$/u.test(f));
const renames = new Map<string, Map<string, string>>(); // module -> old -> new
for (const file of handlers) {
  const src = readFileSync(join(REPO, file), "utf8");
  const base = posix.basename(file).replace(/-route\.ts$/u, "");
  const map = new Map<string, string>();
  let out = src;
  for (const m of src.matchAll(/^export (?:async )?function (handle(Get|Post|Put|Patch|Delete))\b/gmu)) {
    const next = `handle${pascal(base)}${m[2]}`;
    map.set(m[1]!, next);
    const uses = [...src.matchAll(new RegExp(`\\b${m[1]}\\b`, "gu"))].length;
    if (uses !== 1) throw new Error(`${file}: ${m[1]} used ${uses} times`);
    out = out.replace(new RegExp(`(^export (?:async )?function )${m[1]}\\b`, "mu"), `$1${next}`);
  }
  if (map.size === 0) continue;
  renames.set(file, map);
  if (dry) console.log(file, Object.fromEntries(map));
  else writeFileSync(join(REPO, file), out);
}
// Importers: route files and anything else that names these handlers.
let touched = 0;
for (const file of all) {
  if (renames.has(file)) continue;
  const src = readFileSync(join(REPO, file), "utf8");
  if (!/\bhandle(Get|Post|Put|Patch|Delete)\b/u.test(src)) continue;
  const stmts = importsOf(file, src).filter((s) => s.kind === "import" || s.kind === "reexport");
  let out = src;
  let changed = false;
  for (const st of stmts) {
    const target = resolveSpec(file, st.specifier, files);
    const map = target ? renames.get(target) : undefined;
    if (!map) continue;
    for (const n of st.names) {
      const next = map.get(n.imported);
      if (!next) continue;
      if (n.local !== n.imported) throw new Error(`${file}: aliased ${n.imported}`);
      out = out.replace(new RegExp(`\\b${n.imported}\\b`, "gu"), next);
      changed = true;
    }
  }
  if (!changed) {
    console.warn(`WARN ${file} names a handler without importing a handler module`);
    continue;
  }
  touched += 1;
  if (dry) console.log("importer", file);
  else writeFileSync(join(REPO, file), out);
}
console.log(`modules ${renames.size}, handlers ${[...renames.values()].reduce((n, m) => n + m.size, 0)}, importers ${touched}`);
