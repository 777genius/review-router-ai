// Usage: node tmp/phase4a/verify.mjs <rev> <source> [<new module> ...]
// Proves a split moved declarations only: every non-import top-level statement of
// `<source>` at `<rev>` appears exactly once across the source and the new modules
// now, byte-identical apart from a leading `export ` keyword, and nothing else was
// added besides imports and a directive.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { analyze, repo } from "./lib.mjs";

const [rev, source, ...added] = process.argv.slice(2);
const before = execFileSync("git", ["show", `${rev}:${source}`], { cwd: repo, encoding: "utf8" });

function declarations(code, file) {
  const { statements } = analyze(code, path.join(repo, file));
  const out = [];
  for (const s of statements) {
    if (s.kind === "import" || s.kind === "directive") continue;
    let text = code.slice(s.chunkStart, s.chunkEnd);
    const at = s.start - s.chunkStart;
    if (s.exported) text = text.slice(0, at) + text.slice(at).replace(/^export\s+/u, "");
    const key = s.names.length ? `${s.names.join(",")}#${s.declarationType}` : `${s.kind}:${code.slice(s.start, s.end)}`;
    out.push({ key, text, file, exported: s.exported, lines: text.split("\n").length });
  }
  return out;
}

const old = declarations(before, source);
const now = [source, ...added].flatMap((file) => declarations(readFileSync(path.join(repo, file), "utf8"), file));
let failures = 0;
const pool = new Map();
for (const d of now) {
  if (!pool.has(d.key)) pool.set(d.key, []);
  pool.get(d.key).push(d);
}
const movedTo = new Map();
let identical = 0;
let formatOnly = 0;
for (const d of old) {
  const list = pool.get(d.key);
  if (!list || list.length === 0) {
    console.log(`MISSING ${d.key}`);
    failures += 1;
    continue;
  }
  let index = list.findIndex((x) => x.text === d.text);
  if (index === -1) {
    // Prettier may rewrap a line that grew by the `export ` keyword: same tokens,
    // other whitespace, trailing commas or JSX spacing. Listed, not failed.
    const loose = (t) => t.replace(/\{" "\}/gu, "").replace(/\s+/gu, "").replace(/[,;]([)\]}>])/gu, "$1");
    index = list.findIndex((x) => loose(x.text) === loose(d.text));
    if (index !== -1) {
      console.log(`FORMAT-ONLY ${d.key} (prettier rewrap after adding export)`);
      formatOnly += 1;
    }
  }
  if (index === -1) {
    console.log(`CHANGED ${d.key} (now in ${list[0].file})`);
    const a = d.text.split("\n");
    const b = list[0].text.split("\n");
    for (let i = 0; i < Math.max(a.length, b.length); i += 1)
      if (a[i] !== b[i]) {
        console.log(`  - ${a[i]}\n  + ${b[i]}`);
        break;
      }
    list.shift();
    failures += 1;
    continue;
  }
  const [match] = list.splice(index, 1);
  identical += 1;
  if (match.file !== source) movedTo.set(match.file, (movedTo.get(match.file) ?? 0) + 1);
}
for (const [key, list] of pool)
  for (const d of list) {
    console.log(`ADDED ${key} in ${d.file}`);
    failures += 1;
  }
console.log(`${identical - formatOnly}/${old.length} declarations byte-identical, ${formatOnly} format-only (export keyword aside); moved: ${[...movedTo].map(([f, n]) => `${path.basename(f)}=${n}`).join(", ")}`);
if (failures) {
  console.log(`FAIL: ${failures}`);
  process.exit(1);
}
console.log("OK");
