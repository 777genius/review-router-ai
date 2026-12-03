// Phase 3a one-shot model: cross-feature imports, symbol kinds, client/server
// closures. Not committed (tmp/).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { join, posix } from "node:path";
import { parseSync } from "oxc-parser";
import { buildSourceGraph } from "../../scripts/web-feature-slices/source-graph.ts";
import type {
  FileFacts,
  SourceGraph,
} from "../../scripts/web-feature-slices/source-graph.ts";
import {
  layoutContext,
  loadProfile,
} from "../../scripts/web-feature-slices/profile.ts";
import type { WebProfile } from "../../scripts/web-feature-slices/profile.ts";
import { placeOf } from "../../scripts/web-feature-slices/layout.ts";
import type {
  LayoutContext,
  Placement,
} from "../../scripts/web-feature-slices/layout.ts";

export const REPO = new URL("../..", import.meta.url).pathname.replace(
  /\/$/u,
  "",
);
export const PROFILE_PATH = "apps/web/architecture/consumer-module-profile.json";

type Node = { type: string; start: number; end: number; [k: string]: any };

export type NamedUse = {
  imported: string; // name in the target module
  local: string; // local alias in importer
  typeOnly: boolean;
};

export type ImportStmt = {
  file: string;
  kind: "import" | "reexport" | "export-all" | "dynamic" | "mock";
  specifier: string;
  /** Offsets of the string literal including quotes. */
  litStart: number;
  litEnd: number;
  stmtStart: number;
  stmtEnd: number;
  line: number;
  declTypeOnly: boolean;
  names: NamedUse[];
  hasDefault: boolean;
  hasNamespace: boolean;
  sideEffect: boolean;
  callee?: string;
};

const lineStarts = (src: string): number[] => {
  const s = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) s.push(i + 1);
  return s;
};
const lineAt = (starts: number[], off: number): number => {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1;
    if (starts[m]! <= off) lo = m;
    else hi = m - 1;
  }
  return lo + 1;
};

const nameOf = (n: any): string =>
  n?.type === "Identifier" ? n.name : typeof n?.value === "string" ? n.value : "<computed>";

export function parse(file: string, src: string): Node {
  const r = parseSync(file, src, { sourceType: "module" });
  const fatal = r.errors.filter((e: any) => e.severity !== "Warning");
  if (fatal.length) throw new Error(`${file}: ${fatal.map((e: any) => e.message).join("; ")}`);
  return r.program as unknown as Node;
}

function walk(
  node: any,
  visit: (n: Node, parent: Node | null, ancestors: Node[]) => void,
  parent: Node | null = null,
  ancestors: Node[] = [],
): void {
  if (!node || typeof node.type !== "string") return;
  visit(node, parent, ancestors);
  const next = [...ancestors, node];
  for (const [k, v] of Object.entries(node)) {
    if (k === "parent") continue;
    if (Array.isArray(v)) for (const c of v) walk(c, visit, node, next);
    else if (v && typeof (v as any).type === "string") walk(v, visit, node, next);
  }
}

/** `const { a, b: c } = await import("x")` -> names; otherwise null. */
function destructured(ancestors: Node[]): NamedUse[] | null {
  const [decl, awaitExpr] = [ancestors.at(-2), ancestors.at(-1)];
  if (awaitExpr?.type !== "AwaitExpression" || decl?.type !== "VariableDeclarator") return null;
  if (decl.id?.type !== "ObjectPattern") return null;
  const names: NamedUse[] = [];
  for (const prop of decl.id.properties as Node[]) {
    if (prop.type !== "Property" || prop.computed) return null;
    names.push({ imported: nameOf(prop.key), local: nameOf(prop.value), typeOnly: false });
  }
  return names;
}

const mockCallees = new Set([
  "vi.mock",
  "vi.doMock",
  "vi.unmock",
  "vi.doUnmock",
  "vi.importActual",
  "vi.importMock",
]);
const calleeText = (c: any): string =>
  c?.type === "MemberExpression" && c.object?.type === "Identifier" && c.property?.type === "Identifier"
    ? `${c.object.name}.${c.property.name}`
    : c?.type === "Identifier"
      ? c.name
      : "";

export function importsOf(file: string, src: string): ImportStmt[] {
  const program = parse(file, src);
  const starts = lineStarts(src);
  const out: ImportStmt[] = [];
  const base = (n: Node, lit: Node) => ({
    file,
    specifier: lit.value as string,
    litStart: lit.start,
    litEnd: lit.end,
    stmtStart: n.start,
    stmtEnd: n.end,
    line: lineAt(starts, n.start),
  });
  for (const st of program.body as Node[]) {
    if (st.type === "ImportDeclaration") {
      const specs = (st.specifiers ?? []) as Node[];
      out.push({
        ...base(st, st.source),
        kind: "import",
        declTypeOnly: st.importKind === "type",
        names: specs
          .filter((s) => s.type === "ImportSpecifier")
          .map((s) => ({
            imported: nameOf(s.imported),
            local: nameOf(s.local),
            typeOnly: st.importKind === "type" || s.importKind === "type",
          })),
        hasDefault: specs.some((s) => s.type === "ImportDefaultSpecifier"),
        hasNamespace: specs.some((s) => s.type === "ImportNamespaceSpecifier"),
        sideEffect: specs.length === 0,
      });
    } else if (st.type === "ExportNamedDeclaration" && st.source) {
      const specs = (st.specifiers ?? []) as Node[];
      out.push({
        ...base(st, st.source),
        kind: "reexport",
        declTypeOnly: st.exportKind === "type",
        names: specs.map((s) => ({
          imported: nameOf(s.local),
          local: nameOf(s.exported),
          typeOnly: st.exportKind === "type" || s.exportKind === "type",
        })),
        hasDefault: false,
        hasNamespace: false,
        sideEffect: false,
      });
    } else if (st.type === "ExportAllDeclaration" && st.source) {
      out.push({
        ...base(st, st.source),
        kind: "export-all",
        declTypeOnly: st.exportKind === "type",
        names: [],
        hasDefault: false,
        hasNamespace: !!st.exported,
        sideEffect: false,
      });
    }
  }
  walk(program, (n, _parent, ancestors) => {
    if (n.type === "ImportExpression" && n.source?.type === "Literal" && typeof n.source.value === "string") {
      const names = destructured(ancestors);
      out.push({
        ...base(n, n.source),
        kind: "dynamic",
        declTypeOnly: false,
        names: names ?? [],
        hasDefault: false,
        hasNamespace: names === null,
        sideEffect: false,
        callee: "import",
      });
    } else if (n.type === "CallExpression") {
      const callee = calleeText(n.callee);
      const arg = n.arguments?.[0];
      if (mockCallees.has(callee) && arg?.type === "Literal" && typeof arg.value === "string")
        out.push({
          ...base(n, arg),
          kind: "mock",
          declTypeOnly: false,
          names: [],
          hasDefault: false,
          hasNamespace: false,
          sideEffect: false,
          callee,
        });
      else if (callee === "require" && arg?.type === "Literal" && typeof arg.value === "string")
        out.push({
          ...base(n, arg),
          kind: "dynamic",
          declTypeOnly: false,
          names: [],
          hasDefault: false,
          hasNamespace: true,
          sideEffect: false,
          callee,
        });
    } else if (n.type === "TSImportType") {
      const lit = n.argument?.literal ?? n.source ?? n.argument;
      let q = n.qualifier;
      while (q?.type === "TSQualifiedName") q = q.left;
      const head = q?.type === "Identifier" ? (q.name as string) : null;
      if (lit && typeof lit.value === "string")
        out.push({
          ...base(n, lit),
          kind: "dynamic",
          declTypeOnly: true,
          names: head === null ? [] : [{ imported: head, local: head, typeOnly: true }],
          hasDefault: false,
          hasNamespace: head === null,
          sideEffect: false,
          callee: "import-type",
        });
    }
  });
  return out;
}

const suffixes = ["", ".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json", "/index.ts", "/index.tsx", "/index.js"];

export function resolveSpec(from: string, spec: string, files: ReadonlySet<string>): string | null | undefined {
  const bare = spec.split("?")[0] ?? spec;
  let b: string;
  if (bare.startsWith("@/")) b = `apps/web/src/${bare.slice(2)}`;
  else if (bare.startsWith(".")) b = posix.normalize(posix.join(posix.dirname(from), bare));
  else return null;
  if (!b.startsWith("apps/web/")) return null;
  for (const stem of [b, b.replace(/\.[cm]?jsx?$/u, "")])
    for (const s of suffixes) if (files.has(stem + s)) return stem + s;
  return undefined;
}

// ------------------------------------------------------------ export kinds
export type ExportKind = "type" | "value" | "both";
const srcCache = new Map<string, string>();
export const readSrc = (path: string): string => {
  let s = srcCache.get(path);
  if (s === undefined) {
    s = readFileSync(join(REPO, path), "utf8");
    srcCache.set(path, s);
  }
  return s;
};
const astCache = new Map<string, Node>();
const astOf = (path: string): Node => {
  let a = astCache.get(path);
  if (!a) {
    a = parse(path, readSrc(path));
    astCache.set(path, a);
  }
  return a;
};

function declNames(decl: Node): Array<[string, ExportKind]> {
  switch (decl.type) {
    case "TSTypeAliasDeclaration":
    case "TSInterfaceDeclaration":
      return [[nameOf(decl.id), "type"]];
    case "ClassDeclaration":
    case "TSEnumDeclaration":
      return [[nameOf(decl.id), "both"]];
    case "FunctionDeclaration":
    case "TSDeclareFunction":
      return [[nameOf(decl.id), "value"]];
    case "TSModuleDeclaration":
      return [[nameOf(decl.id), "both"]];
    case "VariableDeclaration": {
      const out: Array<[string, ExportKind]> = [];
      for (const d of decl.declarations as Node[]) {
        walk(d.id, (n, p) => {
          if (n.type === "Identifier" && (p === null || p.type !== "TSTypeAnnotation") && !(p?.type === "Property" && p.key === n && !p.shorthand))
            out.push([n.name, "value"]);
        });
      }
      return out;
    }
    default:
      return [];
  }
}

const merge = (a: ExportKind | undefined, b: ExportKind): ExportKind =>
  a === undefined || a === b ? b : "both";

/** Kind of an exported name of a module, following local re-exports. */
export function exportKind(path: string, name: string, files: ReadonlySet<string>, seen = new Set<string>()): ExportKind | undefined {
  const key = `${path}#${name}`;
  if (seen.has(key)) return undefined;
  seen.add(key);
  if (!/\.[cm]?[jt]sx?$/u.test(path)) return undefined;
  const program = astOf(path);
  const locals = new Map<string, ExportKind>();
  const importsBy = new Map<string, { spec: string; imported: string; typeOnly: boolean }>();
  for (const st of program.body as Node[]) {
    const decl = st.type === "ExportNamedDeclaration" || st.type === "ExportDefaultDeclaration" ? st.declaration : st;
    if (decl) for (const [n, k] of declNames(decl)) locals.set(n, merge(locals.get(n), k));
    if (st.type === "ImportDeclaration")
      for (const s of st.specifiers as Node[])
        importsBy.set(nameOf(s.local), {
          spec: st.source.value,
          imported: s.type === "ImportSpecifier" ? nameOf(s.imported) : s.type === "ImportDefaultSpecifier" ? "default" : "*",
          typeOnly: st.importKind === "type" || s.importKind === "type",
        });
  }
  const viaLocal = (local: string): ExportKind | undefined => {
    const k = locals.get(local);
    if (k) return k;
    const imp = importsBy.get(local);
    if (!imp) return undefined;
    if (imp.typeOnly) return "type";
    const to = resolveSpec(path, imp.spec, files);
    if (!to) return "value";
    return exportKind(to, imp.imported, files, seen) ?? "value";
  };
  let found: ExportKind | undefined;
  let starFromPackage = false;
  for (const st of program.body as Node[]) {
    if (st.type === "ExportNamedDeclaration") {
      if (st.declaration) {
        for (const [n, k] of declNames(st.declaration)) if (n === name) found = merge(found, k);
        continue;
      }
      for (const s of st.specifiers as Node[]) {
        if (nameOf(s.exported) !== name) continue;
        const typeOnly = st.exportKind === "type" || s.exportKind === "type";
        if (typeOnly) {
          found = merge(found, "type");
          continue;
        }
        if (st.source) {
          const to = resolveSpec(path, st.source.value, files);
          found = merge(found, to ? (exportKind(to, nameOf(s.local), files, seen) ?? "value") : "value");
        } else found = merge(found, viaLocal(nameOf(s.local)) ?? "value");
      }
    } else if (st.type === "ExportDefaultDeclaration" && name === "default") {
      found = merge(found, "value");
    } else if (st.type === "ExportAllDeclaration" && st.source && !st.exported && found === undefined) {
      const to = resolveSpec(path, st.source.value, files);
      if (to) {
        const k = exportKind(to, name, files, seen);
        if (k) found = st.exportKind === "type" ? "type" : k;
      } else if (to === null) starFromPackage = true;
    } else if (st.type === "TSExportAssignment") {
      // ignore
    }
  }
  // `export * from "<package>"`: the package owns the name; a value is the safe reading.
  return found ?? (starFromPackage ? "value" : undefined);
}

// ------------------------------------------------------------ graph model
export type Model = {
  profile: WebProfile;
  layout: LayoutContext;
  graph: SourceGraph;
  files: Set<string>;
  place: (p: string) => Placement;
  serverOnly: (p: string) => boolean;
  /** Runtime closure (cut at "use server") reaches server-only code. */
  serverReach: (p: string) => boolean;
  clientGraph: Set<string>;
  rscGraph: Set<string>;
  facts: (p: string) => FileFacts | undefined;
  /**
   * The module could not join a client bundle: it was outside the client
   * graph before phase 3a and its runtime closure (cut at "use server")
   * reaches server-only code, a Node.js builtin or a package specifier no
   * client module imported before phase 3a.
   */
  clientUnsafe: (p: string) => string | null;
  /** Non-"use client" module whose closure (stopping at "use client") calls client-only React/Next APIs. */
  clientOnlyApi: (p: string) => string | null;
};

const START_SNAPSHOT = "tmp/phase3a/start-snapshot";

const bareSpec = (spec: string): boolean => !spec.startsWith(".") && !spec.startsWith("@/") && !spec.startsWith("/");
const isBuiltin = (spec: string): boolean =>
  spec.startsWith("node:") || builtinModules.includes(spec.split("/")[0]!);

/** Source entry of a workspace package specifier (`@reviewrouter/x[/sub]`), or null. */
const workspaceDirs = new Map<string, string>();
function workspaceEntry(spec: string): string | null {
  const m = /^(@reviewrouter\/[^/]+)(?:\/(.+))?$/u.exec(spec);
  if (!m) return null;
  if (workspaceDirs.size === 0)
    for (const top of ["packages", "packages/features", "packages/platform"]) {
      let entries: string[] = [];
      try {
        entries = readdirSync(join(REPO, top));
      } catch {
        continue;
      }
      for (const dir of entries) {
        const pj = join(REPO, top, dir, "package.json");
        if (!existsSync(pj)) continue;
        const name = JSON.parse(readFileSync(pj, "utf8")).name as string;
        if (name) workspaceDirs.set(name, `${top}/${dir}`);
      }
    }
  const dir = workspaceDirs.get(m[1]!);
  if (!dir) return null;
  const pkg = JSON.parse(readFileSync(join(REPO, dir, "package.json"), "utf8"));
  const key = m[2] === undefined ? "." : `./${m[2]}`;
  const exp = pkg.exports?.[key];
  const target = typeof exp === "string" ? exp : (exp?.default ?? exp?.import ?? null);
  return typeof target === "string" ? posix.normalize(posix.join(dir, target)) : null;
}

const pkgSuffixes = ["", ".ts", ".tsx", ".mts", ".js", "/index.ts", "/index.tsx"];
function resolvePkgRelative(from: string, spec: string): string | null {
  const b = posix.normalize(posix.join(posix.dirname(from), spec));
  for (const stem of [b, b.replace(/\.[cm]?js$/u, "")])
    for (const s of pkgSuffixes) if (existsSync(join(REPO, stem + s)) && /\.[cm]?[jt]sx?$/u.test(stem + s)) return stem + s;
  return null;
}

/**
 * A bare specifier no client module imported before 3a is still client-safe
 * when it is a workspace package whose source closure reaches no builtin and
 * no package without client evidence.
 */
function makePackageSafety(evidence: Set<string>) {
  const memo = new Map<string, string | null>();
  return function packageUnsafe(spec: string): string | null {
    if (evidence.has(spec)) return null;
    if (memo.has(spec)) return memo.get(spec)!;
    memo.set(spec, null); // cycle guard
    let result: string | null = null;
    const entry = workspaceEntry(spec);
    if (entry === null || !existsSync(join(REPO, entry))) result = `${spec} (no client evidence)`;
    else {
      const seen = new Set([entry]);
      const q = [entry];
      while (q.length && result === null) {
        const cur = q.shift()!;
        let stmts: ImportStmt[];
        try {
          stmts = importsOf(cur, readFileSync(join(REPO, cur), "utf8"));
        } catch {
          result = `${cur} unparsable`;
          break;
        }
        for (const st of stmts) {
          if (st.kind === "mock" || st.declTypeOnly || (st.names.length > 0 && st.names.every((n) => n.typeOnly) && !st.hasDefault && !st.hasNamespace))
            continue;
          if (st.callee === "import-type") continue;
          const sp = st.specifier;
          if (sp.startsWith(".")) {
            const to = resolvePkgRelative(cur, sp);
            if (to && !seen.has(to)) {
              seen.add(to);
              q.push(to);
            }
            continue;
          }
          if (isBuiltin(sp)) result = `${spec} -> ${cur} imports builtin ${sp}`;
          else if (!evidence.has(sp)) {
            const inner = packageUnsafe(sp);
            if (inner) result = `${spec} -> ${inner}`;
          }
          if (result) break;
        }
      }
    }
    memo.set(spec, result);
    return result;
  };
}

function clientGraphOf(graph: SourceGraph, place: (p: string) => Placement): Set<string> {
  const runtime = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (e.typeOnly) continue;
    runtime.set(e.from, [...(runtime.get(e.from) ?? []), e.to]);
  }
  const out = new Set<string>();
  const q: string[] = [];
  for (const f of graph.files.values())
    if (!f.test && place(f.path).scope !== "excluded" && f.directive === "use client") {
      out.add(f.path);
      q.push(f.path);
    }
  while (q.length) {
    const cur = q.shift()!;
    if (graph.files.get(cur)?.directive === "use server") continue;
    for (const to of runtime.get(cur) ?? [])
      if (!out.has(to)) {
        out.add(to);
        q.push(to);
      }
  }
  return out;
}

/** Client graph and its runtime bare specifiers before phase 3a (paths do not move in 3a). */
function startClientEvidence(): { modules: Set<string>; specs: Set<string> } {
  const root = join(REPO, START_SNAPSHOT);
  const profile = loadProfile(root, PROFILE_PATH);
  const layout = layoutContext(profile);
  const graph = buildSourceGraph(root, profile.module.root);
  const place = (p: string) => placeOf(p, layout);
  const modules = clientGraphOf(graph, place);
  const specs = new Set<string>();
  for (const p of modules)
    for (const r of graph.files.get(p)?.imports ?? []) if (!r.typeOnly && bareSpec(r.specifier)) specs.add(r.specifier);
  return { modules, specs };
}

export function buildModel(): Model {
  const profile = loadProfile(REPO, PROFILE_PATH);
  const layout = layoutContext(profile);
  const graph = buildSourceGraph(REPO, profile.module.root);
  const files = new Set(graph.files.keys());
  const cache = new Map<string, Placement>();
  const place = (p: string): Placement => {
    let v = cache.get(p);
    if (!v) {
      v = placeOf(p, layout);
      cache.set(p, v);
    }
    return v;
  };
  const serverOnly = (p: string): boolean => {
    const pl = place(p);
    return (
      pl.scope === "platform" ||
      (pl.scope === "feature" &&
        (pl.surface === "server" ||
          (pl.area === "adapters" && (pl.adapterKind === "server" || pl.adapterKind === "inbound-http"))))
    );
  };
  const runtime = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (e.typeOnly) continue;
    const list = runtime.get(e.from) ?? [];
    list.push(e.to);
    runtime.set(e.from, list);
  }
  const directive = (p: string) => graph.files.get(p)?.directive ?? null;
  const reachMemo = new Map<string, boolean>();
  const serverReach = (start: string): boolean => {
    const memo = reachMemo.get(start);
    if (memo !== undefined) return memo;
    let result = false;
    if (serverOnly(start)) result = true;
    else if (directive(start) !== "use server") {
      const seen = new Set([start]);
      const q = [start];
      while (q.length && !result) {
        const cur = q.shift()!;
        if (cur !== start && directive(cur) === "use server") continue;
        for (const to of runtime.get(cur) ?? []) {
          if (serverOnly(to)) {
            result = true;
            break;
          }
          if (!seen.has(to)) {
            seen.add(to);
            q.push(to);
          }
        }
      }
    }
    reachMemo.set(start, result);
    return result;
  };
  const prod = [...graph.files.values()].filter((f) => !f.test && place(f.path).scope !== "excluded");
  const clientGraph = new Set<string>();
  const q: string[] = [];
  for (const f of prod)
    if (f.directive === "use client") {
      clientGraph.add(f.path);
      q.push(f.path);
    }
  while (q.length) {
    const cur = q.shift()!;
    if (directive(cur) === "use server") continue;
    for (const to of runtime.get(cur) ?? [])
      if (!clientGraph.has(to)) {
        clientGraph.add(to);
        q.push(to);
      }
  }
  // Server (RSC/route/action) graph from non-client Next.js app entries, cut at "use client".
  const rscGraph = new Set<string>();
  const q2: string[] = [];
  for (const f of prod) {
    const pl = place(f.path);
    if (pl.scope === "app" && f.directive !== "use client") {
      rscGraph.add(f.path);
      q2.push(f.path);
    }
  }
  while (q2.length) {
    const cur = q2.shift()!;
    if (directive(cur) === "use client") continue;
    for (const to of runtime.get(cur) ?? [])
      if (!rscGraph.has(to)) {
        rscGraph.add(to);
        q2.push(to);
      }
  }
  const evidence = startClientEvidence();
  const packageUnsafe = makePackageSafety(evidence.specs);
  const unsafeMemo = new Map<string, string | null>();
  const clientUnsafe = (start: string): string | null => {
    if (unsafeMemo.has(start)) return unsafeMemo.get(start)!;
    let result: string | null = null;
    if (!evidence.modules.has(start)) {
      const seen = new Set([start]);
      const q = [start];
      while (q.length && result === null) {
        const cur = q.shift()!;
        if (cur !== start && directive(cur) === "use server") continue;
        if (serverOnly(cur)) {
          result = `server-only ${cur}`;
          break;
        }
        if (!evidence.modules.has(cur))
          for (const r of graph.files.get(cur)?.imports ?? []) {
            if (r.typeOnly || !bareSpec(r.specifier)) continue;
            if (isBuiltin(r.specifier)) result = `${cur} imports builtin ${r.specifier}`;
            else {
              const pkg = packageUnsafe(r.specifier);
              if (pkg) result = `${cur} imports ${pkg}`;
            }
            if (result) break;
          }
        for (const to of runtime.get(cur) ?? [])
          if (!seen.has(to)) {
            seen.add(to);
            q.push(to);
          }
      }
    }
    unsafeMemo.set(start, result);
    return result;
  };
  const clientOnlyRe =
    /^(useState|useEffect|useLayoutEffect|useReducer|useRef|useContext|createContext|useTransition|useOptimistic|useActionState|useSyncExternalStore|useDeferredValue|useImperativeHandle|useInsertionEffect|useFormStatus|useRouter|usePathname|useSearchParams|useParams|useSelectedLayoutSegment|useSelectedLayoutSegments|useEffectEvent|Component|PureComponent)$/u;
  const clientApiMemo = new Map<string, string | null>();
  const clientOnlyApi = (start: string): string | null => {
    if (clientApiMemo.has(start)) return clientApiMemo.get(start)!;
    let result: string | null = null;
    if (directive(start) !== "use client") {
      const seen = new Set([start]);
      const q = [start];
      while (q.length && result === null) {
        const cur = q.shift()!;
        if (directive(cur) === "use client") continue;
        if (/\.[cm]?[jt]sx?$/u.test(cur)) {
          const names = importsOf(cur, readSrc(cur))
            .filter(
              (st) =>
                ["react", "react-dom", "react-dom/client", "next/navigation"].includes(st.specifier) && !st.declTypeOnly,
            )
            .flatMap((st) => st.names.filter((n) => !n.typeOnly).map((n) => n.imported));
          const hit = names.filter((n) => clientOnlyRe.test(n));
          if (hit.length) result = `${cur} (${hit.join(",")})`;
        }
        for (const to of runtime.get(cur) ?? [])
          if (!seen.has(to)) {
            seen.add(to);
            q.push(to);
          }
      }
    }
    clientApiMemo.set(start, result);
    return result;
  };
  return {
    profile,
    layout,
    graph,
    files,
    place,
    serverOnly,
    serverReach,
    clientGraph,
    rscGraph,
    facts: (p) => graph.files.get(p),
    clientUnsafe,
    clientOnlyApi,
  };
}
