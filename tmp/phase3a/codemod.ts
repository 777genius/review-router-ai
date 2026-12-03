// Phase 3a codemod: curated surfaces and cross-feature imports through them.
//   node tmp/phase3a/codemod.ts --features=a,b [--dry]
//   node tmp/phase3a/codemod.ts --all [--dry]
//   node tmp/phase3a/codemod.ts --undo=<run-id>
// Every write is backed up under tmp/phase3a/backup/<run-id>; --undo restores
// the originals and removes the files the run created.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { plan } from "./decide.ts";
import type { Decision } from "./decide.ts";
import type { Surface } from "./analyze.ts";
import { importsOf, parse, REPO, resolveSpec } from "./model.ts";

const args = process.argv.slice(2);
const arg = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const dry = args.includes("--dry");

const backupRoot = join(REPO, "tmp/phase3a/backup");

if (arg("undo")) {
  const dir = join(backupRoot, arg("undo")!);
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as {
    modified: string[];
    created: string[];
  };
  for (const file of manifest.modified) writeFileSync(join(REPO, file), readFileSync(join(dir, "files", file)));
  for (const file of manifest.created) rmSync(join(REPO, file));
  console.log(`restored ${manifest.modified.length}, removed ${manifest.created.length}`);
  process.exit(0);
}

const topOf = (id: string) => id.split("/")[0]!;
const featureRoot = (id: string) => {
  const [top, sub] = id.split("/");
  return sub === undefined ? `apps/web/src/features/${top}` : `apps/web/src/features/${top}/features/${sub}`;
};
const surfacePath = (id: string, s: Surface) => `${featureRoot(id)}/${s}.ts`;

const p = plan();
const recipients = args.includes("--all") ? null : new Set((arg("features") ?? "").split(",").filter(Boolean));
const chosen = p.decisions.filter((d) => d.surface && (recipients === null || recipients.has(topOf(d.owner))));
if (chosen.length === 0) {
  console.log("nothing to do");
  process.exit(0);
}

// ---------------------------------------------------------------- surfaces
type SurfaceSymbols = Map<string, Map<string, boolean>>; // source path -> name -> value?
const surfaces = new Map<string, SurfaceSymbols>(); // surface file -> ...
const add = (file: string, source: string, name: string, value: boolean) => {
  const bySource = surfaces.get(file) ?? new Map();
  surfaces.set(file, bySource);
  const names = bySource.get(source) ?? new Map();
  bySource.set(source, names);
  names.set(name, (names.get(name) ?? false) || value);
};
for (const d of chosen) {
  const s = d.surface!;
  for (const n of d.names) {
    const value = !n.typeOnly && !d.stmt.declTypeOnly && n.kind !== "type";
    add(surfacePath(d.to, s), d.target, n.imported, value);
    if (d.republished) add(surfacePath(d.owner, s), surfacePath(d.to, s), n.imported, value);
  }
}

// Merge with an existing surface file.
for (const [file, bySource] of surfaces) {
  if (!existsSync(join(REPO, file))) continue;
  for (const st of importsOf(file, readFileSync(join(REPO, file), "utf8"))) {
    if (st.kind !== "reexport") throw new Error(`${file}: unexpected statement`);
    const source = resolveSpec(file, st.specifier, new Set(p.model.files).add(file));
    if (!source) throw new Error(`${file}: cannot resolve ${st.specifier}`);
    for (const n of st.names) {
      const names = bySource.get(source) ?? new Map();
      bySource.set(source, names);
      names.set(n.imported, (names.get(n.imported) ?? false) || !n.typeOnly);
    }
  }
}

const relSpec = (fromFile: string, toFile: string, ext: string) => {
  let r = posix.relative(posix.dirname(fromFile), toFile.replace(/\.[cm]?[jt]sx?$/u, ""));
  if (!r.startsWith(".")) r = `./${r}`;
  return r + ext;
};

function renderSurface(file: string, bySource: SurfaceSymbols): string {
  const lines: string[] = [];
  const all = new Map<string, string>();
  for (const [source, names] of [...bySource].sort(([a], [b]) => (a < b ? -1 : 1))) {
    for (const name of names.keys()) {
      const prev = all.get(name);
      if (prev && prev !== source) throw new Error(`${file}: ${name} from ${prev} and ${source}`);
      all.set(name, source);
    }
    const spec = relSpec(file, source, "");
    const values = [...names].filter(([, v]) => v).map(([n]) => n).sort();
    const types = [...names].filter(([, v]) => !v).map(([n]) => n).sort();
    if (values.length) lines.push(`export { ${values.join(", ")} } from "${spec}";`);
    if (types.length) lines.push(`export type { ${types.join(", ")} } from "${spec}";`);
  }
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------- importers
const byImporter = new Map<string, Decision[]>();
for (const d of chosen) byImporter.set(d.importer, [...(byImporter.get(d.importer) ?? []), d]);

const extOf = (spec: string) => (/\.(?:tsx?|mts)$/u.test(spec) ? ".ts" : /\.[cm]?jsx?$/u.test(spec) ? ".js" : "");
function newSpecifier(importer: string, old: string, surface: string): string {
  // Always relative: vitest has no `@/` alias, so an aliased surface would only
  // load where a test mocks that exact bare id.
  return relSpec(importer, surface, extOf(old));
}

type Edit = { start: number; end: number; text: string };
function applyEdits(src: string, edits: Edit[]): string {
  let out = src;
  for (const e of [...edits].sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

// Per-file max-lines ceilings (architecture doc 83): merging imports must not cross them.
const ceilings = new Map<string, number>(
  [...readFileSync(join(REPO, "eslint.config.mjs"), "utf8").matchAll(/^\s*"(apps\/web\/[^"]+)": (\d+),$/gmu)].map((m) => [
    m[1]!,
    Number(m[2]),
  ]),
);
const prettier = await import(join(REPO, "node_modules/prettier/index.mjs"));
const prettierOptions = (await prettier.resolveConfig(join(REPO, "package.json"))) ?? {};
async function formattedLines(file: string, text: string): Promise<number> {
  const out: string = await prettier.format(text, { ...prettierOptions, filepath: join(REPO, file) });
  return out.endsWith("\n") ? out.split("\n").length - 1 : out.split("\n").length;
}

async function rewriteImporter(file: string, decisions: Decision[], files: Set<string>): Promise<string> {
  const src = readFileSync(join(REPO, file), "utf8");
  const edits: Edit[] = [];
  for (const d of decisions) {
    const surface = surfacePath(d.owner, d.surface!);
    const spec = newSpecifier(file, d.stmt.specifier, surface);
    const quote = src[d.stmt.litStart]!;
    edits.push({ start: d.stmt.litStart, end: d.stmt.litEnd, text: `${quote}${spec}${quote}` });
  }
  let out = applyEdits(src, edits);
  // Merge named imports of one kind from one surface into one statement.
  const program = parse(file, out);
  const groups = new Map<string, any[]>();
  for (const st of program.body as any[]) {
    if (st.type !== "ImportDeclaration") continue;
    const specs = st.specifiers ?? [];
    if (specs.length === 0 || specs.some((s: any) => s.type !== "ImportSpecifier")) continue;
    const target = resolveSpec(file, st.source.value, files);
    if (!target || !/\/(public|ui|server)\.ts$/u.test(target)) continue;
    const key = `${target}\u0000${st.importKind}`;
    groups.set(key, [...(groups.get(key) ?? []), st]);
  }
  const merges: Edit[] = [];
  for (const statements of groups.values()) {
    if (statements.length < 2) continue;
    const [first, ...rest] = statements;
    const parts = statements.flatMap((st: any) => st.specifiers.map((s: any) => out.slice(s.start, s.end)));
    const keyword = first.importKind === "type" ? "import type" : "import";
    merges.push({
      start: first.start,
      end: first.end,
      text: `${keyword} { ${parts.join(", ")} } from ${out.slice(first.source.start, first.source.end)};`,
    });
    for (const st of rest) {
      let end = st.end;
      while (out[end] === "\n" || out[end] === "\r") {
        end += 1;
        if (out[end - 1] === "\n") break;
      }
      const before = out.slice(Math.max(0, st.start - 200), st.start);
      if (/\/\/[^\n]*\n\s*$|\*\/\s*$/u.test(before)) console.warn(`WARN comment above merged import ${file}:${st.start}`);
      merges.push({ start: st.start, end, text: "" });
    }
  }
  const merged = applyEdits(out, merges);
  const ceiling = ceilings.get(file);
  if (ceiling !== undefined && merges.length > 0 && (await formattedLines(file, merged)) > ceiling) {
    console.warn(`NOTE ${file}: imports left unmerged to stay within its max-lines ceiling ${ceiling}`);
    return out;
  }
  return merged;
}

// ---------------------------------------------------------------- write
const runId = new Date().toISOString().replace(/[:.]/gu, "-");
const backup = join(backupRoot, runId);
const modified: string[] = [];
const created: string[] = [];
const write = (file: string, content: string) => {
  const abs = join(REPO, file);
  if (dry) {
    console.log(`--- ${file}\n${content.length > 4000 ? `${content.slice(0, 4000)}...` : content}`);
    return;
  }
  if (existsSync(abs)) {
    if (!modified.includes(file) && !created.includes(file)) {
      mkdirSync(dirname(join(backup, "files", file)), { recursive: true });
      writeFileSync(join(backup, "files", file), readFileSync(abs));
      modified.push(file);
    }
  } else created.push(file);
  writeFileSync(abs, content);
};

const files = new Set(p.model.files);
for (const file of surfaces.keys()) files.add(file);
for (const [file, bySource] of surfaces) write(file, renderSurface(file, bySource));
for (const [file, decisions] of byImporter) {
  if (dry) continue;
  write(file, await rewriteImporter(file, decisions, files));
}

// feature-map entries for new surface files
const mapPath = "apps/web/architecture/feature-map.json";
const map = JSON.parse(readFileSync(join(REPO, mapPath), "utf8"));
for (const file of [...surfaces.keys()].sort()) {
  const local = file.slice("apps/web/".length);
  if (map.entries[local]) continue;
  const rel = file.slice("apps/web/src/features/".length).split("/");
  const feature = rel[0];
  const sub = rel[1] === "features" ? rel[2] : null;
  map.entries[local] = { feature, sub, kind: "module", target: local };
}
// New entries are appended (sorted among themselves); existing order stays.
write(mapPath, `${JSON.stringify(map, null, 2)}\n`);

// profile: use edges and republications
const profilePath = "apps/web/architecture/consumer-module-profile.json";
const profile = JSON.parse(readFileSync(join(REPO, profilePath), "utf8"));
const edgeKeys = new Set(profile.useEdges.map((e: any) => `${e.from}>${e.to}`));
const newEdges = p.edgesToAdd.filter((e) => recipients === null || recipients.has(topOf(e.to)));
for (const e of newEdges) if (!edgeKeys.has(`${e.from}>${e.to}`)) profile.useEdges.push(e);
const edgeKey = (e: any) => `${e.from}>${e.to}`;
profile.useEdges.sort((a: any, b: any) => (edgeKey(a) < edgeKey(b) ? -1 : 1));
const repKeys = new Set(profile.republications.map((r: any) => `${r.from}>${r.to}>${r.surface}`));
const reps = new Map<string, { from: string; to: string; surface: string }>();
for (const d of chosen)
  if (d.republished) reps.set(`${d.owner}>${d.to}>public`, { from: d.owner, to: d.to, surface: "public" });
for (const [k, r] of reps) if (!repKeys.has(k)) profile.republications.push(r);
write(profilePath, `${JSON.stringify(profile, null, 2)}\n`);

if (!dry) {
  mkdirSync(backup, { recursive: true });
  writeFileSync(join(backup, "manifest.json"), JSON.stringify({ modified, created }, null, 2));
  console.log(`run ${runId}: modified ${modified.length}, created ${created.length}`);
}
console.log(
  `decisions ${chosen.length}, surfaces ${surfaces.size}, symbols ${[...surfaces.values()].reduce((n, s) => n + [...s.values()].reduce((m, x) => m + x.size, 0), 0)}, edges +${newEdges.length}, republications +${reps.size}`,
);
