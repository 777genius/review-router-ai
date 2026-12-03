// Phase 3a analysis: every cross-scope import into feature internals, with a
// surface decision or a reason to leave it. `node tmp/phase3a/analyze.ts`.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildModel, exportKind, importsOf, readSrc, REPO, resolveSpec } from "./model.ts";
import type { ExportKind, ImportStmt, Model } from "./model.ts";
import type { FeaturePlacement, Placement } from "../../scripts/web-feature-slices/layout.ts";

export type Surface = "public" | "ui" | "server";

export type Use = {
  stmt: ImportStmt;
  importer: string;
  target: string;
  /** Feature identity of the importer, or app/composition/root/platform. */
  from: string;
  fromFeature: string | null;
  test: boolean;
  /** Feature identity of the target module. */
  to: string;
  /** Feature whose surface the importer uses (parent for hidden sub-features). */
  owner: string;
  republished: boolean;
  sourceKind: string;
};

const topOf = (id: string) => id.split("/")[0]!;
const parentOf = (id: string) => (id.includes("/") ? id.split("/").slice(0, -1).join("/") : null);

export function sourceKindOf(m: Model, path: string): string {
  const pl = m.place(path);
  if (pl.scope !== "feature") return pl.scope;
  const f = m.facts(path);
  switch (pl.area) {
    case "domain":
    case "application":
      return pl.area;
    case "surface":
      return "surface";
    case "interface":
      return f?.directive === "use client" ? "interface-client" : "interface-server";
    case "adapters":
      return pl.adapterKind === null ? "adapters-unknown" : `adapters-${pl.adapterKind}`;
    default:
      return "unmapped";
  }
}

const curated = (pl: Placement) =>
  pl.scope === "feature" && (pl.area === "surface" || (pl.area === "adapters" && pl.adapterKind === "actions"));

export function collectUses(m: Model): { uses: Use[]; mocks: ImportStmt[] } {
  const uses: Use[] = [];
  const mocks: ImportStmt[] = [];
  for (const [path, facts] of m.graph.files) {
    if (!/\.[cm]?[jt]sx?$/u.test(path)) continue;
    const pf = m.place(path);
    if (pf.scope === "excluded" || pf.scope === "vendor") continue;
    for (const stmt of importsOf(path, readSrc(path))) {
      const target = resolveSpec(path, stmt.specifier, m.files);
      if (!target) continue;
      if (stmt.kind === "mock") {
        mocks.push(stmt);
        continue;
      }
      const pt = m.place(target);
      if (pt.scope !== "feature" || curated(pt)) continue;
      const fromFeature = pf.scope === "feature" ? pf.feature : null;
      if (fromFeature === pt.feature) continue;
      const parent = parentOf(pt.feature);
      const visible =
        parent === null || (fromFeature !== null && (fromFeature === parent || fromFeature.startsWith(`${parent}/`)));
      // Hidden sub-feature: through the parent's republication.
      const owner = visible ? pt.feature : parent!;
      uses.push({
        stmt,
        importer: path,
        target,
        from: fromFeature ?? pf.scope,
        fromFeature,
        test: facts.test,
        to: pt.feature,
        owner,
        republished: owner !== pt.feature,
        sourceKind: facts.test ? "test" : sourceKindOf(m, path),
      });
    }
  }
  return { uses, mocks };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const m = buildModel();
  const { uses, mocks } = collectUses(m);
  const by = (f: (u: Use) => string) => {
    const c = new Map<string, number>();
    for (const u of uses) c.set(f(u), (c.get(f(u)) ?? 0) + 1);
    return [...c].sort((a, b) => b[1] - a[1]);
  };
  console.log("uses", uses.length);
  console.log("by kind", by((u) => u.stmt.kind));
  console.log("by sourceKind", by((u) => u.sourceKind));
  console.log("by from-scope", by((u) => (u.fromFeature ? "feature" : u.from)));
  console.log("default/namespace/side", uses.filter((u) => u.stmt.hasDefault || u.stmt.hasNamespace || u.stmt.sideEffect).map((u) => `${u.importer}:${u.stmt.line} ${u.stmt.kind} ${u.stmt.specifier}`));
  console.log("republished", uses.filter((u) => u.republished).map((u) => `${u.importer}:${u.stmt.line} -> ${u.target}`));
  console.log("mocks", mocks.length);
  writeFileSync(join(REPO, "tmp/phase3a/uses.json"), JSON.stringify(uses.map((u) => ({ ...u, stmt: { ...u.stmt } })), null, 1));
}
