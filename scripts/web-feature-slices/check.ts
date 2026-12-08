#!/usr/bin/env node
// Feature-slice boundaries of apps/web (plan 2026-12-03, ADR 036).
//   node scripts/web-feature-slices/check.ts                 # mode from the profile
//   node scripts/web-feature-slices/check.ts --mode=strict   # or --strict: every boundary, no baseline
//   node scripts/web-feature-slices/check.ts --mode=ratchet [--write-baseline]
//   node scripts/web-feature-slices/check.ts --update-use-server-snapshot
import { writeSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { enforcementModes } from "./profile.ts";
import type { EnforcementMode } from "./profile.ts";
import { runWebFeatureSlicesCheck } from "./run.ts";

const args = process.argv.slice(2);
const value = (name: string): string | undefined =>
  args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const known = [
  /^--mode=/u,
  /^--root=/u,
  /^--profile=/u,
  /^--strict$/u,
  /^--write-baseline$/u,
  /^--update-use-server-snapshot$/u,
];
const unknown = args.filter(
  (arg) => !known.some((pattern) => pattern.test(arg)),
);
const requested = args.includes("--strict") ? "strict" : value("mode");
if (
  unknown.length > 0 ||
  (requested !== undefined &&
    !enforcementModes.includes(requested as EnforcementMode))
) {
  writeSync(
    2,
    `Unknown arguments: ${[...unknown, requested ?? ""].join(" ").trim()}\n`,
  );
  process.exit(2);
}

const repoRoot = resolve(
  value("root") ?? fileURLToPath(new URL("../..", import.meta.url)),
);
const profilePath = value("profile");
const report = runWebFeatureSlicesCheck({
  repoRoot,
  ...(profilePath === undefined ? {} : { profilePath }),
  ...(requested === undefined ? {} : { mode: requested as EnforcementMode }),
  writeBaseline: args.includes("--write-baseline"),
  updateUseServerSnapshot: args.includes("--update-use-server-snapshot"),
});

for (const item of report.boundaries.filter(
  (entry) => entry.severity === "warning",
))
  writeSync(1, `warning [${item.rule}] ${item.path ?? ""} ${item.message}\n`);
if (!report.ok) {
  writeSync(
    2,
    `Web feature-slice check failed (${report.mode} mode):\n${report.failures.join("\n")}\n`,
  );
  process.exit(1);
}
const scope =
  report.mode === "transition"
    ? 'profile, feature-map coverage and "use server" exports; target-layout boundaries start with --mode=ratchet after phase 2'
    : `profile, feature-map coverage, "use server" exports and ${report.boundaries.length} boundary findings within ${report.mode === "strict" ? "zero tolerance" : "the baseline"}`;
writeSync(
  1,
  `Web feature-slice check passed (${report.mode} mode): ${scope}.\n`,
);
