// Every vi.mock / vi.doMock / vi.importActual / vi.importMock / vi.unmock /
// importOriginal-typed path literal and every static/dynamic import in the given
// test files resolves to an existing file (relative or @/ alias). Package
// specifiers are reported separately and must resolve through node resolution
// from the test file. A mock that names a missing file is a false-green mock.
// usage: node tmp/phase2b/mock-literals.mjs <test files...>
import { readFileSync, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const REPO = path.resolve(new URL("../..", import.meta.url).pathname);
const require = createRequire(path.join(REPO, "package.json"));
const { parseSync } = require("oxc-parser");
const exts = ["", ".ts", ".tsx", ".mts", ".js", ".mjs", "/index.ts", "/index.tsx"];
const resolveLocal = (from, spec) => {
  const abs = spec.startsWith("@/") ? path.join(REPO, "apps/web/src", spec.slice(2)) : path.resolve(path.dirname(path.join(REPO, from)), spec);
  for (const e of exts) if (existsSync(abs + e) && statSync(abs + e).isFile()) return path.relative(REPO, abs + e);
  return null;
};
const MOCKS = new Set(["mock", "doMock", "importActual", "importMock", "unmock", "doUnmock"]);
let failures = 0;
let mocks = 0;
for (const file of process.argv.slice(2)) {
  const src = readFileSync(path.join(REPO, file), "utf8");
  const r = parseSync(path.basename(file), src, { lang: file.endsWith("x") ? "tsx" : "ts", sourceType: "module" });
  const literals = [];
  const visit = (n) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach(visit); return; }
    if (n.type === "CallExpression" && n.callee?.type === "MemberExpression" && n.callee.object?.name === "vi" && MOCKS.has(n.callee.property?.name)) {
      const a = n.arguments[0];
      if (a?.type === "Literal" && typeof a.value === "string") literals.push(["vi." + n.callee.property.name, a.value]);
      else if (a) literals.push(["vi." + n.callee.property.name, `<non-literal ${a.type}>`]);
    }
    if ((n.type === "ImportDeclaration" || n.type === "ExportNamedDeclaration" || n.type === "ExportAllDeclaration") && n.source) literals.push(["import", n.source.value]);
    if (n.type === "ImportExpression" && n.source?.type === "Literal") literals.push(["import()", n.source.value]);
    if (n.type === "TSImportType" && n.argument?.literal?.value) literals.push(["typeof import", n.argument.literal.value]);
    for (const k of Object.keys(n)) if (k !== "parent") visit(n[k]);
  };
  visit(r.program);
  for (const [kind, spec] of literals) {
    if (kind.startsWith("vi.")) mocks += 1;
    if (spec.startsWith("<")) { console.log(`WARN ${file}: ${kind}(${spec})`); continue; }
    if (spec.startsWith(".") || spec.startsWith("@/")) {
      const hit = resolveLocal(file, spec);
      if (!hit) { failures += 1; console.log(`FAIL ${file}: ${kind}("${spec}") resolves to no file`); }
    } else {
      try { createRequire(path.join(REPO, file)).resolve(spec); }
      catch {
        try { import.meta.resolve(spec, `file://${path.join(REPO, file)}`); }
        catch { if (!spec.startsWith("node:") && !/^(next|react|vitest)/.test(spec)) console.log(`note ${file}: ${kind}("${spec}") not resolvable by node from the test (package export condition?)`); }
      }
    }
  }
}
console.log(`${process.argv.length - 2} test files, ${mocks} mock calls, ${failures} unresolved local literal(s)`);
process.exit(failures ? 1 : 0);
