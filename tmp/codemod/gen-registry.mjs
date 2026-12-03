// Build apps/web/architecture/path-references.json from out/external-refs.json.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { REPO } from "./lib.mjs";

const refs = JSON.parse(readFileSync(new URL("./out/external-refs.json", import.meta.url), "utf8"));
const IMPORT_CTX = /^(import|import-type|export-from|import\(\)|import-type\(\)|vi\.(mock|doMock|importActual|importMock|unmock))$/;

function classify(r) {
  const f = r.file;
  if (r.kind === "md-link") return ["b", "codemod: markdown link rewritten (checked by foundation:check documentation.local-references)"];
  if (f.startsWith("vendor/account-gateway/")) return ["d", "frozen qualification/provenance receipt; never rewritten"];
  if (f.startsWith("ai-docs/deployments/") || f.startsWith("ai-docs/plans/")) return ["d", "historical plan/deployment record; text frozen, only markdown links follow moves"];
  if (f.startsWith("ai-docs/architecture/") || f.startsWith("ai-docs/design/") || f.startsWith("ai-docs/security/")) return ["d", "dated design record; text frozen in phase 1 (living architecture docs 35/36/37/83 are rewritten in phase 6), only markdown links follow moves"];
  if (f === "ai-docs/AGENT_START_HERE.md") return ["e", "generic feature-root pattern; no file reference"];
  if (f === "scripts/provider-setup-visual/identity-connections-README.md") return ["d", "provenance pinned to a commit and blob; frozen"];
  if (f === "scripts/identity-r0-e2e/src/actual-web-source.ts") return ["c", "hash pin: selectedPath, originalSha256 and depth-relative selectedSource are recomputed in every commit that moves or edits src/auth/auth-deployment.ts"];
  if (f === "packages/features/workflow-provisioning/src/tests/setup-status-authority.test.ts") return ["c", "data invariant reader of hub files (actions.ts, dashboard-workspace-page.tsx); hubs stay in phase 1, glob over adapters/actions/** after phase 1b (plan 4.5)"];
  if (f === "scripts/architecture-boundaries/feature-seams.ts") return ["e", "account-metadata host seam: directory + relative-specifier allowlist; fail-closed when the seam file is missing"];
  if (f === "scripts/check-architecture-boundaries.test.ts") return ["b", "fixture paths mirror feature-seams.ts; moved together with the seam directory"];
  if (f === "scripts/ci-impact.test.mjs") return ["b", "workflow path-filter fixtures: real files follow the map; synthetic paths (missing files) are moved by analogy with the filter they exercise"];
  if (f.startsWith(".github/workflows/")) {
    if (r.targetKind === "glob") return ["e", "workflow path filter glob; equivalence-checked (tmp/codemod/filter-equivalence.mjs)"];
    return ["e?", ""];
  }
  if (f === "eslint.config.mjs") return r.targetKind === "glob" ? ["e", "excluded vendor root glob"] : ["b", "webMaxLinesCeilings keys follow the file; ceilings never raised"];
  if (f.startsWith("architecture/")) return ["e", "governed path list of a foundation/consumer-module profile; follows the map in the move commit"];
  if (f.startsWith("scripts/tsconfig/")) return r.targetKind === "glob" ? ["e", "tsconfig include/paths glob; rewritten to the mapped directory"] : ["a", "tsconfig include of a single source file (type program input)"];
  if (r.kind === "literal" && IMPORT_CTX.test(r.ctx ?? "")) return ["a", "import specifier into apps/web; codemod rewrites (relative style preserved)"];
  if (r.kind === "literal" || r.kind === "token") return ["b", "string path to a web file; codemod rewrites the literal/token"];
  if (r.kind === "comment-token") return ["b", "comment path; codemod rewrites"];
  if (r.kind === "text-token") return ["b", "string path in config/docs; codemod rewrites the token"];
  return ["?", ""];
}

// workflow file tokens: filters (under paths:) vs commands
function workflowContext(file, line) {
  const lines = readFileSync(path.join(REPO, file), "utf8").split("\n");
  const l = lines[line - 1];
  if (/^\s*-\s+["']?!?apps\/web\//.test(l)) return ["e", "workflow path filter entry; equivalence-checked (tmp/codemod/filter-equivalence.mjs)"];
  return ["b", "workflow command argument (test file path); codemod rewrites the token"];
}

const byFile = new Map();
for (const r of refs) {
  let [cls, note] = classify(r);
  if (cls === "e?") [cls, note] = workflowContext(r.file, r.line);
  const key = `${r.file}\u0000${cls}`;
  if (!byFile.has(key)) byFile.set(key, { file: r.file, class: cls, handling: note, references: new Set(), count: 0 });
  const e = byFile.get(key);
  e.count++;
  if (cls !== "d") e.references.add(r.targetKind === "glob" || r.targetKind === "missing" ? r.raw : r.target);
}

// references that are not "apps/web/..." tokens but still bind to web paths
const extra = [
  { file: "scripts/architecture-boundaries/feature-seams.ts", class: "e", handling: "relative specifier allowlist './account-metadata/authorization' (relative to account-metadata-service.ts); service and authorization move together so the specifier is unchanged", references: ["./account-metadata/authorization"] },
  { file: "scripts/tsconfig/tsconfig.provider-subscriptions-extension.json", class: "e", handling: "alias '@/*' -> apps/web/src/*; unchanged (src root stays)", references: ["../../apps/web/src/*"] },
];

for (const x of extra) {
  const key = `${x.file}\u0000${x.class}`;
  if (byFile.has(key)) {
    const e = byFile.get(key);
    e.handling = `${e.handling}; ${x.handling}`;
    for (const r of x.references) e.references.add(r);
    e.count += x.references.length;
  } else byFile.set(key, { ...x, references: new Set(x.references), count: x.references.length });
}
const entries = [...byFile.values()].map((e) => ({ ...e, references: [...e.references].sort() }));
entries.sort((a, b) => (a.file === b.file ? a.class.localeCompare(b.class) : a.file.localeCompare(b.file)));
const unknown = entries.filter((e) => e.class === "?");
if (unknown.length) { console.error("UNCLASSIFIED", unknown); process.exit(1); }

const registry = {
  schema: "reviewrouter.web-path-references.v1",
  base: "fc6240ab7",
  scope: "every reference to apps/web/{app,src,vendor} paths from files outside apps/web (plan 2026-12-03 section 7)",
  classes: {
    a: "import: module specifier or single-file program input into apps/web; rewritten by the phase 1 codemod",
    b: "string path: literal/token/markdown link naming a web file; rewritten by the phase 1 codemod",
    c: "hash pin or data invariant bound to a web file; recomputed/adjusted in the commit that moves the file",
    d: "historical evidence; text never rewritten (markdown links are class b)",
    e: "glob, directory or relative specifier; rewritten by hand in the move commit and checked by an equivalence script",
  },
  discovery: [
    "rg -l 'apps/web/(app|src)' --glob '!apps/web/**' --glob '!node_modules' --glob '!tmp/**'",
    "oxc scan of string literals, template quasis and comments outside apps/web (relative, @/ alias and apps/web/ tokens)",
    "markdown links under docs/, ai-docs/, architecture/",
  ],
  historicalRoots: ["ai-docs/plans/", "ai-docs/deployments/", "ai-docs/architecture/", "ai-docs/design/", "ai-docs/security/", "vendor/account-gateway/", "scripts/provider-setup-visual/identity-connections-README.md"],
  references: entries,
};
writeFileSync(path.join(REPO, "apps/web/architecture/path-references.json"), JSON.stringify(registry, null, 2) + "\n");
const counts = {}; for (const e of entries) counts[e.class] = (counts[e.class] ?? 0) + 1;
console.log("entries", entries.length, counts);
