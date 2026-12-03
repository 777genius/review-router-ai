// Post-move reference checks:
//  (e) every path-like literal in module/mock/URL/fs contexts resolves to an existing file/dir
//  (f) no non-historical file names an old (moved) web path
//  (c) identity-r0 hash pin matches the selected web construction file
// usage: node tmp/codemod/check-refs.mjs [--baseline]   (baseline writes out/unresolved-baseline.json)
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { REPO, git, listRepoFiles, isCodeFile, collectSpans, FileIndex, resolveLiteral, norm, loadMap, allMoves } from "./lib.mjs";

const files = listRepoFiles();
const idx = new FileIndex(files);
const reg = JSON.parse(readFileSync(path.join(REPO, "apps/web/architecture/path-references.json"), "utf8"));
const isHistorical = (f) => reg.historicalRoots.some((h) => (h.endsWith("/") ? f.startsWith(h) : f === h)) || f.startsWith("apps/web/architecture/") || f === "docs/release-evidence/activation-catalog-policy-v29-schema-v5-independent-review.md";
const PATH_CTX = /^(import|import-type|export-from|import\(\)|import-type\(\)|vi\.(mock|doMock|importActual|importMock|unmock|doUnmock)|new URL|readFileSync|readFile|fs\.readFileSync|fs\.readFile|existsSync|statSync|readdirSync|require|createRequire|path\.join|path\.resolve|join|resolve)$/;
const PATHY = /^(\.\.?\/|@\/|apps\/web\/)/;

const unresolved = [];
for (const f of files) {
  if (!isCodeFile(f) || isHistorical(f)) continue;
  const src = readFileSync(path.join(REPO, f), "utf8");
  if (!/["'`](\.\.?\/|@\/|apps\/web\/)/.test(src)) continue;
  let spans;
  try { spans = collectSpans(f, src); } catch { continue; }
  for (const s of spans) {
    if (s.kind === "comment") continue;
    if (!PATH_CTX.test(s.callee ?? "")) continue;
    if (s.kind === "string" || (s.kind === "template" && s.tplCount === 1)) {
      if (!PATHY.test(s.value) || /[\s]/.test(s.value)) continue;
      if (s.value.startsWith("apps/web/") === false && !s.value.startsWith(".") && !s.value.startsWith("@/")) continue;
      const r = resolveLiteral(idx, f, s.value.split(/[?#]/)[0]);
      if (!r) unresolved.push(`${f}\t${s.callee}\t${s.value}`);
    } else if (s.kind === "template" && s.tplIndex === 0 && /^\.\.?\//.test(s.value)) {
      const cut = s.value.lastIndexOf("/") + 1;
      const b = norm(path.posix.join(path.posix.dirname(f), s.value.slice(0, cut))).replace(/\/$/, "");
      if (!idx.isDir(b) && !b.startsWith("..")) unresolved.push(`${f}\t${s.callee}\t${s.value}`);
    }
  }
}
const baselinePath = new URL("./out/unresolved-baseline.json", import.meta.url);
let failed = false;
if (process.argv.includes("--baseline")) {
  writeFileSync(baselinePath, JSON.stringify(unresolved.sort(), null, 1));
  console.log(`baseline written: ${unresolved.length} pre-existing unresolved path literals`);
} else {
  const baseline = new Set(existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, "utf8")) : []);
  // Synthetic fixture paths created inside a throwaway temp repo, not references into this tree.
  const SYNTHETIC = new Set([
    // ci-impact cross-tier rename fixture: mkdir + write apps/web/src/server/route.tsx in a temp git repo
    "scripts/ci-impact.test.mjs\tjoin\tapps/web/src/server",
  ]);
  const fresh = unresolved.filter((u) => !baseline.has(u) && !SYNTHETIC.has(u));
  for (const u of fresh) console.log("UNRESOLVED", u);
  console.log(`(e) path literals: unresolved=${unresolved.length} new=${fresh.length}`);
  if (fresh.length) failed = true;
}

// (f) stale old paths
const map = loadMap();
const moves = allMoves(map);
const done = [...moves].filter(([from, to]) => !idx.isFile(from) && idx.isFile(to));
const oldSet = new Set(done.map(([from]) => from));
const stale = [];
if (oldSet.size) {
  const TOKEN = /apps\/web\/(?:app|src|vendor)\/[A-Za-z0-9_@.\-\/\[\]()]+/g;
  for (const f of files) {
    if (isHistorical(f) || f.startsWith("tmp/") || f.includes("node_modules/") || f === "pnpm-lock.yaml") continue;
    if (!/\.(ts|tsx|mts|cts|js|mjs|cjs|md|mdx|yml|yaml|json|txt|sh|toml|html|css)$|(^|\/)NOTICE$/.test(f)) continue;
    const src = readFileSync(path.join(REPO, f), "utf8");
    if (!src.includes("apps/web/")) continue;
    for (const m of src.matchAll(TOKEN)) {
      let t = m[0];
      while (t.length && /[.)\]:,]$/.test(t) && !oldSet.has(t)) t = t.slice(0, -1);
      const hit = oldSet.has(t) || [".ts", ".tsx", ".js", ".mjs", ".css", ".json"].some((e) => oldSet.has(t + e));
      if (hit) stale.push(`${f}: ${t}`);
    }
  }
}
for (const s of stale) console.log("STALE", s);
console.log(`(f) moved so far=${done.length} stale references=${stale.length}`);
if (stale.length) failed = true;

// (c) identity-r0 hash pin
const pinFile = "scripts/identity-r0-e2e/src/actual-web-source.ts";
const pinSrc = readFileSync(path.join(REPO, pinFile), "utf8");
const selected = pinSrc.match(/const selectedPath =\s*"([^"]+)";/)[1];
const pinned = pinSrc.match(/const originalSha256 =\s*"([0-9a-f]{64})";/)[1];
const relImport = pinSrc.match(/from "((?:\.\.\/)+scripts\/identity-r0-e2e\/src\/actual-web-test-auth)"/)[1];
const actual = existsSync(path.join(REPO, selected)) ? createHash("sha256").update(readFileSync(path.join(REPO, selected))).digest("hex") : "MISSING";
const relOk = norm(path.posix.join(path.posix.dirname(selected), relImport)) === "scripts/identity-r0-e2e/src/actual-web-test-auth";
console.log(`(c) identity pin: ${selected} sha=${actual === pinned ? "ok" : `MISMATCH actual=${actual} pinned=${pinned}`} relative=${relOk ? "ok" : "BROKEN " + relImport}`);
if (actual !== pinned || !relOk) failed = true;
process.exit(failed ? 1 : 0);
