// Usage: node tmp/phase4a/move.mjs <spec.mjs> [--dry]
// Moves whole top-level declarations verbatim from one module into new sibling modules.
// Spec: { source, moves: [{ target, names: [...], directive? }] }
// - The moved text (leading comments included) is copied byte for byte; only `export `
//   is prefixed where another module now needs the name.
// - Imports of the new module are the needed specifiers of the source's own imports
//   (same form, specifier re-relativised) plus imports between the new modules.
// - The source drops imports only the moved code used and imports what it still needs.
// - Every other repository file importing a moved name from the source is rewritten
//   to import it from its new module; other string references are reported.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { parseSync } from "oxc-parser";
import { analyze, repo, resolveSpecifier, specifierFor } from "./lib.mjs";

const specPath = path.resolve(process.argv[2]);
const dry = process.argv.includes("--dry");
const spec = (await import(specPath)).default;
const sourceFile = path.resolve(repo, spec.source);
const code = readFileSync(sourceFile, "utf8");
const parsed = analyze(code, sourceFile);
const { statements, ast } = parsed;
const errors = [];
const notes = [];

// ---- type-context ranges (a reference inside them is a type use) ----
const typeRanges = [];
const typeRoots = new Set([
  "TSTypeAnnotation",
  "TSTypeAliasDeclaration",
  "TSInterfaceDeclaration",
  "TSTypeParameterInstantiation",
  "TSTypeParameterDeclaration",
  "TSClassImplements",
]);
function walk(node, parentType, key) {
  if (node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, parentType, key);
    return;
  }
  if (typeof node.type !== "string") return;
  if (
    typeRoots.has(node.type) ||
    (key === "typeAnnotation" &&
      ["TSAsExpression", "TSSatisfiesExpression", "TSTypeAssertion"].includes(parentType))
  ) {
    typeRanges.push(node.range);
    return;
  }
  for (const [childKey, value] of Object.entries(node)) {
    if (childKey === "parent" || childKey === "range" || childKey === "loc") continue;
    if (value && typeof value === "object") walk(value, node.type, childKey);
  }
}
walk(ast.body, "Program", "body");
const inType = (offset) => typeRanges.some(([s, e]) => s <= offset && offset < e);
const scopeVariables = new Map();
const { scopeManager } = parsed;
const moduleScope = scopeManager.scopes.find((scope) => scope.type === "module");
const statementAt = (offset) =>
  statements.find((s) => s.start <= offset && offset < s.end) ?? null;
for (const variable of moduleScope.variables) {
  const defs = new Set();
  for (const def of variable.defs) {
    const owner = statementAt(def.name.range[0]);
    if (owner) defs.add(owner.index);
  }
  const refs = [];
  for (const reference of variable.references) {
    const offset = reference.identifier.range[0];
    const owner = statementAt(offset);
    if (!owner) continue;
    if (defs.has(owner.index) && reference.init) continue;
    const typeUse = inType(offset) || !reference.isValueReference;
    refs.push({ statement: owner.index, value: !typeUse });
  }
  scopeVariables.set(variable.name, {
    name: variable.name,
    defs: [...defs],
    refs,
    importBinding: variable.defs.some((def) => def.type === "ImportBinding"),
  });
}

// ---- assignment of statements to owners ----
const SOURCE = -1;
const owner = new Map(); // statement index -> target index | SOURCE
const nameToStatements = new Map();
for (const s of statements)
  for (const n of s.names) {
    if (!nameToStatements.has(n)) nameToStatements.set(n, []);
    nameToStatements.get(n).push(s.index);
  }
spec.moves.forEach((move, targetIndex) => {
  move.file = path.resolve(repo, move.target);
  if (existsSync(move.file) && !move.append)
    errors.push(`target exists: ${move.target}`);
  for (const name of move.names) {
    const list = nameToStatements.get(name);
    if (!list) {
      errors.push(`no top-level declaration ${name}`);
      continue;
    }
    for (const index of list) {
      const s = statements[index];
      if (owner.has(index) && owner.get(index) !== targetIndex)
        errors.push(`${name} assigned twice`);
      owner.set(index, targetIndex);
      for (const other of s.names)
        if (!move.names.includes(other))
          errors.push(`${name}: its statement also declares ${other}; list it too`);
    }
  }
});
const ownerOf = (index) => (owner.has(index) ? owner.get(index) : SOURCE);
const moved = (index) => owner.has(index);

// ---- needs ----
const ownerKeys = [SOURCE, ...spec.moves.map((_, i) => i)];
const importNeeds = new Map(ownerKeys.map((k) => [k, new Map()])); // decl index -> Map(local -> value?)
const moduleNeeds = new Map(ownerKeys.map((k) => [k, new Map()])); // owner -> Map(name -> value?)
const neededOutside = new Set(); // names needed outside their owner
for (const variable of scopeVariables.values()) {
  for (const ref of variable.refs) {
    const user = ownerOf(ref.statement);
    if (variable.importBinding) {
      const declIndex = variable.defs[0];
      const needs = importNeeds.get(user);
      if (!needs.has(declIndex)) needs.set(declIndex, new Map());
      const byLocal = needs.get(declIndex);
      byLocal.set(variable.name, (byLocal.get(variable.name) ?? false) || ref.value);
      continue;
    }
    const definers = new Set(variable.defs.map(ownerOf));
    for (const definer of definers) {
      if (definer === user) continue;
      if (statements[ref.statement].kind === "export-list")
        errors.push(`source export list references moved ${variable.name}`);
      if (user !== SOURCE && definer === SOURCE)
        errors.push(
          `${spec.moves[user].target} needs ${variable.name} which stays in the source (cycle)`,
        );
      const needs = moduleNeeds.get(user);
      const key = `${definer}\u0000${variable.name}`;
      needs.set(key, (needs.get(key) ?? false) || ref.value);
      neededOutside.add(variable.name);
    }
  }
}

// ---- helpers for import text ----
// keepLocals: Map(local -> used as value?) or Set(local). With typeByUse, a named value
// specifier that the new module uses only as a type becomes `type X`.
function importParts(decl, keepLocals, fromFile, toFile, typeByUse = false) {
  const node = decl.node;
  const specifiers = node.specifiers.filter((s) => keepLocals.has(s.local.name));
  if (specifiers.length === 0) return null;
  const parts = { spec: node.source.value, declarationType: node.importKind === "type", head: [], named: [] };
  for (const s of specifiers) {
    if (s.type === "ImportDefaultSpecifier") parts.head.push(s.local.name);
    else if (s.type === "ImportNamespaceSpecifier") parts.head.push(`* as ${s.local.name}`);
    else {
      let text = code.slice(s.range[0], s.range[1]);
      const value = keepLocals instanceof Map ? keepLocals.get(s.local.name) : true;
      if (typeByUse && !parts.declarationType && !text.startsWith("type ") && value === false) text = `type ${text}`;
      parts.named.push(text);
    }
  }
  const raw = node.source.value;
  if (fromFile !== toFile && raw.startsWith(".")) {
    const resolved = resolveSpecifier(fromFile, raw);
    let moduleSpecifier = resolved
      ? specifierFor(toFile, resolved, raw)
      : path.relative(path.dirname(toFile), path.resolve(path.dirname(fromFile), raw));
    if (!moduleSpecifier.startsWith(".")) moduleSpecifier = `./${moduleSpecifier}`;
    parts.spec = moduleSpecifier;
  }
  if (node.attributes?.length) errors.push(`import attributes on ${raw}`);
  return parts;
}
function renderImport(parts) {
  let declarationType = parts.declarationType;
  if (!declarationType && parts.head.length === 0 && parts.named.every((t) => t.startsWith("type ")))
    declarationType = true;
  const pieces = [...parts.head];
  if (parts.named.length > 0)
    pieces.push(`{ ${parts.named.map((t) => (declarationType && t.startsWith("type ") ? t.slice(5) : t)).join(", ")} }`);
  return `import ${declarationType ? "type " : ""}${pieces.join(", ")} from "${parts.spec}";`;
}
function importText(decl, keepLocals, fromFile, toFile) {
  const parts = importParts(decl, keepLocals, fromFile, toFile);
  return parts ? renderImport(parts) : null;
}
/** Merge imports of the same module (one declaration per module and kind). */
function mergeImports(list) {
  const out = [];
  for (const parts of list) {
    const same = out.find((p) => p.spec === parts.spec && p.declarationType === parts.declarationType && (p.head.length === 0 || parts.head.length === 0));
    if (same) {
      same.head.push(...parts.head);
      for (const n of parts.named) if (!same.named.includes(n)) same.named.push(n);
    } else out.push({ ...parts, head: [...parts.head], named: [...parts.named] });
  }
  return out.map(renderImport);
}
function namedImport(names, fromFile, toFile) {
  // names: Map(name -> value?)
  const list = [...names.entries()];
  const allTypes = list.every(([, value]) => !value);
  const inner = list.map(([name, value]) => (allTypes || value ? name : `type ${name}`)).join(", ");
  return `import ${allTypes ? "type " : ""}{ ${inner} } from "${specifierFor(fromFile, toFile)}";`;
}
const exportPrefix = (s) => (s.exported ? "" : "export ");

// ---- build new modules ----
const outputs = new Map();
const fileOf = (key) => (key === SOURCE ? sourceFile : spec.moves[key].file);
const nameOrder = (name) => (nameToStatements.get(name) ?? [0])[0];
spec.moves.forEach((move, targetIndex) => {
  const lines = [];
  if (move.directive) lines.push(`"${move.directive}";`, "");
  const imports = [];
  const needs = importNeeds.get(targetIndex);
  const fromSource = [];
  for (const declIndex of [...needs.keys()].sort((a, b) => a - b)) {
    const parts = importParts(statements[declIndex], needs.get(declIndex), sourceFile, move.file, true);
    if (parts) fromSource.push(parts);
  }
  imports.push(...mergeImports(fromSource));
  const byDefiner = new Map();
  for (const [key, value] of moduleNeeds.get(targetIndex)) {
    const [definer, name] = key.split("\u0000");
    const d = Number(definer);
    if (!byDefiner.has(d)) byDefiner.set(d, new Map());
    byDefiner.get(d).set(name, value);
  }
  for (const [definer, names] of [...byDefiner.entries()].sort((a, b) => a[0] - b[0])) {
    const sorted = new Map([...names.entries()].sort((a, b) => nameOrder(a[0]) - nameOrder(b[0])));
    imports.push(namedImport(sorted, move.file, fileOf(definer)));
  }
  lines.push(...imports);
  if (imports.length) lines.push("");
  const chunks = [];
  for (const s of statements) {
    if (ownerOf(s.index) !== targetIndex) continue;
    let text = code.slice(s.chunkStart, s.chunkEnd);
    const needExport = s.names.some((n) => neededOutside.has(n) || (move.exportAll ?? false));
    if (needExport && !s.exported) {
      const at = s.start - s.chunkStart;
      text = text.slice(0, at) + exportPrefix(s) + text.slice(at);
    }
    chunks.push(text);
  }
  lines.push(chunks.join("\n\n"));
  outputs.set(move.file, `${lines.join("\n")}\n`);
});

// ---- rewrite the source ----
{
  const edits = []; // [start, end, replacement]
  const lineStart = (offset) => code.lastIndexOf("\n", offset - 1) + 1;
  const lineEnd = (offset) => {
    const n = code.indexOf("\n", offset);
    return n === -1 ? code.length : n + 1;
  };
  for (const s of statements) {
    if (!moved(s.index)) continue;
    edits.push([lineStart(s.chunkStart), lineEnd(s.chunkEnd), ""]);
  }
  // prune imports only moved code used
  const sourceImportNeeds = importNeeds.get(SOURCE);
  let lastImportEnd = 0;
  for (const s of statements) {
    if (s.kind !== "import" && s.kind !== "reexport" && s.kind !== "directive") break;
    if (s.kind !== "reexport") lastImportEnd = s.chunkEnd;
    if (s.kind !== "import" || s.node.specifiers.length === 0) continue;
    const keep = new Set();
    let changed = false;
    for (const specifier of s.node.specifiers) {
      const variable = scopeVariables.get(specifier.local.name);
      const usedBySource = sourceImportNeeds.get(s.index)?.has(specifier.local.name) ?? false;
      const usedAnywhere = (variable?.refs.length ?? 0) > 0;
      if (usedBySource || !usedAnywhere) keep.add(specifier.local.name);
      else changed = true;
    }
    if (!changed) continue;
    const text = importText(s, keep, sourceFile, sourceFile);
    edits.push([lineStart(s.chunkStart), lineEnd(s.chunkEnd), text ? `${text}\n` : ""]);
  }
  // import what the source still needs from the new modules
  const byDefiner = new Map();
  for (const [key, value] of moduleNeeds.get(SOURCE)) {
    const [definer, name] = key.split("\u0000");
    const d = Number(definer);
    if (!byDefiner.has(d)) byDefiner.set(d, new Map());
    byDefiner.get(d).set(name, value);
  }
  const added = [...byDefiner.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([definer, names]) =>
      namedImport(
        new Map([...names.entries()].sort((a, b) => nameOrder(a[0]) - nameOrder(b[0]))),
        sourceFile,
        fileOf(definer),
      ),
    );
  if (added.length) edits.push([lineEnd(lastImportEnd), lineEnd(lastImportEnd), `${added.join("\n")}\n`]);
  edits.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  let next = code;
  for (const [start, end, replacement] of edits) next = next.slice(0, start) + replacement + next.slice(end);
  outputs.set(sourceFile, next);
}

// ---- external importers ----
const movedNameTarget = new Map();
for (const s of statements) if (moved(s.index)) for (const n of s.names) movedNameTarget.set(n, ownerOf(s.index));
const base = path.basename(sourceFile).replace(/\.(tsx?|mts)$/u, "");
const candidates = execFileSync(
  "rg",
  ["-l", "--fixed-strings", base, "apps", "packages", "scripts", "spikes", "--glob", "!**/node_modules/**", "--glob", "!**/.next/**", "--glob", "*.{ts,tsx,mts,cts,js,mjs,cjs,jsx}"],
  { cwd: repo, encoding: "utf8" },
)
  .split("\n")
  .filter(Boolean)
  .map((p) => path.join(repo, p))
  .filter((p) => p !== sourceFile);
const touched = [];
for (const file of candidates) {
  const text = readFileSync(file, "utf8");
  const result = parseSync(file, text);
  const edits = [];
  const handled = [];
  for (const node of result.program.body) {
    const isImport = node.type === "ImportDeclaration";
    const isReexport = (node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") && node.source;
    if (!isImport && !isReexport) continue;
    const resolved = resolveSpecifier(file, node.source.value);
    if (resolved !== sourceFile) continue;
    handled.push(node.source.start);
    if (node.type === "ExportAllDeclaration") {
      errors.push(`${path.relative(repo, file)}: export * from the source`);
      continue;
    }
    const keep = [];
    const moveOut = new Map();
    let defaultOrNamespace = null;
    for (const s of node.specifiers) {
      if (s.type === "ImportNamespaceSpecifier") {
        errors.push(`${path.relative(repo, file)}: namespace import of the source`);
        defaultOrNamespace = `* as ${s.local.name}`;
        continue;
      }
      if (s.type === "ImportDefaultSpecifier") {
        defaultOrNamespace = s.local.name;
        continue;
      }
      const name = isImport ? (s.imported.name ?? s.imported.value) : (s.local.name ?? s.local.value);
      const t = movedNameTarget.get(name);
      const specText = text.slice(s.start, s.end);
      if (t === undefined) keep.push(specText);
      else {
        if (!moveOut.has(t)) moveOut.set(t, []);
        moveOut.get(t).push(specText);
      }
    }
    if (moveOut.size === 0) continue;
    const keyword = isImport ? "import" : "export";
    const kind = (isImport ? node.importKind : node.exportKind) === "type" ? " type" : "";
    const pieces = [];
    const head = [defaultOrNamespace, keep.length ? `{ ${keep.join(", ")} }` : null].filter(Boolean);
    if (head.length) pieces.push(`${keyword}${kind} ${head.join(", ")} from ${text.slice(node.source.start, node.source.end)};`);
    for (const [t, specs] of [...moveOut.entries()].sort((a, b) => a[0] - b[0])) {
      const target = spec.moves[t].file;
      const allTypes = kind === "" && specs.every((t) => t.startsWith("type "));
      const inner = allTypes ? specs.map((t) => t.slice(5)) : specs;
      pieces.push(`${keyword}${allTypes ? " type" : kind} { ${inner.join(", ")} } from "${specifierFor(file, target, node.source.value)}";`);
    }
    edits.push([node.start, node.end, pieces.join("\n")]);
  }
  // other string references to the source module (mocks, dynamic imports, source readers)
  const literal = new RegExp(`["'\`]([^"'\`\\n]*${base.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?:\\.tsx?)?)["'\`]`, "gu");
  for (const match of text.matchAll(literal)) {
    const at = match.index;
    if (handled.some((start) => start === at)) continue;
    const resolved = resolveSpecifier(file, match[1]) ?? (existsSync(path.resolve(path.dirname(file), match[1])) ? path.resolve(path.dirname(file), match[1]) : null);
    if (resolved === sourceFile || match[1].endsWith(path.relative(repo, sourceFile)))
      notes.push(`${path.relative(repo, file)}:${text.slice(0, at).split("\n").length}: string reference ${match[0]}`);
  }
  if (edits.length === 0) continue;
  edits.sort((a, b) => b[0] - a[0]);
  let next = text;
  for (const [start, end, replacement] of edits) next = next.slice(0, start) + replacement + next.slice(end);
  outputs.set(file, next);
  touched.push(path.relative(repo, file));
}

// ---- report / write ----
for (const n of notes) console.log(`NOTE ${n}`);
if (errors.length) {
  for (const e of [...new Set(errors)]) console.log(`ERROR ${e}`);
  process.exit(1);
}
for (const [file, text] of outputs) {
  console.log(`${dry ? "would write" : "write"} ${path.relative(repo, file)} (${text.split("\n").length - 1} lines)`);
  if (!dry) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  else {
    const preview = path.join(repo, "tmp/phase4a/preview", path.relative(repo, file));
    mkdirSync(path.dirname(preview), { recursive: true });
    writeFileSync(preview, text);
  }
}
console.log(`importers rewritten: ${touched.join(", ") || "none"}`);
