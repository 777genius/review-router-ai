// Multiset of exported names over every "use server" module of apps/web,
// at a revision (git) and in the working tree.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parse } from "./lib.mjs";
const rev = process.argv[2];
const files = (rev ? execFileSync("git", ["ls-tree", "-r", "--name-only", rev, "apps/web"], { encoding: "utf8" }) : execFileSync("git", ["ls-files", "-co", "--exclude-standard", "apps/web"], { encoding: "utf8" }))
  .split("\n").filter((f) => /\.(ts|tsx)$/u.test(f));
const read = (f) => (rev ? execFileSync("git", ["show", `${rev}:${f}`], { encoding: "utf8" }) : readFileSync(f, "utf8"));
const names = [];
for (const file of files) {
  let source;
  try { source = read(file); } catch { continue; }
  if (!/^\s*["']use server["']/u.test(source)) continue;
  for (const node of parse(file, source).body) {
    if (node.type !== "ExportNamedDeclaration") continue;
    if (node.declaration?.id) names.push(node.declaration.id.name);
    for (const d of node.declaration?.declarations ?? []) names.push(d.id.name);
    for (const s of node.specifiers ?? []) names.push(s.exported.name);
  }
}
console.log(JSON.stringify(names.sort()));
