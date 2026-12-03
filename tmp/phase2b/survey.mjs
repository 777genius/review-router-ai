// Survey route.ts files: top-level statements with kind/name/export and line count.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { execFileSync } from "node:child_process";
const REPO = path.resolve(new URL("../..", import.meta.url).pathname);
const require = createRequire(path.join(REPO, "package.json"));
const { parseSync } = require("oxc-parser");
const files = execFileSync("git", ["ls-files", "apps/web/app/**/route.ts"], { cwd: REPO, encoding: "utf8" }).trim().split("\n");
for (const f of files) {
  const src = readFileSync(path.join(REPO, f), "utf8");
  const r = parseSync(f, src, { lang: "ts", sourceType: "module" });
  const out = [];
  for (const n of r.program.body) {
    if (n.type === "ImportDeclaration") continue;
    const exp = n.type.startsWith("Export");
    const d = exp ? n.declaration : n;
    let name = d?.id?.name ?? d?.declarations?.map((x) => x.id.name ?? "pattern").join(",");
    if (!d && n.type === "ExportNamedDeclaration") name = `{${n.specifiers.map((s) => s.exported.name).join(",")}}${n.source ? " from " + n.source.value : ""}`;
    const kind = d?.type ?? n.type;
    const lines = src.slice(n.start, n.end).split("\n").length;
    let extra = "";
    if (d?.type === "VariableDeclaration") extra = "=" + src.slice(d.declarations[0].init?.start ?? 0, Math.min(d.declarations[0].init?.end ?? 0, (d.declarations[0].init?.start ?? 0) + 40)).replace(/\n/g, " ");
    if (d?.type === "FunctionDeclaration") extra = `(${d.params.length}p${d.async ? ",async" : ""})`;
    out.push(`${exp ? "E:" : ""}${kind.replace("Declaration", "")}:${name}${extra}[${lines}]`);
  }
  console.log(`${f.replace("apps/web/app/", "")} (${src.split("\n").length})\n    ${out.join("\n    ")}`);
}
