import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WebDiagnostic } from "./diagnostics.ts";
import { placeOf, scopeOf } from "./layout.ts";
import type { LayoutContext } from "./layout.ts";
import { readJson } from "./profile.ts";
import type { EnforcementMode, FeatureMap, WebProfile } from "./profile.ts";
import type { SourceGraph } from "./source-graph.ts";

const invariant = (
  rule: string,
  message: string,
  path?: string,
  line?: number,
): WebDiagnostic => ({
  rule,
  message,
  from: "-",
  to: "-",
  ...(path === undefined ? {} : { path }),
  ...(line === undefined ? {} : { line }),
});

/**
 * Feature map integrity (DoD 2, phase 1 move integrity). Map paths are
 * relative to the module root. A file is covered when it is an entry key
 * (not moved yet) or the target of one (moved); a moved file whose source
 * still exists, an entry pointing at nothing, an owner that disagrees with
 * the target path, and two entries with one target all fail.
 * Strict mode additionally requires every declared non-null target to exist.
 */
export function checkFeatureMap(
  graph: SourceGraph,
  profile: WebProfile,
  map: FeatureMap,
  context: LayoutContext,
  mode: EnforcementMode,
): WebDiagnostic[] {
  const moduleRoot = profile.module.root;
  const local = (path: string): string => path.slice(moduleRoot.length + 1);
  const full = (path: string): string => `${moduleRoot}/${path}`;
  const diagnostics: WebDiagnostic[] = [];
  const entries = Object.entries(map.entries);
  const keys = new Set(entries.map(([key]) => key));
  const targets = new Map<string, string>();
  const features = new Set(profile.features);
  for (const [key, entry] of entries) {
    if (entry.target === null) continue;
    const previous = targets.get(entry.target);
    if (previous !== undefined)
      diagnostics.push(
        invariant(
          "feature-map-duplicate",
          `${key} and ${previous} share the target ${entry.target}`,
        ),
      );
    targets.set(entry.target, key);
  }

  for (const [path, facts] of graph.files) {
    const placement = placeOf(path, context);
    if (
      facts.test ||
      placement.scope === "excluded" ||
      placement.scope === "vendor"
    )
      continue;
    const relative = local(path);
    if (!keys.has(relative) && !targets.has(relative))
      diagnostics.push(
        invariant(
          "feature-map-coverage",
          "production file without an owner in feature-map.json; add an entry whose key and target are this path",
          path,
        ),
      );
  }

  for (const [key, entry] of entries) {
    const keyExists = graph.files.has(full(key));
    const target = entry.target;
    const targetExists = target !== null && graph.files.has(full(target));
    if (!keyExists && !targetExists)
      diagnostics.push(
        invariant(
          "feature-map-stale",
          `entry ${key} -> ${String(target)} names no existing file; update or remove it`,
        ),
      );
    else if (mode === "strict" && target !== null && !targetExists)
      diagnostics.push(
        invariant(
          "feature-map-stale",
          `entry ${key} -> ${target} has no existing target in strict mode; update or complete the move`,
          full(key),
        ),
      );
    if (target !== null && target !== key && keyExists && targetExists)
      diagnostics.push(
        invariant(
          "feature-map-duplicate",
          `both ${key} and its target ${target} exist; a move must not leave a copy`,
        ),
      );
    const feature = entry.feature;
    const knownFeature =
      feature === null ||
      feature === "SPLIT" ||
      feature === "vendor" ||
      features.has(feature) ||
      (feature.startsWith("platform:") &&
        profile.platform.includes(feature.slice("platform:".length)));
    const knownSub =
      entry.sub === null ||
      (feature !== null &&
        (profile.subFeatures[feature] ?? []).includes(entry.sub));
    const knownRouteOwner =
      entry.routeOwner === undefined ||
      entry.routeOwner === null ||
      features.has(entry.routeOwner);
    if (!knownFeature || !knownSub || !knownRouteOwner)
      diagnostics.push(
        invariant(
          "feature-map-entry",
          `entry ${key} names an unknown owner (feature ${String(feature)}, sub ${String(entry.sub)}, routeOwner ${String(entry.routeOwner)})`,
        ),
      );
    if (!targetExists || target === null) continue;
    const placement = placeOf(full(target), context);
    const expected =
      entry.sub === null || feature === null
        ? feature
        : `${feature}/${entry.sub}`;
    if (
      (placement.scope === "feature" || placement.scope === "platform") &&
      scopeOf(placement) !== expected
    )
      diagnostics.push(
        invariant(
          "feature-map-owner",
          `the map assigns ${String(expected)}, the path belongs to ${scopeOf(placement)}`,
          full(target),
        ),
      );
  }
  return diagnostics;
}

export type UseServerSnapshot = Readonly<{
  schema: "reviewrouter.web-use-server-exports.v1";
  exports: readonly string[];
}>;

/**
 * Every exported async function of a `"use server"` module is a callable
 * endpoint. Exports stay async functions, server actions stay in modules,
 * and the multiset of exported names equals the committed snapshot, so a
 * move or a split cannot open or drop an endpoint unnoticed.
 */
export function checkUseServer(
  graph: SourceGraph,
  repoRoot: string,
  snapshotPath: string,
  update: boolean,
  context: LayoutContext,
): WebDiagnostic[] {
  const diagnostics: WebDiagnostic[] = [];
  const names: string[] = [];
  for (const facts of graph.files.values()) {
    if (facts.test) continue;
    if (facts.directive === "use server") {
      const placement = placeOf(facts.path, context);
      if (
        placement.scope !== "feature" ||
        placement.area !== "adapters" ||
        placement.adapterKind !== "actions"
      )
        diagnostics.push(
          invariant(
            "use-server-location",
            'a "use server" module must live under a feature adapters/actions directory',
            facts.path,
          ),
        );
    }
    for (const line of facts.inlineServerActions)
      diagnostics.push(
        invariant(
          "inline-server-action",
          'inline "use server" function; define server actions as exports of a "use server" module under adapters/actions',
          facts.path,
          line,
        ),
      );
    for (const item of facts.serverExports) {
      if (!item.async)
        diagnostics.push(
          invariant(
            "use-server-export",
            `exports ${item.name}, which is not a locally defined async function; a "use server" module exports only server actions`,
            facts.path,
            item.line,
          ),
        );
      names.push(item.name);
    }
  }
  names.sort();
  const absolute = join(repoRoot, snapshotPath);
  if (update) {
    const snapshot: UseServerSnapshot = {
      schema: "reviewrouter.web-use-server-exports.v1",
      exports: names,
    };
    writeFileSync(absolute, `${JSON.stringify(snapshot, null, 2)}\n`);
    return diagnostics;
  }
  if (!existsSync(absolute)) {
    diagnostics.push(
      invariant(
        "use-server-snapshot",
        `missing ${snapshotPath}; create it with --update-use-server-snapshot and review the exported names`,
      ),
    );
    return diagnostics;
  }
  const expected = [...readJson<UseServerSnapshot>(absolute).exports].sort();
  const remaining = [...expected];
  const added: string[] = [];
  for (const name of names) {
    const index = remaining.indexOf(name);
    if (index === -1) added.push(name);
    else remaining.splice(index, 1);
  }
  if (added.length > 0 || remaining.length > 0)
    diagnostics.push(
      invariant(
        "use-server-snapshot",
        `"use server" exports changed (added: ${added.join(", ") || "-"}; removed: ${remaining.join(", ") || "-"}); an intended endpoint change updates ${snapshotPath} with --update-use-server-snapshot`,
      ),
    );
  return diagnostics;
}
