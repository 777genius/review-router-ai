import { isWithin } from "@agent-teams/feature-module-standard";
import type { LayerRole } from "@agent-teams/feature-module-standard";

export type SurfaceName = "public" | "ui" | "server";
export type AdapterKind =
  | "server"
  | "actions"
  | "inbound-http"
  | "outbound-http";
export type FeatureArea =
  | "domain"
  | "application"
  | "adapters"
  | "interface"
  | "surface"
  | "unmapped";

/**
 * The feature layout this checker implements (plan 2026-12-03 §4.1/§4.3). The
 * profile declares the same mapping; `validateProfile` rejects any drift, so
 * the profile stays the reviewable authority and the code its one reader.
 * FMS has no `interface` role: it maps to `adapters` (recorded deviation).
 */
export const builtInLayout = {
  roles: {
    domain: "domain",
    application: "application",
    adapters: "adapters",
    interface: "adapters",
    "public.ts": "application",
    "ui.ts": "adapters",
    "server.ts": "adapters",
  },
  adapterKinds: ["server", "actions", "inbound-http", "outbound-http"],
  surfaces: { "public.ts": "public", "ui.ts": "ui", "server.ts": "server" },
} as const satisfies {
  roles: Readonly<Record<string, LayerRole>>;
  adapterKinds: readonly AdapterKind[];
  surfaces: Readonly<Record<string, SurfaceName>>;
};

const layerDirectories = new Set([
  "domain",
  "application",
  "adapters",
  "interface",
]);

export type ModuleLayout = Readonly<{
  root: string;
  featuresRoot: string;
  compositionRoot: string;
  platformRoot: string;
  applicationRoot: string;
  rootFiles: readonly string[];
  excluded: readonly string[];
}>;

export type FeaturePlacement = Readonly<{
  scope: "feature";
  /** FMS identity: `account-gateway` or `account-gateway/personal`. */
  feature: string;
  area: FeatureArea;
  adapterKind: AdapterKind | null;
  surface: SurfaceName | null;
}>;

export type Placement =
  | FeaturePlacement
  | Readonly<{ scope: "platform"; capability: string; declared: boolean }>
  | Readonly<{
      scope: "composition" | "app" | "vendor" | "root" | "excluded" | "legacy";
    }>;

export type LayoutContext = Readonly<{
  layout: ModuleLayout;
  vendorRoot: string;
  subFeatures: Readonly<Record<string, readonly string[]>>;
  platform: readonly string[];
}>;

/** Where a repository-relative path sits in the target layout. */
export function placeOf(path: string, context: LayoutContext): Placement {
  const { layout } = context;
  if (isWithin(path, context.vendorRoot)) return { scope: "vendor" };
  if (layout.excluded.some((root) => isWithin(path, root)))
    return { scope: "excluded" };
  if (layout.rootFiles.includes(path)) return { scope: "root" };
  if (isWithin(path, layout.applicationRoot)) return { scope: "app" };
  if (isWithin(path, layout.compositionRoot)) return { scope: "composition" };
  if (isWithin(path, layout.platformRoot)) {
    const capability =
      path.slice(layout.platformRoot.length + 1).split("/")[0] ?? "";
    return {
      scope: "platform",
      capability,
      declared: context.platform.includes(capability),
    };
  }
  if (!isWithin(path, layout.featuresRoot) || path === layout.featuresRoot)
    return { scope: "legacy" };
  const parts = path.slice(layout.featuresRoot.length + 1).split("/");
  const top = parts[0] ?? "";
  let feature = top;
  let rest = parts.slice(1);
  const sub = rest[1];
  if (
    rest[0] === "features" &&
    sub !== undefined &&
    rest.length > 2 &&
    (context.subFeatures[top] ?? []).includes(sub)
  ) {
    feature = `${top}/${sub}`;
    rest = rest.slice(2);
  }
  const head = rest[0] ?? "";
  const surface =
    rest.length === 1 && Object.hasOwn(builtInLayout.surfaces, head)
      ? builtInLayout.surfaces[head as keyof typeof builtInLayout.surfaces]
      : null;
  if (surface !== null)
    return {
      scope: "feature",
      feature,
      area: "surface",
      adapterKind: null,
      surface,
    };
  if (rest.length < 2 || !layerDirectories.has(head))
    return {
      scope: "feature",
      feature,
      area: "unmapped",
      adapterKind: null,
      surface: null,
    };
  const kind = rest[1] ?? "";
  const adapterKind =
    head === "adapters" &&
    rest.length > 2 &&
    (builtInLayout.adapterKinds as readonly string[]).includes(kind)
      ? (kind as AdapterKind)
      : null;
  return {
    scope: "feature",
    feature,
    area: head as FeatureArea,
    adapterKind,
    surface: null,
  };
}

/** Ratchet and report identity of a placement. */
export function scopeOf(placement: Placement): string {
  if (placement.scope === "feature") return placement.feature;
  if (placement.scope === "platform") return `platform:${placement.capability}`;
  return placement.scope;
}

/** Test code by the conventions of `eslint.config.mjs` (83 §4). */
export function isTestPath(path: string): boolean {
  return (
    /\.(?:test|spec)\.[^/]+$/u.test(path) ||
    /\.test-[^/]+$/u.test(path) ||
    /(?:^|\/)(?:tests|test-support)\//u.test(path)
  );
}

/** Test helpers other features may reuse; real suites are never surfaces. */
export function isTestSupportPath(path: string): boolean {
  return isTestPath(path) && !/\.(?:test|spec)\.[^/]+$/u.test(path);
}

export function isCodePath(path: string): boolean {
  return /\.[cm]?[jt]sx?$/u.test(path);
}

export function featureRootOf(feature: string, layout: ModuleLayout): string {
  const [top, sub] = feature.split("/");
  return sub === undefined
    ? `${layout.featuresRoot}/${top}`
    : `${layout.featuresRoot}/${top}/features/${sub}`;
}

export function topFeatureOf(feature: string): string {
  return feature.split("/")[0] ?? feature;
}
