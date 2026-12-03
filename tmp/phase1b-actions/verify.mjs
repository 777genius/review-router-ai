// Verifies the actions.ts split (phase 1b) against BASE.
//   node tmp/phase1b-actions/verify.mjs
// A. Every top-level statement of the hub at BASE (except imports and the
//    directive) appears exactly once in the hub remainder, a new module or an
//    appended module: byte-identical with its leading comments, or - only for
//    a shared helper in a module without "use server" - as the same statement
//    with `export` added (compared after prettier, which may rewrap it).
//    New modules contain nothing else besides import declarations and the
//    directive; appended modules differ from BASE only by inserted statements.
// B. "use server": an action module exports exactly the hub's actions it
//    received; the union of exported names over the remainder and the new
//    action modules equals the 37 hub exports; no helper is exported from a
//    "use server" module; shared-helper modules have no directive.
// C. Consumers outside the split changed only import declarations (tests:
//    import declarations and vi.mock calls), checked against BASE.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { BASE, HUB, showBase, statements } from "./lib.mjs";
import { plan } from "./plan.mjs";

const require = createRequire(`${process.cwd()}/package.json`);
const prettier = require("prettier");
const WEB = "apps/web";
const read = (path) => readFileSync(path, "utf8");
let failures = 0;
const fail = (message) => {
  failures += 1;
  console.log(`FAIL ${message}`);
};
const format = (text) => prettier.format(text, { parser: "typescript" });

const base = statements(HUB, showBase(HUB));
const original = base.filter((s) => !s.isImport && !s.isDirective);
const originalExports = new Set(original.filter((s) => s.exported).map((s) => s.name));
console.log(`== A. ${original.length} top-level declarations in ${HUB}@${BASE} (${originalExports.size} exported)`);

const newModules = [...new Set(plan.filter((e) => e.path).map((e) => `${WEB}/${e.path}`))].filter(existsSync);
const appended = [...new Set(plan.filter((e) => e.append).map((e) => `${WEB}/${e.append}`))];
const hubExists = existsSync(HUB);
const holders = [...(hubExists ? [HUB] : []), ...newModules];

const found = new Map(original.map((s) => [s.name, []]));
const byName = new Map(original.map((s) => [s.name, s]));
const directiveFiles = new Set();
const exportedFrom = new Map();

async function matchStatement(path, s) {
  const o = byName.get(s.name);
  if (o === undefined) return "unknown";
  if (s.chunk === o.chunk) return s.exported === o.exported ? "identical" : "mismatch";
  if (!o.exported && s.exported) {
    const gap = o.chunk.slice(o.lead.length, o.chunk.length - o.body.length);
    const expected = o.lead === "" ? `export ${o.body}` : `${o.lead}${gap}export ${o.body}`;
    if ((await format(expected)) === (await format(s.chunk))) return "exported";
  }
  return "mismatch";
}

for (const path of holders) {
  const list = statements(path, read(path));
  const names = [];
  for (const s of list) {
    if (s.isImport) continue;
    if (s.isDirective) {
      if (s.body === '"use server";') directiveFiles.add(path);
      else fail(`${path}: unexpected directive ${s.body}`);
      continue;
    }
    const result = await matchStatement(path, s);
    if (result === "unknown" || result === "mismatch") {
      fail(`${path}: ${s.name} is not a verbatim hub statement (${result})`);
      continue;
    }
    found.get(s.name).push(path);
    if (s.exported) exportedFrom.set(s.name, path);
    names.push(result === "exported" ? `${s.name}(+export)` : s.name);
  }
  console.log(`  ${path}${directiveFiles.has(path) ? ' ["use server"]' : ""}: ${names.join(", ")}`);
}

for (const path of appended) {
  const before = statements(path, showBase(path, BASE));
  const after = statements(path, read(path));
  const kept = after.filter((s) => !byName.has(s.name) || before.some((b) => b.name === s.name));
  const inserted = after.filter((s) => byName.has(s.name) && !before.some((b) => b.name === s.name));
  const same =
    kept.length === before.length && kept.every((s, i) => s.chunk === before[i].chunk);
  if (!same) fail(`${path}: changed beyond inserted hub statements`);
  const names = [];
  for (const s of inserted) {
    const result = await matchStatement(path, s);
    if (result === "exported" || result === "identical") {
      found.get(s.name).push(path);
      if (s.exported) exportedFrom.set(s.name, path);
      names.push(`${s.name}(+export)`);
    } else fail(`${path}: inserted ${s.name} differs from the hub (${result})`);
  }
  console.log(`  ${path} [appended, rest unchanged=${same}]: ${names.join(", ")}`);
}

for (const [name, paths] of found) {
  if (paths.length !== 1) fail(`${name} found ${paths.length} times (${paths.join(", ")})`);
}
console.log(
  failures === 0
    ? `  OK all ${original.length} declarations present exactly once, verbatim`
    : `  ${failures} failure(s) so far`,
);

console.log('\n== B. "use server" exports');
const actionExports = new Set();
for (const [name, path] of exportedFrom) {
  const isAction = originalExports.has(name);
  if (directiveFiles.has(path) && !isAction) fail(`${path} exports helper ${name} under "use server"`);
  if (!directiveFiles.has(path) && isAction) fail(`${path} exports action ${name} without "use server"`);
  if (isAction) actionExports.add(name);
}
for (const path of newModules) {
  const entry = plan.find((e) => `${WEB}/${e.path}` === path);
  if ((entry.directive === true) !== directiveFiles.has(path))
    fail(`${path}: directive ${directiveFiles.has(path)} but planned ${entry.directive}`);
}
const missing = [...originalExports].filter((n) => !actionExports.has(n));
const extra = [...actionExports].filter((n) => !originalExports.has(n));
if (missing.length || extra.length) fail(`action exports differ: missing ${missing} extra ${extra}`);
else console.log(`  OK ${actionExports.size} action exports == hub exports; helpers exported only from modules without "use server"`);

console.log("\n== C. consumers: only import declarations (tests: and vi.mock) changed");
const changed = execFileSync("git", ["diff", "--name-only", "--diff-filter=M", BASE, "--", `${WEB}/app`, `${WEB}/src`], {
  encoding: "utf8",
})
  .split("\n")
  .filter((path) => /\.(ts|tsx)$/u.test(path))
  .filter((path) => path !== HUB && !appended.includes(path));
const isMock = (s) =>
  s.node.type === "ExpressionStatement" &&
  s.node.expression.type === "CallExpression" &&
  s.node.expression.callee.type === "MemberExpression" &&
  s.node.expression.callee.object.name === "vi" &&
  s.node.expression.callee.property.name === "mock";
// Tests that read hub sources by marker are rewritten on purpose (reported separately).
const readers = new Set([
  `${WEB}/app/dashboard/actions-codex-rotating-contract.test.ts`,
]);
for (const path of changed) {
  if (readers.has(path)) {
    console.log(`  SKIP ${path}: source-reading test, rewritten on purpose`);
    continue;
  }
  const test = /\.test\.|\.test-/u.test(path);
  const old = statements(path, showBase(path, BASE));
  const now = statements(path, read(path));
  const body = (list) => list.filter((s) => !s.isImport && !(test && isMock(s))).map((s) => s.chunk);
  const [a, b] = [body(old), body(now)];
  const same = a.length === b.length && a.every((chunk, i) => chunk === b[i]);
  if (!same) fail(`${path}: changed beyond imports${test ? " and vi.mock" : ""}`);
  const lines = (text) => text.split("\n").length;
  const changedLines = (list) =>
    list.filter((s) => s.isImport || (test && isMock(s))).reduce((sum, s) => sum + s.lines, 0);
  const lineDelta = lines(read(path)) - lines(showBase(path, BASE));
  const importDelta = changedLines(now) - changedLines(old);
  if (lineDelta !== importDelta) fail(`${path}: line delta ${lineDelta} != import${test ? "/mock" : ""} delta ${importDelta}`);
  console.log(
    `  ${same && lineDelta === importDelta ? "OK" : "FAIL"} ${path}: ${b.length} other statements identical, line delta ${lineDelta} = import${test ? "/mock" : ""} delta ${importDelta}`,
  );
}

console.log("\n== D. moved hub tests: every non-import statement (vi.mock included) identical up to re-rooted relative paths");
const CODEX = `${WEB}/src/features/codex-oauth-rotating/adapters/actions`;
const movedTests = new Map([
  [`${WEB}/app/dashboard/actions-memory-pause.test.ts`, `${WEB}/src/features/memory/adapters/actions/memory-item-actions.test.ts`],
  [`${WEB}/app/dashboard/actions-hosted-workflow-recovery.test.ts`, `${CODEX}/hosted-workflow-recovery.test.ts`],
  [`${WEB}/app/dashboard/actions-hosted-workflow-recovery.test-support.ts`, `${CODEX}/hosted-workflow-recovery.test-support.ts`],
  [`${WEB}/app/dashboard/actions-hosted-workflow-recovery.test-support.test.ts`, `${CODEX}/hosted-workflow-recovery.test-support.test.ts`],
  [`${WEB}/app/dashboard/actions-workflow-provisioning-recovery.test.ts`, `${CODEX}/workflow-provisioning-recovery.test.ts`],
]);
const noExt = (file) => file.replace(/\.(ts|tsx|mts)$/u, "");
const movedNoExt = new Map([...movedTests].map(([a, b]) => [noExt(a), noExt(b)]));
const posix = (await import("node:path")).posix;
function normalized(file, text) {
  return text.replace(/(["'])(\.\.?\/[^"'\n]*)\1/gu, (_, quote, literal) => {
    const resolved = noExt(posix.normalize(posix.join(posix.dirname(file), literal)));
    return `${quote}@/${movedNoExt.get(resolved) ?? resolved}${quote}`;
  });
}
for (const [from, to] of movedTests) {
  if (!existsSync(to)) continue;
  if (existsSync(from)) fail(`${from} still exists next to ${to}`);
  const old = statements(from, showBase(from, BASE)).filter((s) => !s.isImport);
  const now = statements(to, read(to)).filter((s) => !s.isImport);
  const a = old.map((s) => normalized(from, s.chunk));
  const b = now.map((s) => normalized(to, s.chunk));
  // A shorter re-rooted path may let prettier rewrap a statement: such a
  // statement must be identical once both sides are formatted the same way.
  let rewrapped = 0;
  let index = a.length === b.length ? -1 : Math.min(a.length, b.length);
  for (let i = 0; index < 0 && i < a.length; i += 1) {
    if (a[i] === b[i]) continue;
    if ((await format(a[i])) === (await format(b[i]))) rewrapped += 1;
    else index = i;
  }
  const same = index < 0;
  if (!same) fail(`${to}: statement ${index} differs from ${from}: ${b[index]?.slice(0, 160)}`);
  console.log(
    `  ${same ? "OK" : "FAIL"} ${from} -> ${to}: ${b.length} non-import statements (${rewrapped} only rewrapped by prettier)`,
  );
}

console.log(failures === 0 ? "\nVERIFIED" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
