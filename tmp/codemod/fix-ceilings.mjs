// Adjust eslint webMaxLinesCeilings only for growth caused by import/export-from
// declarations (prettier wrapping of longer specifiers). Proves: lines outside
// module declarations are unchanged vs HEAD. usage: node tmp/codemod/fix-ceilings.mjs [--apply]
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { REPO, git, parseCode, loadMap, allMoves } from "./lib.mjs";

const apply = process.argv.includes("--apply");
const cfgPath = path.join(REPO, "eslint.config.mjs");
let cfg = readFileSync(cfgPath, "utf8");
const block = cfg.match(/const webMaxLinesCeilings = \{([\s\S]*?)\n\};/)[1];
const entries = [...block.matchAll(/"([^"]+)": (\d+),/g)].map((m) => [m[1], Number(m[2])]);
const moves = allMoves(loadMap());
const reverse = new Map([...moves].map(([a, b]) => [b, a]));
const countLines = (s) => { const l = s.split("\n"); if (l.length > 1 && l.at(-1) === "") l.pop(); return l.length; };
function nonImportLines(file, src) {
  const r = parseCode(file, src);
  const lineStarts = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === "\n") lineStarts.push(i + 1);
  const lineOf = (pos) => { let lo = 0, hi = lineStarts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= pos) lo = mid; else hi = mid - 1; } return lo; };
  const covered = new Set();
  for (const n of r.program.body) {
    const isModuleDecl = n.type === "ImportDeclaration" || ((n.type === "ExportNamedDeclaration" || n.type === "ExportAllDeclaration") && n.source);
    if (!isModuleDecl) continue;
    for (let l = lineOf(n.start); l <= lineOf(n.end - 1); l++) covered.add(l);
  }
  return countLines(src) - covered.size;
}
let bad = 0, edits = 0;
for (const [file, ceiling] of entries) {
  const abs = path.join(REPO, file);
  if (!existsSync(abs)) { console.log("MISSING ceiling target", file); bad++; continue; }
  const now = readFileSync(abs, "utf8");
  const n = countLines(now);
  const headCfg = git(["show", "HEAD:eslint.config.mjs"]);
  const oldKey = reverse.get(file) && !existsSync(path.join(REPO, reverse.get(file))) ? reverse.get(file) : file;
  const hm = headCfg.match(new RegExp(`"${(headCfg.includes(`"${oldKey}"`) ? oldKey : file).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}": (\\d+),`));
  const headCeiling = hm ? Number(hm[1]) : null;
  if (n <= ceiling && headCeiling === ceiling) continue;
  if (n <= ceiling && headCeiling !== null && ceiling !== headCeiling && ceiling !== n) { console.log(`CEILING ${file} ${headCeiling} -> ${ceiling} but file has ${n} lines`); bad++; continue; }
  const old = reverse.get(file) && !existsSync(path.join(REPO, reverse.get(file))) ? reverse.get(file) : file;
  let before;
  try { before = git(["show", `HEAD:${old}`]); } catch { console.log("NO HEAD VERSION", file); bad++; continue; }
  const a = nonImportLines(old, before), b = nonImportLines(file, now);
  if (a !== b) { console.log(`REAL GROWTH ${file}: non-import lines ${a} -> ${b} (ceiling ${ceiling}, now ${n})`); bad++; continue; }
  console.log(`import-wrap growth ${file}: ${ceiling} -> ${n} (non-import lines unchanged: ${a})`);
  cfg = cfg.replace(`"${file}": ${ceiling},`, `"${file}": ${n},`);
  edits++;
}
if (apply && edits) writeFileSync(cfgPath, cfg);
console.log(`ceilings adjusted=${edits} problems=${bad}`);
process.exit(bad ? 1 : 0);
