import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WebDiagnostic } from "./diagnostics.ts";
import { readJson } from "./profile.ts";

export type BaselineEntry = Readonly<{
  rule: string;
  from: string;
  to: string;
  count: number;
}>;

export type Baseline = Readonly<{
  schema: "reviewrouter.web-boundaries-baseline.v1";
  entries: readonly BaselineEntry[];
}>;

export const keyOf = (
  entry: Pick<BaselineEntry, "rule" | "from" | "to">,
): string => `${entry.rule} ${entry.from} -> ${entry.to}`;

/** Counts per (rule, source scope, target scope); paths are not part of the key. */
export function countBoundaries(
  diagnostics: readonly WebDiagnostic[],
): BaselineEntry[] {
  const counts = new Map<string, BaselineEntry>();
  for (const item of diagnostics) {
    if (item.severity === "warning") continue;
    const key = keyOf(item);
    const previous = counts.get(key);
    counts.set(key, {
      rule: item.rule,
      from: item.from,
      to: item.to,
      count: (previous?.count ?? 0) + 1,
    });
  }
  return [...counts.values()].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1));
}

export type RatchetDelta = Readonly<{
  entry: BaselineEntry;
  actual: number;
  allowed: number;
}>;

export type RatchetResult = Readonly<{
  /** Keys above their baseline count or absent from it. */
  regressions: readonly RatchetDelta[];
  /** Keys below their baseline count: the baseline must be lowered. */
  stale: readonly RatchetDelta[];
}>;

export const formatDelta = (delta: RatchetDelta): string =>
  `${keyOf(delta.entry)}: ${delta.actual} (baseline ${delta.allowed})`;

export function compareWithBaseline(
  current: readonly BaselineEntry[],
  baseline: Baseline,
): RatchetResult {
  const allowed = new Map(
    baseline.entries.map((entry) => [keyOf(entry), entry.count]),
  );
  const seen = new Map(current.map((entry) => [keyOf(entry), entry.count]));
  const regressions = current
    .map((entry) => ({
      entry,
      actual: entry.count,
      allowed: allowed.get(keyOf(entry)) ?? 0,
    }))
    .filter((delta) => delta.actual > delta.allowed);
  const stale = baseline.entries
    .map((entry) => ({
      entry,
      actual: seen.get(keyOf(entry)) ?? 0,
      allowed: entry.count,
    }))
    .filter((delta) => delta.actual < delta.allowed);
  return { regressions, stale };
}

export function readBaseline(
  repoRoot: string,
  path: string,
): Baseline | undefined {
  const absolute = join(repoRoot, path);
  return existsSync(absolute) ? readJson<Baseline>(absolute) : undefined;
}

/**
 * Writes the current counts. The first baseline records the state as is;
 * afterwards a write only lowers or removes keys, so the file never grows.
 */
export function writeBaseline(
  repoRoot: string,
  path: string,
  current: readonly BaselineEntry[],
  previous: Baseline | undefined,
): readonly RatchetDelta[] {
  const regressions =
    previous === undefined
      ? []
      : compareWithBaseline(current, previous).regressions;
  if (regressions.length > 0) return regressions;
  const baseline: Baseline = {
    schema: "reviewrouter.web-boundaries-baseline.v1",
    entries: current,
  };
  writeFileSync(join(repoRoot, path), `${JSON.stringify(baseline, null, 2)}\n`);
  return [];
}
