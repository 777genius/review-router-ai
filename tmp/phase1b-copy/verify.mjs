// Verifies the dashboard-copy split (phase 1b) against a base commit.
//   node tmp/phase1b-copy/verify.mjs [baseRef]
// A. Moved lines are identical: every top-level statement of the hub (and of
//    its test) except imports and re-exports appears byte-identically, with
//    its leading comments, in exactly one new file, and the new files contain
//    nothing else besides import declarations.
// B. The moved repository-access module is a pure rename (same blob).
// C. Consumers changed only their import declarations: the sequence of
//    non-import statement chunks is identical, and the line delta equals the
//    delta of lines spanned by import declarations.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseSync } from "oxc-parser";

const base = process.argv[2] ?? "e255af8e7";
const web = "apps/web";
const show = (path) =>
  execFileSync("git", ["show", `${base}:${path}`], { encoding: "utf8" });
const read = (path) => readFileSync(path, "utf8");
let failures = 0;
const fail = (message) => {
  failures += 1;
  console.log(`FAIL ${message}`);
};

function statements(path, source) {
  const result = parseSync(path, source, { sourceType: "module" });
  if (result.errors.length > 0) throw new Error(`${path}: parse errors`);
  let previousEnd = 0;
  return result.program.body.map((node) => {
    const chunk = source.slice(previousEnd, node.end).trim();
    previousEnd = node.end;
    const isImport =
      node.type === "ImportDeclaration" ||
      ((node.type === "ExportNamedDeclaration" ||
        node.type === "ExportAllDeclaration") &&
        node.source != null);
    const declaration =
      node.type === "ExportNamedDeclaration" ? node.declaration : node;
    const name =
      declaration?.id?.name ??
      declaration?.declarations?.map((item) => item.id.name).join(",") ??
      (isImport ? `import:${node.source.value}` : node.type);
    const lines = source.slice(0, node.end).split("\n").length -
      source.slice(0, node.start).split("\n").length + 1;
    return { name, chunk, isImport, lines, type: node.type };
  });
}

function checkSplit(label, originalPath, newPaths) {
  const original = statements(originalPath, show(originalPath)).filter(
    (item) => !item.isImport,
  );
  // Keyed by the exact statement text (with leading comments): a moved
  // statement must match one original statement byte for byte, once.
  const remaining = new Map(original.map((item) => [item.chunk, item]));
  if (remaining.size !== original.length) fail(`${label}: duplicate statements in the original`);
  console.log(`\n== ${label}: ${original.length} top-level statements in ${originalPath}@${base}`);
  for (const path of newPaths) {
    const moved = statements(path, read(path));
    const names = [];
    for (const item of moved) {
      if (item.isImport) continue;
      if (!remaining.has(item.chunk))
        fail(`${path}: ${item.name} is not byte-identical to an original statement (or appears twice)`);
      else {
        remaining.delete(item.chunk);
        names.push(item.name);
      }
    }
    console.log(`  ${path}: ${names.join(", ")}`);
  }
  if (remaining.size > 0)
    fail(`${label}: not moved: ${[...remaining.values()].map((item) => item.name).join(", ")}`);
  else console.log(`  OK all ${original.length} declarations moved byte-identically, nothing extra`);
}

const F = `${web}/src/features`;
checkSplit("hub", `${web}/app/dashboard/dashboard-copy.ts`, [
  `${F}/dashboard-mutations/application/dashboard-error-copy.ts`,
  `${F}/dashboard-mutations/application/dashboard-notice-copy.ts`,
  `${F}/repository/application/repository-setup-copy.ts`,
  `${F}/repository/application/org-ruleset-copy.ts`,
  `${F}/source-connections/application/source-installation-copy.ts`,
  `${F}/provider-setup/application/provider-secret-check-errors.ts`,
  `${F}/dashboard-navigation/application/memory-error-codes.ts`,
  `${F}/auth/application/csv-env.ts`,
]);
checkSplit("test", `${web}/app/dashboard/dashboard-copy.test.ts`, [
  `${F}/dashboard-mutations/application/dashboard-repository-access-copy.test.ts`,
  `${F}/dashboard-mutations/application/dashboard-error-copy.test.ts`,
]);

console.log("\n== pure rename");
const before = `${F}/repository/application/dashboard-repository-access-copy.ts`;
const after = `${F}/dashboard-mutations/application/dashboard-repository-access-copy.ts`;
if (show(before) === read(after)) console.log(`  OK ${before} -> ${after} identical`);
else fail(`${after} differs from ${before}`);

console.log("\n== consumers: only import declarations changed");
const consumers = execFileSync(
  "git",
  ["diff", "--name-only", "--diff-filter=M", base, "--", `${web}/app`, `${web}/src`],
  { encoding: "utf8" },
)
  .split("\n")
  .filter((path) => /\.(ts|tsx)$/u.test(path));
for (const path of consumers) {
  const old = show(path);
  const now = read(path);
  const oldStatements = statements(path, old);
  const newStatements = statements(path, now);
  const body = (list) => list.filter((item) => !item.isImport).map((item) => item.chunk);
  const importLines = (list) =>
    list.filter((item) => item.isImport).reduce((sum, item) => sum + item.lines, 0);
  const [oldBody, newBody] = [body(oldStatements), body(newStatements)];
  const sameBody =
    oldBody.length === newBody.length && oldBody.every((chunk, i) => chunk === newBody[i]);
  const lineDelta = now.split("\n").length - old.split("\n").length;
  const importDelta = importLines(newStatements) - importLines(oldStatements);
  const status = sameBody && lineDelta === importDelta ? "OK" : "FAIL";
  if (status === "FAIL") failures += 1;
  console.log(
    `  ${status} ${path}: ${newBody.length} non-import statements identical=${sameBody}, line delta ${lineDelta >= 0 ? "+" : ""}${lineDelta} = import delta ${importDelta >= 0 ? "+" : ""}${importDelta}`,
  );
}

console.log(failures === 0 ? "\nVERIFIED" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
