// Phase 3b: inside one feature, replace imports of its own surfaces with imports
// of the defining modules (surfaces are for other features). Interface code keeps
// reaching server adapters through the feature's server.ts (own-layer rule).
//   node tmp/phase3b/inline-own.ts <spec.json> [--dry]
// spec: {
//   "root": "apps/web/src/features/x",           // files scanned (sub-feature dirs excluded)
//   "surfaces": ["apps/web/src/features/x/public.ts", ...],  // surfaces to inline
//   "server": "apps/web/src/features/x/server.ts",  // where interface code reaches server adapters
//   "extra": ["apps/web/...file.ts"]               // more importers to rewrite
// }
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { importsOf, resolveSpec } from "../phase3a/model.ts";

const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/u, "");
type Spec = { root: string; surfaces: string[]; server: string; extra?: string[] };
const spec = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Spec;
const dry = process.argv.includes("--dry");
const surfaces = new Set(spec.surfaces);

const walk = (dir: string, out: string[], skipSubs: boolean) => {
  for (const e of readdirSync(join(REPO, dir), { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (skipSubs && p === `${spec.root}/features`) continue;
      walk(p, out, skipSubs);
    } else if (/\.(ts|tsx|mts)$/u.test(e.name) && !e.name.endsWith(".d.ts")) out.push(p);
  }
};
const all: string[] = [];
walk("apps/web", all, false);
const files = new Set(all);
const scan: string[] = [];
walk(spec.root, scan, true);
scan.push(...(spec.extra ?? []));

/** name exported by a surface -> defining module (following surfaces in the set). */
const origin = (surface: string, name: string, seen = new Set<string>()): { module: string; name: string } => {
  if (seen.has(surface)) throw new Error(`surface cycle at ${surface}`);
  seen.add(surface);
  const src = readFileSync(join(REPO, surface), "utf8");
  for (const s of importsOf(surface, src)) {
    if (s.kind !== "reexport") continue;
    const n = s.names.find((x) => x.local === name);
    if (!n) continue;
    const target = resolveSpec(surface, s.specifier, files);
    if (!target) throw new Error(`${surface}: cannot resolve ${s.specifier}`);
    return surfaces.has(target) ? origin(target, n.imported, seen) : { module: target, name: n.imported };
  }
  throw new Error(`${surface} does not re-export ${name}`);
};

const relSpec = (importer: string, target: string) => {
  let r = posix.relative(posix.dirname(importer), target).replace(/\.(ts|tsx)$/u, "");
  if (!r.startsWith(".")) r = `./${r}`;
  return r;
};
const serverAdapter = (m: string) => /\/adapters\/(server|inbound-http)\//u.test(m);
const isSurface = (f: string) => /\/(public|ui|server)\.ts$/u.test(f) && posix.dirname(f) === spec.root;

let changed = 0;
for (const file of scan) {
  const src = readFileSync(join(REPO, file), "utf8");
  const stmts = importsOf(file, src);
  const hits = stmts.filter(
    (s) => (s.kind === "import" || s.kind === "reexport") && surfaces.has(resolveSpec(file, s.specifier, files) ?? ""),
  );
  if (hits.length === 0) continue;
  const interfaceServer = /\/interface\//u.test(file) && !/^["']use client["']/mu.test(src.trimStart().split("\n")[0] ?? "");
  const edits: { start: number; end: number; text: string }[] = [];
  for (const s of hits) {
    if (s.hasNamespace || s.hasDefault) throw new Error(`${file}:${s.line} namespace/default import`);
    const surface = resolveSpec(file, s.specifier, files)!;
    const groups = new Map<string, string[]>();
    for (const n of s.names) {
      const o = origin(surface, n.imported);
      let target = o.module;
      let imported = o.name;
      if (serverAdapter(o.module) && !isSurface(file) && !serverAdapter(file) && !/\/adapters\//u.test(file)) {
        if (!interfaceServer && !/\.test\.tsx?$/u.test(file)) throw new Error(`${file}: client code imports server ${n.imported}`);
        target = spec.server;
        imported = n.local === n.imported ? n.imported : n.imported;
        if (target === file) continue;
      }
      const head = s.kind === "import" ? n.local : n.local;
      const text =
        s.kind === "import"
          ? `${!s.declTypeOnly && n.typeOnly ? "type " : ""}${imported}${head !== imported ? ` as ${head}` : ""}`
          : `${!s.declTypeOnly && n.typeOnly ? "type " : ""}${imported}${head !== imported ? ` as ${head}` : ""}`;
      (groups.get(target) ?? groups.set(target, []).get(target)!).push(text);
    }
    const kw = s.kind === "import" ? "import" : "export";
    const typeKw = s.declTypeOnly ? " type" : "";
    const text = [...groups]
      .map(([target, names]) => `${kw}${typeKw} { ${names.join(", ")} } from ${JSON.stringify(relSpec(file, target))};`)
      .join("\n");
    edits.push({ start: s.stmtStart, end: s.stmtEnd, text });
  }
  edits.sort((a, b) => b.start - a.start);
  let out = src;
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  console.log(`${file}: ${hits.length} stmt`);
  if (!dry) writeFileSync(join(REPO, file), out);
  changed++;
}
console.log(`changed ${changed}${dry ? " (dry)" : ""}`);
