// Classifies every apps/web/app/**/route.ts: thin (imports, literal segment
// config, `export const M = handleM;` bindings) or kept as is (lines, statements).
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
const REPO = path.resolve(new URL("../..", import.meta.url).pathname);
const require = createRequire(path.join(REPO, "package.json"));
const { parseSync } = require("oxc-parser");
const SEGMENT = new Set(["dynamic", "dynamicParams", "revalidate", "fetchCache", "runtime", "preferredRegion", "maxDuration"]);
const files = execFileSync("git", ["ls-files", "apps/web/app/**/route.ts"], { cwd: REPO, encoding: "utf8" }).trim().split("\n");
let thin = 0; const kept = [];
for (const f of files) {
  const src = readFileSync(path.join(REPO, f), "utf8");
  const body = parseSync(f, src, { lang: "ts", sourceType: "module" }).program.body;
  const ok = body.every((n) => {
    if (n.type === "ImportDeclaration") return true;
    const d = n.type === "ExportNamedDeclaration" ? n.declaration : null;
    if (d?.type !== "VariableDeclaration" || d.declarations.length !== 1) return false;
    const [x] = d.declarations;
    if (SEGMENT.has(x.id.name)) return x.init?.type === "Literal";
    return x.init?.type === "Identifier" && x.init.name === `handle${x.id.name[0]}${x.id.name.slice(1).toLowerCase()}`;
  });
  if (ok) thin += 1; else kept.push(`${f.replace("apps/web/", "")} (${src.split("\n").length - 1} lines)`);
}
console.log(`route.ts files: ${files.length}; thin: ${thin}; kept as is: ${kept.length}`);
for (const k of kept) console.log(`  ${k}`);
