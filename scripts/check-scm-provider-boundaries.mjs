#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Provider-specific persistence adapters that branch on the stored provider
// column directly; they live below the shared SCM feature layer.
const providerAdapters = new Set([
  "packages/features/review-history/src/adapters/outbound/prisma-history-writer.ts",
  "packages/features/review-statistics/src/infrastructure/prisma-statistics-reader.ts",
]);
const pattern = /provider\s*[=!]==?\s*["'](?:github|gitlab)["']/u;
const providerContract =
  /^(?:packages\/shared\/src\/scm\/|(?:.*\/)?scm-provider-registry\.ts$)/u;
const files = execFileSync("git", ["ls-files", "apps", "packages"], {
  encoding: "utf8",
})
  .split("\n")
  .filter((file) => /\.(?:ts|tsx)$/u.test(file) && !/\.test\./u.test(file));
const violations = [];
for (const file of files) {
  if (providerContract.test(file) || providerAdapters.has(file)) continue;
  if (pattern.test(readFileSync(file, "utf8"))) violations.push(file);
}
if (violations.length > 0) {
  console.error(
    "SCM provider boundaries violated; use getScmProviderPort capabilities:",
  );
  for (const file of violations) console.error("  " + file);
  process.exit(1);
}
console.log("SCM provider boundaries passed");
