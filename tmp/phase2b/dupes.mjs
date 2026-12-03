// Same-named top-level private declarations across inbound-http handlers: identical text or not.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
const REPO = path.resolve(new URL("../..", import.meta.url).pathname);
const { parseSync } = createRequire(path.join(REPO, "package.json"))("oxc-parser");
const files = execFileSync("git", ["ls-files", "apps/web/src/features/**/inbound-http/*.ts"], { cwd: REPO, encoding: "utf8" }).trim().split("\n");
const by = new Map();
for (const f of files) {
  const src = readFileSync(path.join(REPO, f), "utf8");
  for (const n of parseSync(f, src, { lang: "ts", sourceType: "module" }).program.body) {
    if (n.type === "ImportDeclaration" || n.type.startsWith("Export")) continue;
    const name = n.id?.name ?? n.declarations?.map((d) => d.id.name).join(",");
    const text = src.slice(n.start, n.end);
    if (!by.has(name)) by.set(name, []);
    by.get(name).push({ f: path.basename(f, ".ts"), text, lines: text.split("\n").length });
  }
}
for (const [name, list] of [...by].sort()) {
  if (list.length < 2) continue;
  const groups = new Map();
  for (const x of list) groups.set(x.text, [...(groups.get(x.text) ?? []), `${x.f}(${x.lines})`]);
  console.log(`${name}: ${[...groups.values()].map((g) => g.join(" = ")).join("  |  ")}`);
}
