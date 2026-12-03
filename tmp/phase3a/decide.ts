// Phase 3a decisions: which surface every cross-feature import goes through,
// or why it stays a deep import (left for phase 3b).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { collectUses, sourceKindOf } from "./analyze.ts";
import type { Surface, Use } from "./analyze.ts";
import { buildModel, exportKind, importsOf, readSrc, REPO, resolveSpec } from "./model.ts";
import type { ExportKind, Model } from "./model.ts";
import { readJson } from "../../scripts/web-feature-slices/profile.ts";
import type { FeatureMap } from "../../scripts/web-feature-slices/profile.ts";

type Role = "domain" | "application" | "adapters" | undefined;

const roleOfPath = (m: Model, path: string): Role => {
  const pl = m.place(path);
  if (pl.scope !== "feature") return undefined;
  if (pl.area === "surface") return pl.surface === "public" ? "application" : "adapters";
  if (pl.area === "domain" || pl.area === "application") return pl.area;
  if (pl.area === "interface" || pl.area === "adapters") return "adapters";
  return undefined;
};
const surfaceRole = (s: Surface): Role => (s === "public" ? "application" : "adapters");
const otherFeatureAllowed: Record<string, string[]> = {
  domain: ["domain"],
  application: ["domain", "application"],
  adapters: [],
};
const deviationSurfaces: Record<string, string[]> = {
  domain: ["public"],
  "adapters-server": ["public", "server", "actions"],
  "adapters-actions": ["public", "server", "actions"],
  "adapters-inbound-http": ["public", "server", "actions"],
  "adapters-outbound-http": ["public"],
  "interface-server": ["public", "ui", "server", "actions"],
  "interface-client": ["public", "ui", "actions"],
};

export type NameDecision = {
  imported: string;
  local: string;
  typeOnly: boolean;
  kind: ExportKind | undefined;
};

export type Decision = Use & {
  surface: Surface | null;
  reason: string;
  names: NameDecision[];
  typeOnlyStmt: boolean;
  edge: string | null;
};

export type Plan = {
  model: Model;
  decisions: Decision[];
  edgesToAdd: Array<{ from: string; to: string }>;
  republications: Array<{ from: string; to: string; surface: "public" }>;
};

const topOf = (id: string) => id.split("/")[0]!;

/**
 * Importers whose cross-feature imports stay deep in 3a. A root of a scoped
 * strict typecheck (skipLibCheck false) would pull, through a surface
 * barrel, the whole graph behind it (auth, next-auth declarations, the
 * next-auth.d.ts augmentation outside the scope) into that program.
 */
const pinnedDeep = new Map<string, string>([
  [
    "apps/web/src/features/account-gateway/interface/components/account-identity.tsx",
    "root of the scoped metadata:typecheck (skipLibCheck false); a surface barrel pulls auth and next-auth declarations into it",
  ],
]);

export function plan(): Plan {
  const m = buildModel();
  const { uses } = collectUses(m);
  const map = readJson<FeatureMap>(join(REPO, m.profile.enforcement.featureMap));
  const order = new Map(map.features.map((f) => [f.name, f.order]));
  const declared = new Set(m.profile.useEdges.map((e) => `${e.from}>${e.to}`));
  const added = new Map<string, { from: string; to: string }>();
  // Lateral sub-feature edges must keep the declared graph acyclic.
  const graphEdges = () => [
    ...m.profile.useEdges.map((e) => [e.from, e.to] as const),
    ...[...added.values()].map((e) => [e.from, e.to] as const),
  ];
  const reaches = (a: string, b: string): boolean => {
    const adj = new Map<string, string[]>();
    for (const [f, t] of graphEdges()) {
      if (f.startsWith(`${t}/`)) continue; // upward edges are outside the cycle graph
      adj.set(f, [...(adj.get(f) ?? []), t]);
    }
    const seen = new Set([a]);
    const q = [a];
    while (q.length) {
      const c = q.shift()!;
      if (c === b) return true;
      for (const n of adj.get(c) ?? []) if (!seen.has(n)) (seen.add(n), q.push(n));
    }
    return false;
  };
  const declarable = (from: string, to: string): string | null => {
    const key = `${from}>${to}`;
    if (declared.has(key) || added.has(key)) return "declared";
    const [a, b] = [topOf(from), topOf(to)];
    if (a !== b) return (order.get(a) ?? -1) > (order.get(b) ?? -1) ? "add" : null;
    // Inside one parent: upward and downward are fine; lateral must stay acyclic.
    if (from.startsWith(`${to}/`) || to.startsWith(`${from}/`)) return "add";
    return reaches(to, from) ? null : "add";
  };

  const decisions: Decision[] = [];
  for (const u of uses) {
    const base = { ...u, names: [] as NameDecision[], typeOnlyStmt: false, edge: null as string | null };
    const s = u.stmt;
    const leave = (reason: string): void => {
      decisions.push({ ...base, surface: null, reason });
    };
    const pinned = pinnedDeep.get(u.importer);
    if (pinned) {
      leave(pinned);
      continue;
    }
    if (m.facts(u.target)?.test) {
      leave("target is test support (a testing surface)");
      continue;
    }
    if (s.kind === "dynamic" && (s.hasNamespace || s.callee === "require")) {
      leave(s.callee === "import-type" ? "type-query import() without a name" : `${s.callee} without destructured names`);
      continue;
    }
    if (s.kind === "export-all") {
      leave("export * from internals");
      continue;
    }
    if (s.hasDefault || s.hasNamespace || s.sideEffect) {
      leave(s.sideEffect ? "side-effect import" : s.hasDefault ? "default import" : "namespace import");
      continue;
    }
    if (!/\.[cm]?[jt]sx?$/u.test(u.target)) {
      leave("non-code target");
      continue;
    }
    const names: NameDecision[] = s.names.map((n) => ({
      imported: n.imported,
      local: n.local,
      typeOnly: n.typeOnly,
      kind: exportKind(u.target, n.imported, m.files),
    }));
    base.names = names;
    if (names.some((n) => n.kind === undefined)) {
      leave(`unresolved export ${names.filter((n) => n.kind === undefined).map((n) => n.imported).join(",")}`);
      continue;
    }
    const typeOnlyStmt = s.declTypeOnly || names.every((n) => n.typeOnly);
    base.typeOnlyStmt = typeOnlyStmt;
    const valueNames = names.filter((n) => !n.typeOnly && n.kind !== "type");
    const pt = m.place(u.target);
    if (pt.scope !== "feature") throw new Error("unreachable");
    const area = pt.area;
    // Server-reaching, or would carry server-only code into a client bundle via a public/ui barrel.
    const reach = m.serverReach(u.target) || (valueNames.length > 0 && m.clientUnsafe(u.target) !== null);
    // Candidates the target module can offer.
    let offered: Surface[];
    if (valueNames.length > 0) {
      if (reach) offered = ["server"];
      else if (area === "domain" || area === "application") offered = ["public", "ui", "server"];
      else offered = ["ui", "server"];
    } else {
      if (area === "domain" || area === "application") offered = ["public", "ui", "server"];
      else if (pt.adapterKind === "server" || pt.adapterKind === "inbound-http") offered = ["server", "ui"];
      else offered = ["ui", "server"];
    }
    // public.ts has the application role: it re-exports only from domain/application.
    offered = offered.filter((x) => x !== "public" || area === "domain" || area === "application");
    // A "use server" module is a reference in the client graph; its imports stay on the server.
    const inClient = m.clientGraph.has(u.importer) && m.facts(u.importer)?.directive !== "use server";
    const fromRole = u.test ? undefined : roleOfPath(m, u.importer);
    const toRole = roleOfPath(m, u.target);
    const edgeStatus = u.fromFeature === null || u.test ? "none" : declarable(u.fromFeature, u.owner);
    const pre: string[] = [];
    if (!u.test || u.fromFeature !== null) {
      if (u.republished) pre.push("not-visible");
      else {
        pre.push("deep-import");
        if (!u.test && fromRole && toRole && !otherFeatureAllowed[fromRole]!.includes(toRole)) pre.push("layer-direction");
      }
    }
    if (edgeStatus === null) {
      leave(`undeclarable edge ${u.fromFeature} -> ${u.owner} (up the order or lateral cycle)`);
      continue;
    }
    let chosen: Surface | null = null;
    let chosenFindings = Number.POSITIVE_INFINITY;
    let why = "";
    for (const cand of offered) {
      // A client-graph importer never gets server.ts, not even for a type
      // (plan §4.3: "use client" -> foreign server.ts is "no").
      if (cand === "server" && inClient) {
        why ||=
          valueNames.length > 0
            ? "client-graph importer needs a server-reaching value (impure)"
            : "client-graph importer needs a type only server.ts could offer";
        continue;
      }
      const post: string[] = [];
      if (!u.test && fromRole && !otherFeatureAllowed[fromRole]!.includes(surfaceRole(cand)!)) {
        const kind = sourceKindOf(m, u.importer);
        const covered = (deviationSurfaces[kind] ?? []).includes(cand) && (kind !== "domain" || typeOnlyStmt);
        if (!covered) post.push("layer-direction");
      }
      const ok = post.every((p) => pre.includes(p)) && !(u.republished && post.length > 0);
      if (!ok) {
        why ||= `${sourceKindOf(m, u.importer)} cannot use ${cand} cleanly (${post.join(",")})`;
        continue;
      }
      // Prefer the surface the matrix covers outright over one that keeps a finding.
      if (post.length < chosenFindings) {
        chosen = cand;
        chosenFindings = post.length;
      }
      if (post.length === 0) break;
    }
    if (chosen === null) {
      leave(why || "no surface");
      continue;
    }
    if (edgeStatus === "add" && u.fromFeature !== null) {
      const key = `${u.fromFeature}>${u.owner}`;
      if (!added.has(key)) added.set(key, { from: u.fromFeature, to: u.owner });
    }
    decisions.push({
      ...base,
      surface: chosen,
      reason: "",
      edge: u.fromFeature === null || u.test ? null : `${u.fromFeature}>${u.owner}`,
    });
  }
  // One name per surface: a second module exporting the same name stays a deep import.
  const owners = new Map<string, string>();
  // Names already on disk in a surface keep their source.
  for (const file of m.files) {
    const pl = m.place(file);
    if (pl.scope !== "feature" || pl.area !== "surface") continue;
    for (const st of importsOf(file, readSrc(file))) {
      const source = resolveSpec(file, st.specifier, m.files);
      if (!source) continue;
      for (const n of st.names) owners.set(`${pl.feature}/${pl.surface}#${n.local}`, source);
    }
  }
  for (const d of [...decisions].sort((a, b) => (a.target < b.target ? -1 : 1))) {
    if (!d.surface) continue;
    for (const n of d.names) {
      for (const id of new Set([d.to, d.owner])) {
        const key = `${id}/${d.surface}#${n.imported}`;
        const prev = owners.get(key);
        if (prev === undefined) owners.set(key, d.target);
        else if (prev !== d.target) {
          d.reason = `name ${n.imported} already exported by ${id}/${d.surface} from ${prev}`;
          d.surface = null;
          d.edge = null;
        }
      }
    }
  }
  guardLoadCycles(m, decisions);
  const republications = new Map<string, { from: string; to: string; surface: "public" }>();
  for (const d of decisions)
    if (d.surface && d.republished) republications.set(`${d.owner}>${d.to}`, { from: d.owner, to: d.to, surface: "public" });
  const used = new Set(decisions.filter((d) => d.surface).map((d) => d.edge));
  const edgesToAdd = [...added.values()].filter((e) => used.has(`${e.from}>${e.to}`));
  return { model: m, decisions, edgesToAdd, republications: [...republications.values()] };
}

const featureRootOf = (id: string) => {
  const [top, sub] = id.split("/");
  return sub === undefined ? `apps/web/src/features/${top}` : `apps/web/src/features/${top}/features/${sub}`;
};
export const surfaceFile = (id: string, s: Surface) => `${featureRootOf(id)}/${s}.ts`;

/** Tarjan SCCs of a directed graph. */
function sccs(nodes: Iterable<string>, adj: Map<string, Set<string>>): string[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const on = new Set<string>();
  const out: string[][] = [];
  const strong = (v: string) => {
    // Iterative Tarjan to survive deep graphs.
    const work: Array<[string, string[]]> = [[v, [...(adj.get(v) ?? [])]]];
    idx.set(v, index);
    low.set(v, index++);
    stack.push(v);
    on.add(v);
    while (work.length) {
      const [node, rest] = work.at(-1)!;
      if (rest.length) {
        const w = rest.pop()!;
        if (!idx.has(w)) {
          idx.set(w, index);
          low.set(w, index++);
          stack.push(w);
          on.add(w);
          work.push([w, [...(adj.get(w) ?? [])]]);
        } else if (on.has(w)) low.set(node, Math.min(low.get(node)!, idx.get(w)!));
        continue;
      }
      work.pop();
      if (work.length) {
        const parent = work.at(-1)![0];
        low.set(parent, Math.min(low.get(parent)!, low.get(node)!));
      }
      if (low.get(node) === idx.get(node)) {
        const comp: string[] = [];
        let w: string;
        do {
          w = stack.pop()!;
          on.delete(w);
          comp.push(w);
        } while (w !== node);
        if (comp.length > 1) out.push(comp);
      }
    }
  };
  for (const n of nodes) if (!idx.has(n)) strong(n);
  return out;
}

/**
 * A surface is a barrel: it joins every module it re-exports. A converted
 * import must not put a surface on a load-time cycle (the kernel's
 * load-cycle rule counts runtime imports, dynamic ones included, from
 * feature files). Then no cycle grows in any prefix of the commits either.
 */
function guardLoadCycles(m: Model, decisions: Decision[]): void {
  for (let round = 0; ; round += 1) {
    const live = decisions.filter((d) => d.surface && !d.test);
    const converted = new Set(live.map((d) => `${d.importer}\u0000${d.target}\u0000${d.stmt.line}`));
    const adj = new Map<string, Set<string>>();
    const link = (a: string, b: string) => {
      const set = adj.get(a) ?? new Set();
      set.add(b);
      adj.set(a, set);
    };
    for (const e of m.graph.edges) {
      if (e.typeOnly || m.facts(e.from)?.test) continue;
      if (converted.has(`${e.from}\u0000${e.to}\u0000${e.line}`)) continue;
      link(e.from, e.to);
    }
    const surfaceSources = new Map<string, Set<string>>();
    for (const d of live) {
      const own = surfaceFile(d.owner, d.surface!);
      const value = !d.typeOnlyStmt;
      if (value) link(d.importer, own);
      const valueNames = d.names.some((n) => !n.typeOnly && n.kind !== "type") && !d.stmt.declTypeOnly;
      if (!valueNames) continue;
      if (d.republished) {
        const sub = surfaceFile(d.to, d.surface!);
        link(own, sub);
        link(sub, d.target);
      } else link(own, d.target);
    }
    const isFeature = (p: string) => m.place(p).scope === "feature";
    // Kernel load edges start at feature files only; surfaces are feature files.
    for (const [from, tos] of adj) if (!isFeature(from)) adj.delete(from);
    const comps = sccs(adj.keys(), adj);
    const surfaceNodes = new Set(live.flatMap((d) => [surfaceFile(d.owner, d.surface!), surfaceFile(d.to, d.surface!)]));
    // Revert upward (sub -> parent) first, then lateral, cross-feature, downward last.
    const rank = (d: Decision): number => {
      const from = d.fromFeature ?? "";
      if (from.startsWith(`${d.owner}/`)) return 0;
      if (from.split("/")[0] === d.owner.split("/")[0] && !d.owner.startsWith(`${from}/`)) return 1;
      if (d.owner.startsWith(`${from}/`)) return 3;
      return 2;
    };
    let worst: { s: string; edges: Decision[]; score: number } | null = null;
    for (const comp of comps) {
      const inComp = new Set(comp);
      for (const s of comp) {
        if (!surfaceNodes.has(s)) continue;
        const edges = live.filter(
          (d) => inComp.has(d.importer) && !d.typeOnlyStmt && surfaceFile(d.owner, d.surface!) === s,
        );
        if (!edges.length) continue;
        const score = Math.max(...edges.map(rank)) * 1000 + edges.length;
        if (!worst || score < worst.score) worst = { s, edges, score };
      }
    }
    if (!worst) return;
    for (const d of worst.edges) {
      d.reason = `would put ${worst.s.replace("apps/web/src/features/", "")} on a load-time cycle`;
      d.surface = null;
      d.edge = null;
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const p = plan();
  const left = p.decisions.filter((d) => !d.surface);
  const moved = p.decisions.filter((d) => d.surface);
  const count = (xs: Decision[], f: (d: Decision) => string) => {
    const c = new Map<string, number>();
    for (const d of xs) c.set(f(d), (c.get(f(d)) ?? 0) + 1);
    return [...c].sort((a, b) => b[1] - a[1]);
  };
  console.log("convert", moved.length, "leave", left.length);
  console.log("surfaces", count(moved, (d) => `${d.owner}/${d.surface}`));
  console.log("leave reasons", count(left, (d) => d.reason.replace(/edge .*/u, "edge")));
  console.log("edges to add", p.edgesToAdd);
  console.log("republications", p.republications);
  writeFileSync(
    join(REPO, "tmp/phase3a/left.txt"),
    left.map((d) => `${d.importer}:${d.stmt.line} -> ${d.target} [${d.sourceKind}] ${d.reason}`).join("\n") + "\n",
  );
}
