import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { STANDARD, findCycles } from "@agent-teams/feature-module-standard";
import type {
  Edge,
  Republication,
  UseEdge,
} from "@agent-teams/feature-module-standard";
import { builtInLayout, topFeatureOf } from "./layout.ts";
import type { LayoutContext, ModuleLayout } from "./layout.ts";
import type { WebDiagnostic } from "./diagnostics.ts";

export type EnforcementMode = "transition" | "ratchet" | "strict";
export const enforcementModes: readonly EnforcementMode[] = [
  "transition",
  "ratchet",
  "strict",
];

export type WebProfile = Readonly<{
  standards: Readonly<{
    featureModuleStandard: Readonly<{
      id: string;
      version: string;
      digest: string;
    }>;
  }>;
  packages: Readonly<Record<string, string>>;
  module: ModuleLayout & Readonly<{ vendorRoot: string }>;
  layout: Readonly<{
    roles: Readonly<Record<string, string>>;
    adapterKinds: readonly string[];
    surfaces: Readonly<Record<string, string>>;
  }>;
  features: readonly string[];
  subFeatures: Readonly<Record<string, readonly string[]>>;
  platform: readonly string[];
  useEdges: readonly UseEdge[];
  republications: readonly Republication[];
  enforcement: Readonly<{
    mode: EnforcementMode;
    featureMap: string;
    baseline: string;
    useServerSnapshot: string;
  }>;
}>;

export type FeatureMapEntry = Readonly<{
  feature: string | null;
  sub: string | null;
  kind: string;
  target: string | null;
  routeOwner?: string | null;
}>;

export type FeatureMap = Readonly<{
  features: readonly Readonly<{ name: string; order: number }>[];
  platform: readonly string[];
  subFeatures: Readonly<Record<string, readonly string[]>>;
  entries: Readonly<Record<string, FeatureMapEntry>>;
}>;

export const kernelPackage = "@agent-teams/feature-module-standard";

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

export function layoutContext(profile: WebProfile): LayoutContext {
  return {
    layout: profile.module,
    vendorRoot: profile.module.vendorRoot,
    subFeatures: profile.subFeatures,
    platform: profile.platform,
  };
}

/** Every feature identity, parents first: `a`, `a/b`. */
export function featureIds(profile: WebProfile): readonly string[] {
  return profile.features.flatMap((name) => [
    name,
    ...(profile.subFeatures[name] ?? []).map((sub) => `${name}/${sub}`),
  ]);
}

const canonical = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(canonical)
    : value !== null && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([key, item]) => [key, canonical(item)]),
        )
      : value;

const sameJson = (left: unknown, right: unknown): boolean =>
  JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));

const sortedSubFeatures = (
  value: Readonly<Record<string, readonly string[]>>,
): Record<string, string[]> =>
  Object.fromEntries(
    Object.entries(value).map(([parent, subs]) => [parent, [...subs].sort()]),
  );

function installedKernelVersion(): string {
  const require = createRequire(import.meta.url);
  return readJson<{ version: string }>(
    require.resolve(`${kernelPackage}/package.json`),
  ).version;
}

/**
 * Profile and feature map must describe one module: same features,
 * sub-features and platform capabilities, a declared graph that is acyclic
 * outside upward edges, and every top-level edge pointing down the map order.
 */
export function validateProfile(
  profile: WebProfile,
  map: FeatureMap,
): WebDiagnostic[] {
  const problems: string[] = [];
  const fms = profile.standards.featureModuleStandard;
  if (
    fms.id !== STANDARD.id ||
    fms.version !== STANDARD.version ||
    fms.digest !== STANDARD.digest
  )
    problems.push(
      `profile pins ${fms.id} ${fms.version} ${fms.digest}, the installed kernel implements ${STANDARD.id} ${STANDARD.version} ${STANDARD.digest}`,
    );
  const pinned = profile.packages[kernelPackage];
  const installed = installedKernelVersion();
  if (pinned !== installed)
    problems.push(
      `profile pins ${kernelPackage}@${String(pinned)}, installed ${installed}`,
    );
  if (!sameJson(profile.layout, builtInLayout))
    problems.push(
      "profile layout (roles, adapterKinds, surfaces) differs from the layout the checker implements",
    );
  if (!enforcementModes.includes(profile.enforcement.mode))
    problems.push(
      `unknown enforcement mode ${String(profile.enforcement.mode)}`,
    );
  const ids = featureIds(profile);
  const known = new Set(ids);
  if (known.size !== ids.length) problems.push("duplicate feature identity");
  for (const name of [...ids, ...profile.platform])
    if (
      !/^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?$/u.test(name)
    )
      problems.push(`invalid feature or capability name ${name}`);
  for (const parent of Object.keys(profile.subFeatures))
    if (!profile.features.includes(parent))
      problems.push(`sub-features declared for unknown feature ${parent}`);

  const mapNames = map.features.map((feature) => feature.name).sort();
  if (!sameJson(mapNames, [...profile.features].sort()))
    problems.push("feature-map features differ from profile features");
  if (
    !sameJson(
      sortedSubFeatures(map.subFeatures),
      sortedSubFeatures(profile.subFeatures),
    )
  )
    problems.push("feature-map subFeatures differ from profile subFeatures");
  if (!sameJson([...map.platform].sort(), [...profile.platform].sort()))
    problems.push("feature-map platform differs from profile platform");

  const order = new Map(
    map.features.map((feature) => [feature.name, feature.order]),
  );
  const seen = new Set<string>();
  const cycleGraph: Edge[] = [];
  for (const { from, to } of profile.useEdges) {
    const key = `${from} -> ${to}`;
    if (seen.has(key)) problems.push(`duplicate use edge ${key}`);
    seen.add(key);
    if (!known.has(from) || !known.has(to) || from === to) {
      problems.push(`use edge ${key} names an unknown feature or itself`);
      continue;
    }
    if (!from.startsWith(`${to}/`)) cycleGraph.push([from, to]);
    const [top, targetTop] = [topFeatureOf(from), topFeatureOf(to)];
    if (
      top !== targetTop &&
      (order.get(top) ?? -1) <= (order.get(targetTop) ?? -1)
    )
      problems.push(
        `use edge ${key} points up the feature-map order (${String(order.get(top))} -> ${String(order.get(targetTop))})`,
      );
  }
  for (const cycle of findCycles(cycleGraph))
    problems.push(`declared use edges form a cycle: ${cycle.join(" -> ")}`);
  for (const { from, to } of profile.republications)
    if (!known.has(to) || to.split("/").slice(0, -1).join("/") !== from)
      problems.push(
        `republication ${from} -> ${to} is not from a direct sub-feature`,
      );

  return problems.map((message) => ({
    rule: "profile",
    message,
    from: "-",
    to: "-",
  }));
}

export function loadProfile(repoRoot: string, profilePath: string): WebProfile {
  return readJson<WebProfile>(join(repoRoot, profilePath));
}
