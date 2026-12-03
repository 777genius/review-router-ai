// Phase 3b symbol redirect: move named imports/re-exports of given symbols from
// old modules to a new module chosen per importer.
//   node tmp/phase3b/redirect.ts <spec.json> [--dry]
// spec: {
//   "names": ["A", "B"],                       // exported names to move (as exported by the old modules)
//   "from": ["apps/web/...old.ts", ...],        // modules whose imports are rewritten
//   "rules": [{ "prefix": "apps/web/src/features/x/", "target": "apps/web/src/features/x/application/a.ts" },
//             { "prefix": "", "target": "apps/web/src/features/x/public.ts" }],
//   "skip": ["apps/web/...file.ts"],            // importers left alone
//   "scope": ["apps/web", "scripts"]            // roots to scan (default apps/web)
// }
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { importsOf, resolveSpec } from "../phase3a/model.ts";
import type { ImportStmt } from "../phase3a/model.ts";

const REPO = new URL("../..", import.meta.url).pathname.replace(/\/$/u, "");
type Rule = { prefix: string; target: string };
type Spec = { names: string[]; from: string[]; rules: Rule[]; skip?: string[]; scope?: string[] };
const spec = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Spec;
const dry = process.argv.includes("--dry");
const names = new Set(spec.names);
const from = new Set(spec.from);
const skip = new Set(spec.skip ?? []);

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
const scan: string[] = [];
for (const root of spec.scope ?? ["apps/web"]) {
  if (/\.(ts|tsx|mts)$/u.test(root)) scan.push(root);
  else walk(root, scan);
}

const relSpec = (importer: string, target: string) => {
  let r = posix.relative(posix.dirname(importer), target).replace(/\.(ts|tsx)$/u, "");
  if (!r.startsWith(".")) r = `./${r}`;
  return r;
};
const ruleFor = (file: string) => spec.rules.find((r) => file.startsWith(r.prefix));

let changed = 0;
const report: string[] = [];
for (const file of scan) {
  if (skip.has(file)) continue;
  const src = readFileSync(join(REPO, file), "utf8");
  let stmts: ImportStmt[];
  try {
    stmts = importsOf(file, src);
  } catch {
    continue;
  }
  const hits = stmts.filter(
    (s) =>
      (s.kind === "import" || s.kind === "reexport") &&
      from.has(resolveSpec(file, s.specifier, files) ?? "") &&
      s.names.some((n) => names.has(n.imported)),
  );
  if (hits.length === 0) continue;
  const rule = ruleFor(file);
  if (!rule) throw new Error(`${file}: no rule`);
  if (rule.target === file) continue;
  const edits: { start: number; end: number; text: string }[] = [];
  const moved: { kind: "import" | "reexport"; text: string }[] = [];
  for (const s of hits) {
    if (s.hasNamespace) throw new Error(`${file}:${s.line} namespace import`);
    const keep = s.names.filter((n) => !names.has(n.imported));
    const go = s.names.filter((n) => names.has(n.imported));
    const fmt = (list: typeof go, declType: boolean) =>
      list
        .map((n) => `${!declType && n.typeOnly ? "type " : ""}${n.imported}${n.local !== n.imported ? ` as ${n.local}` : ""}`)
        .join(", ");
    const head = s.kind === "import" ? "import" : "export";
    const typeKw = s.declTypeOnly ? " type" : "";
    let replacement = "";
    if (keep.length > 0 || s.hasDefault) {
      const original = src.slice(s.stmtStart, s.stmtEnd);
      const def = s.hasDefault ? original.match(/^import\s+(?:type\s+)?([A-Za-z_$][\w$]*)/u)?.[1] : undefined;
      const parts = [def, keep.length ? `{ ${fmt(keep, s.declTypeOnly)} }` : undefined].filter(Boolean).join(", ");
      replacement = `${head}${typeKw} ${parts} from ${JSON.stringify(s.specifier)};`;
    }
    const end = replacement === "" && src[s.stmtEnd] === "\n" ? s.stmtEnd + 1 : s.stmtEnd;
    edits.push({ start: s.stmtStart, end, text: replacement });
    moved.push({ kind: s.kind as "import" | "reexport", text: `${head}${typeKw} { ${fmt(go, s.declTypeOnly)} } from ${JSON.stringify(relSpec(file, rule.target))};` });
  }
  // insert moved statements after the last import statement of the file
  const lastImport = stmts.filter((s) => s.kind === "import" || s.kind === "reexport" || s.kind === "export-all").reduce((m, s) => Math.max(m, s.stmtEnd), 0);
  edits.sort((a, b) => b.start - a.start);
  let out = src;
  const insertAt = lastImport;
  let insertion = moved.map((m) => `\n${m.text}`).join("");
  // apply edits (all are before or at insertAt)
  out = out.slice(0, insertAt) + insertion + out.slice(insertAt);
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);

  report.push(`${file}: ${hits.length} stmt -> ${relSpec(file, rule.target)}`);
  if (!dry) writeFileSync(join(REPO, file), out);
  changed++;
}
console.log(report.join("\n"));
console.log(`changed ${changed}${dry ? " (dry)" : ""}`);
