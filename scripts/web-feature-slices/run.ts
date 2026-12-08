import { join } from "node:path";
import { checkFeatureModule } from "@agent-teams/feature-module-standard";
import { conformanceCases } from "@agent-teams/feature-module-standard/fixtures";
import { formatDiagnostic, sortDiagnostics } from "./diagnostics.ts";
import type { WebDiagnostic } from "./diagnostics.ts";
import { checkFeatureMap, checkUseServer } from "./invariants.ts";
import {
  layoutContext,
  loadProfile,
  readJson,
  validateProfile,
} from "./profile.ts";
import type { EnforcementMode, FeatureMap } from "./profile.ts";
import {
  compareWithBaseline,
  countBoundaries,
  formatDelta,
  keyOf,
  readBaseline,
  writeBaseline,
} from "./ratchet.ts";
import { checkBoundaries } from "./rules.ts";
import { buildSourceGraph } from "./source-graph.ts";

export const defaultProfilePath =
  "apps/web/architecture/consumer-module-profile.json";

export type WebCheckOptions = Readonly<{
  repoRoot: string;
  profilePath?: string;
  /** Overrides `enforcement.mode` of the profile. */
  mode?: EnforcementMode;
  writeBaseline?: boolean;
  updateUseServerSnapshot?: boolean;
}>;

export type WebCheckReport = Readonly<{
  mode: EnforcementMode;
  /** Profile, feature map, `"use server"` and kernel conformance: blocking in every mode. */
  invariants: readonly WebDiagnostic[];
  /** Target-layout boundaries; computed in ratchet and strict mode. */
  boundaries: readonly WebDiagnostic[];
  failures: readonly string[];
  ok: boolean;
}>;

const isError = (item: WebDiagnostic): boolean => item.severity !== "warning";

/** The pinned kernel must reproduce the shared FMS conformance fixtures. */
function kernelConformance(): WebDiagnostic[] {
  const failures: WebDiagnostic[] = [];
  for (const test of conformanceCases) {
    const result = checkFeatureModule(test.input);
    const codes = result.diagnostics.map((item) => item.code).sort();
    if (
      result.ok !== test.ok ||
      JSON.stringify(codes) !== JSON.stringify([...test.expect].sort())
    )
      failures.push({
        rule: "fms-conformance",
        message: `kernel disagrees with shared case ${test.id}: ${codes.join(", ")}`,
        from: "-",
        to: "-",
      });
  }
  return failures;
}

export function runWebFeatureSlicesCheck(
  options: WebCheckOptions,
): WebCheckReport {
  const { repoRoot } = options;
  const profile = loadProfile(
    repoRoot,
    options.profilePath ?? defaultProfilePath,
  );
  const map = readJson<FeatureMap>(
    join(repoRoot, profile.enforcement.featureMap),
  );
  const mode = options.mode ?? profile.enforcement.mode;
  const layout = layoutContext(profile);
  const graph = buildSourceGraph(repoRoot, profile.module.root);
  const invariants = sortDiagnostics([
    ...kernelConformance(),
    ...validateProfile(profile, map),
    ...checkFeatureMap(graph, profile, map, layout, mode),
    ...checkUseServer(
      graph,
      repoRoot,
      profile.enforcement.useServerSnapshot,
      options.updateUseServerSnapshot === true,
      layout,
    ),
  ]);
  const failures = invariants.filter(isError).map(formatDiagnostic);
  const boundaries =
    mode === "transition"
      ? []
      : sortDiagnostics(checkBoundaries(graph, profile, layout));
  if (mode === "strict") {
    failures.push(...boundaries.filter(isError).map(formatDiagnostic));
  } else if (mode === "ratchet") {
    const current = countBoundaries(boundaries);
    const baselinePath = profile.enforcement.baseline;
    const baseline = readBaseline(repoRoot, baselinePath);
    if (options.writeBaseline === true) {
      for (const refused of writeBaseline(
        repoRoot,
        baselinePath,
        current,
        baseline,
      ))
        failures.push(
          `[ratchet] refusing to raise ${baselinePath}: ${formatDelta(refused)}`,
        );
    } else if (baseline === undefined) {
      failures.push(
        `[ratchet] missing ${baselinePath}; record it with --write-baseline`,
      );
    } else {
      const { regressions, stale } = compareWithBaseline(current, baseline);
      for (const regression of regressions) {
        failures.push(`[ratchet] above baseline: ${formatDelta(regression)}`);
        for (const item of boundaries)
          if (keyOf(item) === keyOf(regression.entry))
            failures.push(`  ${formatDiagnostic(item)}`);
      }
      for (const item of stale)
        failures.push(
          `[ratchet] below baseline, lower ${baselinePath} with --write-baseline: ${formatDelta(item)}`,
        );
    }
  }
  return { mode, invariants, boundaries, failures, ok: failures.length === 0 };
}
