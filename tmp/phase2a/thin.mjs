// Phase 2a: make a Next.js page thin. Every top-level statement of the page
// except imports and Next.js convention exports (metadata, viewport, segment
// config) moves byte-identically into the feature file; the default export
// becomes a named export of the same function, a moved statement that a kept
// export still reads gains `export`. The page keeps its convention exports
// and a default `Page` that renders the feature component.
// usage: node tmp/phase2a/thin.mjs <page> <target> [--dry]   (repo-relative paths)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const REPO = path.resolve(new URL("../..", import.meta.url).pathname);
const require = createRequire(path.join(REPO, "package.json"));
const { parseSync } = require("oxc-parser");

const [pagePath, targetPath] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const dry = process.argv.includes("--dry");
if (!pagePath || !targetPath) throw new Error("usage: thin.mjs <page> <target>");
if (existsSync(path.join(REPO, targetPath))) throw new Error(`target exists: ${targetPath}`);

const NEXT_EXPORTS = new Set([
  "metadata", "viewport", "dynamic", "dynamicParams", "revalidate", "fetchCache",
  "runtime", "preferredRegion", "maxDuration", "experimental_ppr",
  "generateMetadata", "generateViewport", "generateStaticParams",
]);

const src = readFileSync(path.join(REPO, pagePath), "utf8");
const parsed = parseSync(path.basename(pagePath), src, { lang: "tsx", sourceType: "module" });
if (parsed.errors.length) throw new Error(parsed.errors.map((e) => e.message).join("; "));
const body = parsed.program.body;

/** Statement text with its leading comments (as the verifier slices it). */
let previousEnd = 0;
const statements = body.map((node) => {
  const text = src.slice(previousEnd, node.end).trim();
  const start = node.end - text.length;
  previousEnd = node.end;
  return { node, text, start };
});

const declaredNames = (node) => {
  const decl = node.type === "ExportNamedDeclaration" || node.type === "ExportDefaultDeclaration" ? node.declaration : node;
  if (!decl) return [];
  if (decl.type === "VariableDeclaration") return decl.declarations.map((d) => d.id.name);
  return decl.id?.name ? [decl.id.name] : [];
};

/** Referenced identifiers (over-approximation minus obvious non-references). */
function references(node) {
  const out = new Set();
  const visit = (n, parent, key) => {
    if (!n || typeof n.type !== "string") return;
    switch (n.type) {
      case "Identifier":
        if ((parent?.type === "Property" || parent?.type === "TSPropertySignature" || parent?.type === "MethodDefinition" || parent?.type === "PropertyDefinition") && key === "key" && !parent.computed) break;
        if (parent?.type === "MemberExpression" && key === "property" && !parent.computed) break;
        if (parent?.type === "TSQualifiedName" && key === "right") break;
        out.add(n.name);
        break;
      case "JSXIdentifier":
        if (key === "name" && parent?.type === "JSXAttribute") break;
        if (parent?.type === "JSXMemberExpression" && key === "property") break;
        if (/^[A-Z]/.test(n.name) || parent?.type === "JSXMemberExpression") out.add(n.name);
        break;
      default:
        break;
    }
    for (const k of Object.keys(n)) {
      if (k === "start" || k === "end" || k === "loc" || k === "range" || k === "parent") continue;
      const v = n[k];
      if (Array.isArray(v)) for (const c of v) visit(c, n, k);
      else if (v && typeof v.type === "string") visit(v, n, k);
    }
  };
  visit(node, null, null);
  return out;
}

const imports = statements.filter((s) => s.node.type === "ImportDeclaration");
const rest = statements.filter((s) => s.node.type !== "ImportDeclaration");
const isKept = (s) => {
  const n = s.node;
  if (n.type !== "ExportNamedDeclaration" || !n.declaration) return false;
  const names = declaredNames(n);
  return names.length > 0 && names.every((name) => NEXT_EXPORTS.has(name));
};
const kept = rest.filter(isKept);
const moved = rest.filter((s) => !isKept(s));
const defaults = moved.filter((s) => s.node.type === "ExportDefaultDeclaration");
if (defaults.length !== 1 || defaults[0].node.declaration.type !== "FunctionDeclaration" || !defaults[0].node.declaration.id)
  throw new Error("expected one `export default function Name`");
const component = defaults[0].node.declaration.id.name;
const takesProps = defaults[0].node.declaration.params.length > 0;

const keptDeclared = new Set(kept.flatMap((s) => declaredNames(s.node)));
const movedDeclared = new Set(moved.flatMap((s) => declaredNames(s.node)));
const keptRefs = new Set(kept.flatMap((s) => [...references(s.node)]));
const movedRefs = new Set(moved.flatMap((s) => [...references(s.node)]));
for (const name of keptDeclared) if (movedRefs.has(name)) throw new Error(`moved code reads kept ${name}`);
const exportedForPage = [...movedDeclared].filter((name) => keptRefs.has(name));

// Moved text: `export default function` -> `export function`; read-by-page -> `export`.
const movedText = moved.map((s) => {
  const offset = s.node.start - s.start;
  const head = s.text.slice(0, offset);
  let tail = s.text.slice(offset);
  if (s.node.type === "ExportDefaultDeclaration") tail = tail.replace(/^export default /, "export ");
  else if (s.node.type !== "ExportNamedDeclaration" && declaredNames(s.node).some((n) => exportedForPage.includes(n))) tail = `export ${tail}`;
  return head + tail;
});

const rel = (fromFile, toFile) => {
  let r = path.posix.relative(path.posix.dirname(fromFile), toFile);
  if (!r.startsWith(".")) r = `./${r}`;
  return r;
};
const resolveRelative = (fromFile, spec) => path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));

/** Import declaration text for `file`, keeping only `used` locals (null = drop). */
function importFor(stmt, used, file, sideEffectHere) {
  const n = stmt.node;
  let spec = n.source.value;
  if (spec.startsWith(".")) spec = rel(file, resolveRelative(pagePath, spec));
  const quoted = JSON.stringify(spec);
  if (n.specifiers.length === 0) return sideEffectHere ? `import ${quoted};` : null;
  const keep = n.specifiers.filter((sp) => used.has(sp.local.name));
  if (keep.length === 0) return null;
  const typeAll = n.importKind === "type" ? "type " : "";
  const def = keep.find((sp) => sp.type === "ImportDefaultSpecifier");
  const ns = keep.find((sp) => sp.type === "ImportNamespaceSpecifier");
  const named = keep.filter((sp) => sp.type === "ImportSpecifier").map((sp) => {
    const imported = sp.imported.type === "Identifier" ? sp.imported.name : JSON.stringify(sp.imported.value);
    const t = sp.importKind === "type" ? "type " : "";
    return imported === sp.local.name ? `${t}${imported}` : `${t}${imported} as ${sp.local.name}`;
  });
  const parts = [];
  if (def) parts.push(def.local.name);
  if (ns) parts.push(`* as ${ns.local.name}`);
  if (named.length) parts.push(`{ ${named.join(", ")} }`);
  return `import ${typeAll}${parts.join(", ")} from ${quoted};`;
}

const targetImports = imports.map((s) => importFor(s, movedRefs, targetPath, true)).filter(Boolean);
const targetSource = `${targetImports.join("\n")}\n\n${movedText.join("\n\n")}\n`;

const wrapperRefs = new Set(["React"]);
const pageImports = imports.map((s) => importFor(s, new Set([...keptRefs, ...wrapperRefs]), pagePath, false)).filter(Boolean);
const featureSpec = rel(pagePath, targetPath).replace(/\.tsx?$/, "");
const fromFeature = [component, ...exportedForPage].join(", ");
if (takesProps) pageImports.push('import type { ComponentProps } from "react";');
pageImports.push(`import { ${fromFeature} } from ${JSON.stringify(featureSpec)};`);
const wrapper = takesProps
  ? `export default function Page(\n  props: ComponentProps<typeof ${component}>,\n): React.ReactElement {\n  return <${component} {...props} />;\n}`
  : `export default function Page(): React.ReactElement {\n  return <${component} />;\n}`;
const pageSource = `${pageImports.join("\n")}\n\n${[...kept.map((s) => s.text), wrapper].join("\n\n")}\n`;

const report = { page: pagePath, target: targetPath, component, takesProps, kept: [...keptDeclared], moved: [...movedDeclared], exportedForPage };
console.log(JSON.stringify(report));
if (dry) {
  console.log("----- page\n" + pageSource + "----- target (head)\n" + targetSource.split("\n").slice(0, 30).join("\n"));
  process.exit(0);
}
mkdirSync(path.dirname(path.join(REPO, targetPath)), { recursive: true });
writeFileSync(path.join(REPO, targetPath), targetSource);
writeFileSync(path.join(REPO, pagePath), pageSource);
const log = path.join(REPO, "tmp/phase2a/thin-log.jsonl");
writeFileSync(log, `${existsSync(log) ? readFileSync(log, "utf8") : ""}${JSON.stringify(report)}\n`);
