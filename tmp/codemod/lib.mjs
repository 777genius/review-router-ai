// One-shot codemod helpers for the apps/web feature-slices move (phase 1).
// Not committed (lives in tmp/).
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

export const REPO = path.resolve(new URL("../..", import.meta.url).pathname);
const require = createRequire(path.join(REPO, "package.json"));
const { parseSync } = require("oxc-parser");

export const WEB = "apps/web";
export const MAP_PATH = path.join(REPO, "apps/web/architecture/feature-map.json");

export function git(args, opts = {}) {
  return execFileSync("git", args, { cwd: REPO, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, ...opts });
}

export function listRepoFiles() {
  return git(["ls-files", "-co", "--exclude-standard", "-z"]).split("\0").filter(Boolean).filter((f) => existsSync(path.join(REPO, f)));
}

export const CODE_EXT = /\.(ts|tsx|mts|cts|js|mjs|cjs|jsx)$/;
const SKIP_CODE = [
  /^node_modules\//,
  /(^|\/)node_modules\//,
  /^tmp\//,
  /^action-dist\//,
  /(^|\/)dist\//,
  /^vendor\//,
  /^deploy\/self-hosted\/conversation-verifier\.mjs$/,
  /\.min\.js$/,
  /(^|\/)\.next\//,
];
export function isCodeFile(f) {
  return CODE_EXT.test(f) && !SKIP_CODE.some((re) => re.test(f)) && !f.endsWith(".d.ts.map");
}

export function loadMap() {
  return JSON.parse(readFileSync(MAP_PATH, "utf8"));
}

/** Repo-relative move pairs for a selection predicate over map entries. */
export function movesFor(map, pred) {
  const moves = new Map();
  for (const [k, v] of Object.entries(map.entries)) {
    if (!v.target || v.target === k) continue;
    if (!pred(k, v)) continue;
    moves.set(`${WEB}/${k}`, `${WEB}/${v.target}`);
  }
  return moves;
}

/** Every map move (old -> new), regardless of feature. */
export function allMoves(map) {
  return movesFor(map, () => true);
}

// ---------------------------------------------------------------- parsing

export function parseCode(file, src) {
  const lang = /\.tsx$/.test(file) ? "tsx" : /\.(ts|mts|cts)$/.test(file) ? "ts" : /\.jsx$/.test(file) ? "jsx" : "js";
  const r = parseSync(path.basename(file), src, { lang, sourceType: "module" });
  return r;
}

/**
 * Collect string-ish spans: string literals, template quasis and comments.
 * Each item: { kind, start, end, value, parent, callee, tplIndex, tplCount }
 * start/end delimit the inner text (without quotes).
 */
export function collectSpans(file, src) {
  const r = parseCode(file, src);
  if (r.errors?.length) {
    const fatal = r.errors.filter((e) => e.severity === "Error" || !e.severity);
    if (fatal.length) throw new Error(`${file}: parse errors: ${fatal.map((e) => e.message).join("; ")}`);
  }
  const out = [];
  const calleeName = (n) => {
    if (!n) return null;
    if (n.type === "Identifier") return n.name;
    if (n.type === "MemberExpression" && !n.computed) {
      const o = calleeName(n.object);
      return o ? `${o}.${n.property.name}` : n.property.name;
    }
    if (n.type === "MetaProperty") return `${n.meta.name}.${n.property.name}`;
    return null;
  };
  const visit = (node, parent, ctx) => {
    if (!node || typeof node.type !== "string") return;
    if (node.type === "Literal" && typeof node.value === "string") {
      const raw = src.slice(node.start, node.end);
      const q = raw[0];
      if (q === '"' || q === "'") {
        out.push({ kind: "string", start: node.start + 1, end: node.end - 1, value: src.slice(node.start + 1, node.end - 1), parentType: parent?.type ?? null, callee: ctx.callee, quote: q });
      }
    } else if (node.type === "TemplateLiteral") {
      node.quasis.forEach((qq, i) => {
        // locate the raw text inside the template span
        const rawText = qq.value.raw;
        let s = qq.start;
        // oxc spans for TemplateElement may or may not include delimiters; find raw text from qq.start-2
        const searchFrom = Math.max(node.start, qq.start - 2);
        const idx = src.indexOf(rawText, searchFrom);
        if (idx >= 0 && idx <= qq.end + 2) s = idx;
        out.push({ kind: "template", start: s, end: s + rawText.length, value: rawText, parentType: parent?.type ?? null, callee: ctx.callee, tplIndex: i, tplCount: node.quasis.length });
      });
    }
    let nextCtx = ctx;
    if (node.type === "CallExpression" || node.type === "NewExpression") nextCtx = { callee: (node.type === "NewExpression" ? "new " : "") + (calleeName(node.callee) ?? "?") };
    if (node.type === "ImportExpression") nextCtx = { callee: "import()" };
    if (node.type === "ImportDeclaration") nextCtx = { callee: node.importKind === "type" ? "import-type" : "import" };
    if (node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") nextCtx = { callee: "export-from" };
    if (node.type === "TSImportType") nextCtx = { callee: "import-type()" };
    for (const key of Object.keys(node)) {
      if (key === "parent" || key === "start" || key === "end" || key === "loc" || key === "range") continue;
      const v = node[key];
      if (Array.isArray(v)) for (const c of v) { if (c && typeof c.type === "string") visit(c, node, nextCtx); }
      else if (v && typeof v.type === "string") visit(v, node, nextCtx);
    }
  };
  visit(r.program, null, { callee: null });
  for (const c of r.comments ?? []) {
    const inner = c.type === "Line" ? [c.start + 2, c.end] : [c.start + 2, c.end - 2];
    out.push({ kind: "comment", start: inner[0], end: inner[1], value: src.slice(inner[0], inner[1]), parentType: null, callee: null });
  }
  return out;
}

// ---------------------------------------------------------------- resolution

export class FileIndex {
  constructor(files) {
    this.files = new Set(files);
    this.dirs = new Set();
    for (const f of files) {
      let d = path.posix.dirname(f);
      while (d && d !== "." && !this.dirs.has(d)) { this.dirs.add(d); d = path.posix.dirname(d); }
    }
    this.dirs.add(".");
  }
  isFile(p) { return this.files.has(p); }
  isDir(p) { return this.dirs.has(p); }
}

const PROBE_EXT = [".ts", ".tsx", ".mts", ".js", ".mjs", ".json", ".css"];

/**
 * Resolve `base` (repo-relative, normalized) against the index.
 * Returns { target, kind: 'file'|'dir', style } or null.
 * style: 'exact' | {add: ext} | {swap: [from,to]} | 'index'
 */
export function resolveBase(idx, base) {
  if (base === "" ) base = ".";
  if (idx.isFile(base)) return { target: base, kind: "file", style: "exact" };
  for (const e of PROBE_EXT) if (idx.isFile(base + e)) return { target: base + e, kind: "file", style: { add: e } };
  const m = base.match(/\.(js|jsx|mjs)$/);
  if (m) {
    const stem = base.slice(0, -m[0].length);
    const cands = m[1] === "mjs" ? [".mts"] : [".ts", ".tsx"];
    for (const e of cands) if (idx.isFile(stem + e)) return { target: stem + e, kind: "file", style: { swap: [m[0], e] } };
  }
  for (const e of ["/index.ts", "/index.tsx"]) if (idx.isFile(base + e)) return { target: base + e, kind: "file", style: "index" };
  if (idx.isDir(base)) return { target: base, kind: "dir", style: "dir" };
  return null;
}

export const norm = (p) => {
  const n = path.posix.normalize(p);
  return n.startsWith("./") ? n.slice(2) : n;
};

/** Interpret a whole literal value as a module/path reference from `from`. */
export function resolveLiteral(idx, from, value) {
  if (!value || value.length > 400 || /[\n\r\s]/.test(value) || value.includes("${")) return null;
  let via, base;
  if (value === "." || value === ".." || value.startsWith("./") || value.startsWith("../")) {
    via = "rel";
    base = norm(path.posix.join(path.posix.dirname(from), value));
    if (base.startsWith("..")) return null;
  } else if (value.startsWith("@/")) {
    via = "alias";
    base = norm(path.posix.join("apps/web/src", value.slice(2)));
  } else if (value.startsWith("apps/web/")) {
    via = "root";
    base = norm(value);
  } else return null;
  const trailingSlash = value.endsWith("/") && value.length > 1;
  const r = resolveBase(idx, base.replace(/\/$/, "") || ".");
  if (!r) return null;
  return { ...r, via, trailingSlash, value };
}

/** Apply the original specifier style to a new target. */
export function styledBase(newTarget, res) {
  const st = res.style;
  if (st === "exact" || st === "dir") return newTarget;
  if (st === "index") return path.posix.dirname(newTarget);
  if (st.add) return newTarget.slice(0, -st.add.length);
  if (st.swap) return newTarget.slice(0, -st.swap[1].length) + st.swap[0];
  throw new Error("bad style");
}

export function formatSpec(via, fromNew, base, trailingSlash) {
  let s;
  if (via === "rel") {
    s = path.posix.relative(path.posix.dirname(fromNew), base);
    if (s === "") s = ".";
    else if (!s.startsWith("../") && s !== "..") s = "./" + s;
  } else if (via === "alias") {
    if (!base.startsWith("apps/web/src/")) throw new Error(`alias target outside src: ${base}`);
    s = "@/" + base.slice("apps/web/src/".length);
  } else if (via === "root") {
    s = base;
  } else throw new Error("via?");
  if (trailingSlash && !s.endsWith("/")) s += "/";
  return s;
}

/**
 * Map a directory through the move set: returns new dir if all files below
 * move consistently, the same dir if none move, or null when split.
 */
export function mapDir(idx, moves, dir) {
  const prefix = dir === "." ? "" : dir + "/";
  let moved = 0, kept = 0, newDir = null, consistent = true;
  for (const f of idx.files) {
    if (!f.startsWith(prefix)) continue;
    const to = moves.get(f);
    if (!to) { kept++; continue; }
    moved++;
    const rel = f.slice(prefix.length);
    if (!to.endsWith("/" + rel)) { consistent = false; continue; }
    const nd = to.slice(0, -rel.length - 1);
    if (newDir === null) newDir = nd; else if (newDir !== nd) consistent = false;
  }
  if (moved === 0) return dir;
  if (kept === 0 && consistent) return newDir;
  return null;
}

// tokens like apps/web/app/dashboard/foo.tsx inside larger strings / comments / text
export const WEB_TOKEN = /apps\/web\/(?:app|src|vendor)\/[A-Za-z0-9_@.\-\/\[\]()*+]+/g;

/** Trim trailing punctuation and try to resolve a web token. */
export function resolveToken(idx, token) {
  let t = token;
  while (t.length > 9) {
    if (/[*]/.test(t)) return { glob: true, token: t };
    const r = resolveBase(idx, t.replace(/\/$/, ""));
    if (r) return { ...r, token: t };
    const m = t.match(/[.)\]:,]$/);
    if (!m) break;
    t = t.slice(0, -1);
  }
  return null;
}

/** GitHub Actions path filter glob -> RegExp (*, **, ? and literal chars). */
export function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") { i++; re += "(?:.*/)?"; } else re += ".*";
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + re + "$");
}
