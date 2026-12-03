// Moves a hub test to its owner and re-roots every relative path literal
// (imports, vi.mock, vi.importActual, typeof import(), new URL(.., import.meta.url)):
//   node tmp/phase1b-actions/move-test.mjs <stage> <old> <new> [<old> <new> ...]
// All pairs move first, so literals between moved files follow the move.
// A literal naming the hub is pointed at the hub from the new location; the
// consumer rewrite then splits it by owner.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { HUB, parse } from "./lib.mjs";

const [stage, ...pairs] = process.argv.slice(2);
const moves = new Map();
for (let i = 0; i < pairs.length; i += 2) moves.set(pairs[i], pairs[i + 1]);
for (const [from, to] of moves) execFileSync("git", ["mv", from, to]);

const hubNoExt = HUB.replace(/\.ts$/u, "");
const candidates = (base) => [base, `${base}.ts`, `${base}.tsx`, `${base}.mts`, `${base}/index.ts`];
const exists = (file) => existsSync(file) && statSync(file).isFile();
// Old repository paths (after moves) resolve through the move map.
const movedTo = (file) => moves.get(file) ?? file;
const relative = (fromFile, target) => {
  let rel = path.posix.relative(path.posix.dirname(fromFile), target);
  if (!rel.startsWith(".")) rel = `./${rel}`;
  return rel;
};

function literals(node, out) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) literals(item, out);
    return out;
  }
  if (node.type === "Literal" && typeof node.value === "string" && /^\.\.?\//u.test(node.value)) out.push(node);
  for (const [key, value] of Object.entries(node)) if (key !== "parent" && value && typeof value === "object") literals(value, out);
  return out;
}

for (const [from, to] of moves) {
  const source = readFileSync(to, "utf8");
  const edits = [];
  for (const node of literals(parse(to, source), [])) {
    const joined = path.posix.normalize(path.posix.join(path.posix.dirname(from), node.value));
    let next;
    if (joined === hubNoExt || joined === HUB) next = relative(to, joined);
    else {
      const hit = candidates(joined).find((file) => exists(file) || moves.has(file));
      if (hit === undefined) {
        console.log(`  unresolved ${to}: ${node.value}`);
        continue;
      }
      const target = movedTo(hit);
      // Keep the literal's own form: with or without extension.
      const keepExt = path.posix.extname(node.value) !== "";
      next = relative(to, keepExt ? target : target.replace(/\.(ts|tsx|mts)$/u, ""));
    }
    if (next !== node.value) edits.push([node.start + 1, node.end - 1, next]);
  }
  let text = source;
  for (const [start, end, value] of edits.sort((a, b) => b[0] - a[0])) text = text.slice(0, start) + value + text.slice(end);
  writeFileSync(to, text);
  console.log(`${from} -> ${to}: ${edits.length} path literal(s) re-rooted`);
}
execFileSync("node", ["tmp/phase1b-actions/rewrite-consumers.mjs", stage, ...moves.values()], { stdio: "inherit" });
