#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Provider branches still to be converted to ScmProviderPort capabilities.
// Remove a file from this list when its phase converts it (see
// ai-docs/plans/2027-01-02-scm-provider-extensibility-refactor.md).
const pending = new Set([
  "apps/api/src/review-action-v2-production-composition-snapshot-publication.ts",
  "apps/api/src/review-action-v2-production-composition.ts",
  "apps/api/src/review-finding-pair-staged-lease.ts",
  "apps/api/src/review-related-target-admission.ts",
  "apps/api/src/review-related-target-evidence-guard.ts",
  "apps/api/src/review-related-target-fresh-attachment.ts",
  "apps/api/src/review-run-gateway-authority.ts",
  "apps/api/src/scm-provider-registry.ts",
  "apps/web/src/composition/dashboard-workspace/dashboard-workspace-page.tsx",
  "apps/web/src/composition/dashboard-workspace/gitlab-managed-repository-status.ts",
  "apps/web/src/composition/dashboard-workspace/repository-setup-progress.tsx",
  "apps/web/src/composition/dashboard-workspace/repository-table-rows.ts",
  "apps/web/src/composition/dashboard-workspace/repository-table.tsx",
  "apps/web/src/composition/dashboard-workspace/workspace-provider-summaries.ts",
  "apps/web/src/composition/scm-provider-registry.ts",
  "apps/web/src/features/account-settings/application/account-source-status.ts",
  "apps/web/src/features/account-settings/interface/components/account-overview-page.tsx",
  "apps/web/src/features/account-settings/interface/components/account-repositories-page.tsx",
  "apps/web/src/features/auth/adapters/server/dashboard-principal.ts",
  "apps/web/src/features/auth/application/auth-options.ts",
  "apps/web/src/features/dashboard-shell/interface/components/connected-sources.tsx",
  "apps/web/src/features/provider-setup/adapters/actions/provider-setup-actions.ts",
  "apps/web/src/features/provider-setup/adapters/server/dashboard-repository-readiness.ts",
  "apps/web/src/features/provider-setup/adapters/server/dashboard-review-configuration-validation.ts",
  "apps/web/src/features/provider-setup/adapters/server/provider-setup-view.ts",
  "apps/web/src/features/provider-setup/application/provider-setup-model.ts",
  "apps/web/src/features/provider-setup/interface/components/provider-line.tsx",
  "apps/web/src/features/provider-setup/interface/components/provider-setup-dialog-shell.tsx",
  "apps/web/src/features/repository/adapters/server/dashboard-repository-guards.ts",
  "apps/web/src/features/repository/adapters/server/dashboard-repository-mutation-authorization.ts",
  "apps/web/src/features/repository/application/repository-setup-state.ts",
  "apps/web/src/features/repository/application/repository-source-url.ts",
  "apps/web/src/features/repository/interface/components/repository-live-search.tsx",
  "apps/web/src/features/site-chrome/interface/components/header-profile-menu.tsx",
  "apps/web/src/features/site-chrome/interface/components/primary-nav.tsx",
  "apps/web/src/features/source-connections/adapters/server/gitlab-review-evidence.ts",
  "apps/web/src/features/workspace-access/adapters/server/dashboard-mutations.ts",
  "apps/worker/src/review-progress-claim-eligibility-policy.ts",
  "apps/worker/src/review-related-target-production-composition.ts",
  "apps/worker/src/review-requested-provider-gateway.ts",
  "apps/worker/src/review-v2-draft-dispatch-gate.ts",
  "apps/worker/src/review-v2-production-runtime.ts",
  "apps/worker/src/review-v2-publication-payloads.ts",
  "apps/worker/src/scm-provider-registry.ts",
  "packages/features/auth/src/application/use-cases/link-external-identity.ts",
  "packages/features/auth/src/infrastructure/prisma/prisma-user-repository.ts",
  "packages/features/auth/src/infrastructure/prisma/prisma-workspace-membership-repository.ts",
  "packages/features/repositories/src/infrastructure/prisma/prisma-repository-connection-repository.ts",
  "packages/features/review-publishing/src/domain/review-publication-summary.ts",
  "packages/features/review-publishing/src/v2/infrastructure/related-target/review-finding-pair-live-source.ts",
  "packages/features/review-publishing/src/v2/infrastructure/related-target/review-related-target-context.ts",
  "packages/features/review-run-control/src/infrastructure/prisma/prisma-review-run-companion-dispatch-repository.ts",
  "packages/features/review-statistics/src/infrastructure/prisma-statistics-reader.ts",
]);
const pattern = /provider\s*===\s*["'](?:github|gitlab)["']/u;
const files = execFileSync("git", ["ls-files", "apps", "packages"], {
  encoding: "utf8",
})
  .split("\n")
  .filter((file) => /\.(?:ts|tsx)$/u.test(file) && !/\.test\./u.test(file));
const violations = [];
for (const file of files) {
  if (pending.has(file)) continue;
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
