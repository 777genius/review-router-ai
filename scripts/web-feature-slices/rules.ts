import {
  checkFeatureModule,
  isWithin,
} from "@agent-teams/feature-module-standard";
import type {
  FeatureModuleInput,
  ImportRecord,
  RoleRoot,
} from "@agent-teams/feature-module-standard";
import type { WebDiagnostic } from "./diagnostics.ts";
import {
  builtInLayout,
  featureRootOf,
  isTestSupportPath,
  placeOf,
  scopeOf,
} from "./layout.ts";
import type {
  FeaturePlacement,
  LayoutContext,
  Placement,
  SurfaceName,
} from "./layout.ts";
import { featureIds } from "./profile.ts";
import type { WebProfile } from "./profile.ts";
import type { FileFacts, ImportEdge, SourceGraph } from "./source-graph.ts";

/** Who imports, by layer and, for `interface`, by client/server directive. */
type SourceKind =
  | "domain"
  | "application"
  | "adapters-server"
  | "adapters-actions"
  | "adapters-inbound-http"
  | "adapters-outbound-http"
  | "interface-server"
  | "interface-client"
  | "surface";

/** A curated surface of a feature as other features see it. */
type TargetSurface = SurfaceName | "actions";

/**
 * Recorded deviation from FMS :693-695 (plan §4.3, ADR 036): `interface`
 * and `adapters/*` use these curated surfaces of other features over a
 * declared edge, and domain uses `public.ts` for types only. The kernel
 * reports these as `layer-direction`; exactly these are filtered.
 */
const deviationSurfaces: Readonly<
  Partial<Record<SourceKind, readonly TargetSurface[]>>
> = {
  domain: ["public"],
  "adapters-server": ["public", "server", "actions"],
  "adapters-actions": ["public", "server", "actions"],
  "adapters-inbound-http": ["public", "server", "actions"],
  "adapters-outbound-http": ["public"],
  "interface-server": ["public", "ui", "server", "actions"],
  "interface-client": ["public", "ui", "actions"],
};

/** Own-feature edges the kernel admits (one `adapters` role) but the matrix forbids. */
function ownLayerViolation(
  source: SourceKind,
  target: FeaturePlacement,
): string | null {
  const serverAdapter =
    target.area === "adapters" &&
    (target.adapterKind === "server" || target.adapterKind === "inbound-http");
  if (target.area === "surface") {
    // Domain -> own surface is already a kernel layer-direction finding.
    if (source === "surface" || source === "domain") return null;
    if (source === "interface-server") return null;
    if (source === "interface-client")
      return target.surface === "server"
        ? "a client component cannot import its own server.ts"
        : null;
    return "only interface code and other surfaces use the feature's own surfaces";
  }
  if (source.startsWith("adapters-") && target.area === "interface")
    return "adapters cannot import their own interface";
  if (source.startsWith("interface-") && serverAdapter)
    return "interface reaches its own server adapters only through server.ts";
  return null;
}

const serverOnly = (placement: Placement): boolean =>
  placement.scope === "platform" ||
  (placement.scope === "feature" &&
    (placement.surface === "server" ||
      (placement.area === "adapters" &&
        (placement.adapterKind === "server" ||
          placement.adapterKind === "inbound-http"))));

const nextRouteFile =
  /^(?:page|layout|loading|error|not-found|global-error|global-not-found|forbidden|unauthorized|template|default|route|icon\d*|apple-icon\d*|opengraph-image\d*|twitter-image\d*|manifest|robots|sitemap)\.[cm]?[jt]sx?$/u;
const nextStaticFile =
  /^(?:favicon\.ico|(?:icon|apple-icon)\d*\.(?:ico|jpe?g|png|svg)|(?:opengraph|twitter)-image\d*\.(?:jpe?g|png|gif|alt\.txt)|manifest\.(?:json|webmanifest)|robots\.txt|sitemap\.xml|globals\.css|[^/]+\.(?:woff2?|ttf|otf|md|txt))$/u;

type Context = Readonly<{
  graph: SourceGraph;
  profile: WebProfile;
  layout: LayoutContext;
  place: (path: string) => Placement;
}>;

function sourceKindOf(
  placement: Placement,
  facts: FileFacts | undefined,
): SourceKind | null {
  if (placement.scope !== "feature") return null;
  switch (placement.area) {
    case "domain":
    case "application":
      return placement.area;
    case "surface":
      return "surface";
    case "interface":
      return facts?.directive === "use client"
        ? "interface-client"
        : "interface-server";
    case "adapters":
      return placement.adapterKind === null
        ? null
        : `adapters-${placement.adapterKind}`;
    default:
      return null;
  }
}

function targetSurfaceOf(
  placement: Placement,
  facts: FileFacts | undefined,
): TargetSurface | null {
  if (placement.scope !== "feature") return null;
  if (placement.area === "surface") return placement.surface;
  return placement.area === "adapters" &&
    placement.adapterKind === "actions" &&
    facts?.directive === "use server"
    ? "actions"
    : null;
}

function diagnostic(
  context: Context,
  rule: string,
  message: string,
  path: string,
  target?: string,
  line?: number,
): WebDiagnostic {
  return {
    rule,
    message,
    path,
    from: scopeOf(context.place(path)),
    to: target === undefined ? "-" : scopeOf(context.place(target)),
    ...(line === undefined || line === 0 ? {} : { line }),
  };
}

function production(context: Context): FileFacts[] {
  return [...context.graph.files.values()].filter((facts) => {
    const scope = context.place(facts.path).scope;
    return !facts.test && scope !== "excluded";
  });
}

function layoutRules(context: Context): WebDiagnostic[] {
  const out: WebDiagnostic[] = [];
  const layout = context.profile.module;
  for (const facts of production(context)) {
    const placement = context.place(facts.path);
    const name = facts.path.split("/").at(-1) ?? "";
    if (placement.scope === "legacy")
      out.push(
        diagnostic(
          context,
          "outside-allowed-root",
          "production code outside features, composition, platform, app and vendor",
          facts.path,
        ),
      );
    if (placement.scope === "platform" && !placement.declared)
      out.push(
        diagnostic(
          context,
          "outside-allowed-root",
          `platform capability ${placement.capability} is not declared in the profile`,
          facts.path,
        ),
      );
    if (
      placement.scope === "app" &&
      !nextRouteFile.test(name) &&
      !nextStaticFile.test(name)
    )
      out.push(
        diagnostic(
          context,
          "app-non-next-file",
          "app/ holds only Next.js convention files; move the code into its feature",
          facts.path,
        ),
      );
    if (placement.scope !== "feature") continue;
    if (placement.area === "adapters" && placement.adapterKind === null)
      out.push(
        diagnostic(
          context,
          "adapters-kind",
          `adapters are grouped by ${builtInLayout.adapterKinds.join(", ")}`,
          facts.path,
        ),
      );
    if (placement.area === "surface") {
      for (const line of facts.exportAll)
        out.push(
          diagnostic(
            context,
            "surface-content",
            "a curated surface re-exports named symbols, never export *",
            facts.path,
            undefined,
            line,
          ),
        );
      for (const line of facts.ownStatements)
        out.push(
          diagnostic(
            context,
            "surface-content",
            "a curated surface holds only `export { ... } from` re-exports",
            facts.path,
            undefined,
            line,
          ),
        );
    }
  }
  for (const directory of context.graph.emptyDirectories)
    if (
      [layout.featuresRoot, layout.compositionRoot, layout.platformRoot].some(
        (root) => isWithin(directory, root),
      )
    )
      out.push({
        rule: "empty-directory",
        message: "empty directories are ceremonial scaffolding",
        path: directory,
        from: "-",
        to: "-",
      });
  for (const item of context.graph.unresolved)
    if (
      !context.graph.files.get(item.from)?.test &&
      context.place(item.from).scope !== "excluded"
    )
      out.push(
        diagnostic(
          context,
          "unresolved-import",
          `cannot resolve ${item.specifier}`,
          item.from,
          undefined,
          item.line,
        ),
      );
  return out;
}

/** Kernel input from the profile and the oxc graph (no on-disk runner: tests are colocated, `@/` is an alias). */
function kernelInput(context: Context): FeatureModuleInput {
  const { profile, graph } = context;
  const layout = profile.module;
  const ids = featureIds(profile);
  const roots = ids.map((id) => featureRootOf(id, layout));
  const roleRoots: RoleRoot[] = roots.flatMap((root) =>
    Object.entries(builtInLayout.roles).map(([entry, role]) => ({
      root: `${root}/${entry}`,
      role,
    })),
  );
  const all = [...graph.files.values()];
  const featureFiles = all.filter(
    (facts) => !facts.test && isWithin(facts.path, layout.featuresRoot),
  );
  const publicSurfaces = featureFiles
    .filter(
      (facts) => targetSurfaceOf(context.place(facts.path), facts) !== null,
    )
    .map((facts) => facts.path);
  const imports: ImportRecord[] = graph.edges.map((edge) => ({
    from: edge.from,
    to: edge.to,
    mode: edge.typeOnly ? "type-only" : "runtime",
    line: edge.line,
    ...(edge.reexport ? { reexport: true } : {}),
  }));
  return {
    featuresRoots: [layout.featuresRoot],
    featureRoots: roots,
    files: [
      ...featureFiles.map((facts) => facts.path),
      ...all
        .filter(
          (facts) =>
            !facts.test && isWithin(facts.path, layout.compositionRoot),
        )
        .map((facts) => facts.path),
    ],
    emptyDirectories: graph.emptyDirectories.filter((path) =>
      isWithin(path, layout.featuresRoot),
    ),
    roleRoots,
    testFiles: all.filter((facts) => facts.test).map((facts) => facts.path),
    surfaces: {
      public: publicSurfaces,
      testing: all
        .filter(
          (facts) =>
            isWithin(facts.path, layout.featuresRoot) &&
            isTestSupportPath(facts.path),
        )
        .map((facts) => facts.path),
    },
    moduleComposition: all
      .filter(
        (facts) => !facts.test && isWithin(facts.path, layout.compositionRoot),
      )
      .map((facts) => facts.path),
    imports,
    useEdges: profile.useEdges,
    republications: profile.republications,
  };
}

/** Records whose kernel `layer-direction` finding the recorded deviation covers. */
function deviationCovered(context: Context): Set<string> {
  const declared = new Set(
    context.profile.useEdges.map((edge) => `${edge.from}\u0000${edge.to}`),
  );
  const covered = new Set<string>();
  for (const edge of context.graph.edges) {
    const facts = context.graph.files.get(edge.from);
    if (facts === undefined || facts.test) continue;
    const [from, to] = [context.place(edge.from), context.place(edge.to)];
    if (
      from.scope !== "feature" ||
      to.scope !== "feature" ||
      from.feature === to.feature
    )
      continue;
    const source = sourceKindOf(from, facts);
    const surface = targetSurfaceOf(to, context.graph.files.get(edge.to));
    if (source === null || surface === null) continue;
    if (!(deviationSurfaces[source] ?? []).includes(surface)) continue;
    if (source === "domain" && !edge.typeOnly) continue;
    if (!declared.has(`${from.feature}\u0000${to.feature}`)) continue;
    covered.add(`${edge.from} -> ${edge.to}:\u0000${edge.line}`);
  }
  return covered;
}

function kernelRules(context: Context): WebDiagnostic[] {
  const report = checkFeatureModule(kernelInput(context));
  const covered = deviationCovered(context);
  const scopeOfToken = (token: string): string =>
    token.startsWith(`${context.profile.module.root}/`)
      ? scopeOf(context.place(token))
      : token;
  return report.diagnostics
    .filter((item) => {
      if (item.code !== "layer-direction") return true;
      const arrow = item.message.slice(0, item.message.indexOf(":") + 1);
      return !covered.has(`${arrow}\u0000${String(item.line ?? 0)}`);
    })
    .map((item) => {
      const arrow = /^(\S+) -> (\S+?):/u.exec(item.message);
      const prefix = item.path === undefined ? "" : `${item.path}: `;
      return {
        rule: `fms/${item.code}`,
        message:
          prefix !== "" && item.message.startsWith(prefix)
            ? item.message.slice(prefix.length)
            : item.message,
        severity: item.severity,
        from:
          arrow?.[1] !== undefined
            ? scopeOfToken(arrow[1])
            : item.path === undefined
              ? "-"
              : scopeOfToken(item.path),
        to: arrow?.[2] !== undefined ? scopeOfToken(arrow[2]) : "-",
        ...(item.path === undefined ? {} : { path: item.path }),
        ...(item.line === undefined ? {} : { line: item.line }),
      };
    });
}

function edgeRules(context: Context): WebDiagnostic[] {
  const out: WebDiagnostic[] = [];
  for (const edge of context.graph.edges) {
    const facts = context.graph.files.get(edge.from);
    const target = context.graph.files.get(edge.to);
    if (facts === undefined || facts.test) continue;
    const [from, to] = [context.place(edge.from), context.place(edge.to)];
    const report = (rule: string, message: string): void => {
      out.push(
        diagnostic(context, rule, message, edge.from, edge.to, edge.line),
      );
    };
    if (from.scope === "excluded") continue;
    if (target?.test)
      report(
        "production-imports-test",
        `production code imports test code ${edge.to}`,
      );
    const moduleLevel =
      to.scope === "app" ||
      to.scope === "composition" ||
      to.scope === "legacy" ||
      to.scope === "root";
    if (from.scope === "feature") {
      if (moduleLevel)
        report(
          "module-direction",
          `a feature cannot import ${to.scope} code (${edge.to})`,
        );
      if (to.scope !== "feature") continue;
      if (from.feature === to.feature) {
        const source = sourceKindOf(from, facts);
        const problem = source === null ? null : ownLayerViolation(source, to);
        if (problem !== null) report("own-layer", `${problem} (${edge.to})`);
      } else if (from.area === "surface") {
        const republication =
          edge.reexport &&
          to.area === "surface" &&
          to.surface === from.surface &&
          to.feature.startsWith(`${from.feature}/`);
        if (!republication)
          report(
            "surface-foreign",
            `a surface re-exports its own feature or the same surface of a direct sub-feature, not ${edge.to}`,
          );
      }
    } else if (from.scope === "app") {
      const featureSurface =
        to.scope === "feature" &&
        (to.area === "surface" ||
          (to.area === "adapters" &&
            to.adapterKind === "actions" &&
            target?.directive === "use server"));
      const composition = to.scope === "composition";
      const publicAsset =
        to.scope === "excluded" &&
        isWithin(edge.to, context.profile.module.root + "/public");
      if (!featureSurface && !composition && !publicAsset)
        report(
          "app-import-boundary",
          "a Next.js route may import only feature surfaces, server actions, composition or public assets: " + edge.to,
        );
    } else if (from.scope === "platform") {
      if (moduleLevel || to.scope === "feature")
        report(
          "module-direction",
          `platform primitives cannot import ${to.scope} code (${edge.to})`,
        );
    } else if (from.scope === "composition") {
      if (to.scope === "app" || to.scope === "legacy" || to.scope === "root")
        report(
          "module-direction",
          `composition cannot import ${to.scope} code (${edge.to})`,
        );
    } else if (from.scope === "vendor" && to.scope !== "vendor") {
      report(
        "module-direction",
        `vendored code cannot import product code (${edge.to})`,
      );
    }
  }
  return out;
}

/**
 * The runtime import closure of every `"use client"` file, cut at `"use
 * server"` modules (they become references), must not reach server-only
 * code: `adapters/server`, `adapters/inbound-http`, `server.ts`, `platform/*`.
 * One finding per leaking edge, with one client entry as evidence.
 */
function clientClosure(context: Context): WebDiagnostic[] {
  const runtime = new Map<string, ImportEdge[]>();
  for (const edge of context.graph.edges) {
    if (edge.typeOnly) continue;
    const outgoing = runtime.get(edge.from);
    if (outgoing === undefined) runtime.set(edge.from, [edge]);
    else outgoing.push(edge);
  }
  const leaks = new Map<string, WebDiagnostic>();
  for (const root of production(context).filter(
    (facts) => facts.directive === "use client",
  )) {
    if (serverOnly(context.place(root.path))) {
      leaks.set(
        `${root.path}\u0000`,
        diagnostic(
          context,
          "client-closure",
          '"use client" in a server-only location',
          root.path,
        ),
      );
      continue;
    }
    const parent = new Map<string, string>([[root.path, ""]]);
    const queue = [root.path];
    while (queue.length > 0) {
      const current = queue.shift() ?? "";
      if (
        current !== root.path &&
        context.graph.files.get(current)?.directive === "use server"
      )
        continue;
      for (const edge of runtime.get(current) ?? []) {
        if (!serverOnly(context.place(edge.to))) {
          if (parent.has(edge.to)) continue;
          parent.set(edge.to, current);
          queue.push(edge.to);
          continue;
        }
        const key = `${edge.from}\u0000${edge.to}`;
        if (leaks.has(key)) continue;
        const chain: string[] = [edge.to];
        for (let step = current; step !== ""; step = parent.get(step) ?? "")
          chain.unshift(step);
        leaks.set(
          key,
          diagnostic(
            context,
            "client-closure",
            `client bundle reaches server-only ${edge.to}: ${chain.join(" -> ")}`,
            edge.from,
            edge.to,
            edge.line,
          ),
        );
      }
    }
  }
  return [...leaks.values()];
}

/** Target-layout boundaries: enforced in strict mode, ratcheted in ratchet mode. */
export function checkBoundaries(
  graph: SourceGraph,
  profile: WebProfile,
  layout: LayoutContext,
): WebDiagnostic[] {
  const cache = new Map<string, Placement>();
  const place = (path: string): Placement => {
    let placement = cache.get(path);
    if (placement === undefined) {
      placement = placeOf(path, layout);
      cache.set(path, placement);
    }
    return placement;
  };
  const context: Context = { graph, profile, layout, place };
  return [
    ...layoutRules(context),
    ...kernelRules(context),
    ...edgeRules(context),
    ...clientClosure(context),
  ];
}
