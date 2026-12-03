// One-off split of apps/web/app/dashboard/actions.ts by owner (phase 1b).
//   node tmp/phase1b-actions/split.mjs <stage>
// Always starts from the hub at BASE, so every stage is reproducible: it
// writes every module of stages <= <stage> and the remaining hub (deleted once
// empty). Statements are copied verbatim with their leading comments; a shared
// helper only gains `export` and only in a module without "use server".
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { HUB, references, showBase, statements } from "./lib.mjs";
import { plan } from "./plan.mjs";

const stage = Number(process.argv[2]);
if (!Number.isInteger(stage) || stage < 1) throw new Error("usage: split.mjs <stage>");
const WEB = "apps/web";
const hubLocal = HUB.slice(WEB.length + 1);

const source = showBase(HUB);
const all = statements(HUB, source);
const importStatements = all.filter((s) => s.isImport);
const decls = all.filter((s) => !s.isImport && !s.isDirective);
const byName = new Map(decls.map((d) => [d.name, d]));
if (byName.size !== decls.length) throw new Error("duplicate top-level names");

const imports = new Map();
importStatements.forEach((s, index) => {
  for (const spec of s.node.specifiers)
    imports.set(spec.local.name, {
      index,
      source: s.node.source.value,
      typeDeclaration: s.node.importKind === "type",
      typeSpecifier: spec.importKind === "type",
      kind: spec.type,
      imported: spec.imported?.name ?? null,
    });
});

// ---- ownership (final and at this stage)
const finalOwner = new Map();
for (const entry of plan)
  for (const name of entry.names) {
    if (!byName.has(name)) throw new Error(`plan names unknown ${name}`);
    if (finalOwner.has(name)) throw new Error(`${name} planned twice`);
    finalOwner.set(name, entry);
  }
const unplanned = decls.filter((d) => !finalOwner.has(d.name)).map((d) => d.name);
if (unplanned.length > 0) throw new Error(`unplanned: ${unplanned.join(", ")}`);

const moduleOf = (entry) => entry.path ?? entry.append;
const ownerAt = (name) => {
  const entry = finalOwner.get(name);
  return entry.stage <= stage ? moduleOf(entry) : hubLocal;
};
const directiveOf = (module) =>
  module === hubLocal ? true : plan.find((e) => moduleOf(e) === module).directive === true;

const refs = new Map(
  decls.map((d) => {
    const own = new Set(d.name.split(","));
    return [d.name, [...references(d.node)].filter((n) => !own.has(n))];
  }),
);

// A helper is exported when a declaration of another final module uses it.
const exported = new Set(decls.filter((d) => d.exported).map((d) => d.name));
for (const d of decls)
  for (const used of refs.get(d.name))
    if (byName.has(used) && moduleOf(finalOwner.get(used)) !== moduleOf(finalOwner.get(d.name))) {
      const owner = finalOwner.get(used);
      if (owner.directive === true && !byName.get(used).exported)
        throw new Error(`${used} would be exported from a "use server" module`);
      exported.add(used);
    }

const relative = (fromModule, toFile) => {
  let rel = path.posix.relative(path.posix.dirname(`${WEB}/${fromModule}`), toFile);
  if (!rel.startsWith(".")) rel = `./${rel}`;
  return rel;
};
const rebase = (fromModule, specifier) =>
  specifier.startsWith(".")
    ? relative(fromModule, path.posix.normalize(path.posix.join(path.posix.dirname(HUB), specifier)))
    : specifier;
const stripExt = (file) => file.replace(/\.tsx?$/u, "");

function declarationText(d) {
  const prefix = exported.has(d.name) && !d.exported ? "export " : "";
  if (prefix === "") return d.chunk;
  if (d.lead === "") return prefix + d.body;
  const gap = d.chunk.slice(d.lead.length, d.chunk.length - d.body.length);
  return d.lead + gap + prefix + d.body;
}

function importLines(module, names) {
  const own = new Set(names);
  const needed = new Set(names.flatMap((n) => refs.get(n)).filter((n) => !own.has(n)));
  // from -> { kind, specs }, in first-seen order; cross-module names join an
  // existing declaration of the same module.
  const declarations = new Map();
  const add = (kind, from, spec) => {
    const key = `${kind} ${from}`;
    if (!declarations.has(key)) declarations.set(key, { kind, from, specs: [] });
    declarations.get(key).specs.push(spec);
  };
  for (const s of importStatements) {
    const specs = s.node.specifiers.filter((spec) => needed.has(spec.local.name));
    if (specs.some((spec) => spec.type !== "ImportSpecifier"))
      throw new Error(`unsupported import form in ${s.node.source.value}`);
    const from = rebase(module, s.node.source.value);
    const kind = s.node.importKind === "type" ? "import type" : "import";
    for (const spec of specs) {
      const local = spec.local.name;
      const imported = spec.imported.name;
      add(kind, from, `${spec.importKind === "type" ? "type " : ""}${imported === local ? local : `${imported} as ${local}`}`);
    }
  }
  const cross = [];
  for (const name of needed) {
    if (!byName.has(name)) continue;
    const owner = ownerAt(name);
    if (owner === module) continue;
    if (!exported.has(name)) throw new Error(`${module} needs unexported ${name}`);
    cross.push(name);
  }
  cross.sort((a, b) => decls.indexOf(byName.get(a)) - decls.indexOf(byName.get(b)));
  for (const name of cross) {
    const from = relative(module, stripExt(`${WEB}/${ownerAt(name)}`));
    const type = byName.get(name).node.type === "TSTypeAliasDeclaration";
    add("import", from, type ? `type ${name}` : name);
  }
  const lines = [...declarations.values()].map(
    ({ kind, from, specs }) => `${kind} { ${specs.join(", ")} } from "${from}";`,
  );
  return { lines, needed };
}

function emitModule(module, names) {
  const ordered = decls.filter((d) => names.includes(d.name)).map((d) => d.name);
  const { lines } = importLines(module, ordered);
  const parts = [];
  if (directiveOf(module)) parts.push('"use server";');
  if (lines.length > 0) parts.push(lines.join("\n"));
  parts.push(ordered.map((n) => declarationText(byName.get(n))).join("\n\n"));
  const file = `${WEB}/${module}`;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${parts.join("\n\n")}\n`);
  return file;
}

function emitAppend(entry) {
  const file = `${WEB}/${entry.append}`;
  const base = showBase(file);
  const target = statements(file, base);
  const anchor = target.find((s) => s.name === entry.after);
  if (anchor === undefined) throw new Error(`${file}: no ${entry.after}`);
  const declared = new Set(
    target.flatMap((s) =>
      s.isImport ? s.node.specifiers.map((spec) => spec.local.name) : s.name.split(","),
    ),
  );
  for (const name of entry.names)
    for (const used of refs.get(name))
      if (!declared.has(used) && (imports.has(used) || byName.has(used)))
        throw new Error(`${name} appended to ${file} needs ${used}, which it does not declare`);
  const text = entry.names.map((n) => declarationText(byName.get(n))).join("\n\n");
  const offset = anchor.node.end;
  writeFileSync(file, `${base.slice(0, offset)}\n\n${text}${base.slice(offset)}`);
  return file;
}

const written = [];
for (const entry of plan.filter((e) => e.stage <= stage))
  written.push(entry.append ? emitAppend(entry) : emitModule(entry.path, entry.names));

const remaining = decls.filter((d) => ownerAt(d.name) === hubLocal).map((d) => d.name);
if (remaining.length > 0) written.push(emitModule(hubLocal, remaining));
else if (existsSync(HUB)) unlinkSync(HUB);

const locations = Object.fromEntries(
  decls.filter((d) => d.exported).map((d) => [d.name, `${WEB}/${ownerAt(d.name)}`]),
);
writeFileSync(
  `tmp/phase1b-actions/locations-${stage}.json`,
  `${JSON.stringify({ stage, remaining, locations, exportedHelpers: [...exported].filter((n) => !byName.get(n).exported) }, null, 2)}\n`,
);
console.log(written.join("\n"));
console.log(`hub remaining: ${remaining.length} declarations`);
