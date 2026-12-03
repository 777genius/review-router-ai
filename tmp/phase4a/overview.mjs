// Usage: node tmp/phase4a/overview.mjs <file> [--deps]
// Lists top-level statements with sizes, exports and intra-file dependencies.
import { readFileSync } from "node:fs";
import path from "node:path";
import { analyze, lineOf, repo } from "./lib.mjs";

const file = path.resolve(repo, process.argv[2]);
const showDeps = process.argv.includes("--deps");
const code = readFileSync(file, "utf8");
const { statements, variables } = analyze(code, file);
const nameToStatement = new Map();
for (const s of statements) for (const n of s.names) nameToStatement.set(n, s.index);
const deps = new Map(statements.map((s) => [s.index, new Set()]));
const users = new Map(statements.map((s) => [s.index, new Set()]));
for (const v of variables.values()) {
  if (v.importBinding) continue;
  for (const def of v.defs)
    for (const ref of v.refs)
      if (ref.statement !== def) {
        deps.get(ref.statement).add(v.name);
        users.get(def).add(statements[ref.statement].names[0] ?? `#${ref.statement}:${statements[ref.statement].kind}`);
      }
}
console.log(`${path.relative(repo, file)}: ${code.split("\n").length - 1} lines, ${statements.length} statements`);
for (const s of statements) {
  if (s.kind === "import") continue;
  const startLine = lineOf(code, s.chunkStart);
  const endLine = lineOf(code, s.chunkEnd);
  const label = s.names.join(",") || s.kind;
  console.log(
    `${String(startLine).padStart(5)}-${String(endLine).padEnd(5)} ${String(endLine - startLine + 1).padStart(5)} ${s.exported ? "E" : " "}${s.typeOnly ? "T" : " "} ${s.declarationType.replace("Declaration", "")} ${label}` +
      (showDeps ? `\n        deps: ${[...deps.get(s.index)].join(", ")}\n        used-by: ${[...users.get(s.index)].join(", ")}` : ""),
  );
}
