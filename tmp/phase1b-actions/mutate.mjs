// Negative mutations of the source-reading tests: each mutation must make its
// test fail; every file is restored byte-for-byte afterwards.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
const C = "apps/web/src/features/codex-oauth-rotating/adapters";
const CONTRACT = `${C}/actions/codex-rotating-actions-contract.test.ts`;
const STATUS = "packages/features/workflow-provisioning/src/tests/setup-status-authority.test.ts";
const mutations = [
  ["setup status writer in a codex action module", STATUS, `${C}/actions/setup-pull-request-merge-actions.ts`, null, "\n// repositoryConnection.update\n"],
  ["setup status writer in a repository action module", STATUS, "apps/web/src/features/repository/adapters/actions/repository-access-actions.ts", null, "\n// repositoryConnection.update\n"],
  ["setup status writer in the shared setup helpers", STATUS, `${C}/server/dashboard-setup-provisioning.ts`, null, "\n// repositoryConnection.update\n"],
  ["setup status writer in the navigation helpers", STATUS, "apps/web/src/features/dashboard-navigation/adapters/server/dashboard-mutation-navigation.ts", null, "\n// repositoryConnection.update\n"],
  ["third provisioning callsite in an action module", CONTRACT, `${C}/actions/provider-secret-setup-actions.ts`, null, "\n// provisionRepositoryReviewRouterWorkflow(\n"],
  ["callsite marker removed from the merge mutation", CONTRACT, `${C}/actions/setup-pull-request-merge-actions.ts`, "activateConfirmedCodexNamespaceAfterWorkflowMerge({", "activateConfirmedCodexNamespaceAfterWorkflowMergeX({"],
  ["duplicated anchor across modules", CONTRACT, `${C}/actions/repository-session-source-actions.ts`, null, "\n// async function resolveCodexRotatingProvisioningActionRef\n"],
  ["helper marker removed from the shared setup helpers", CONTRACT, `${C}/server/dashboard-setup-provisioning.ts`, "  assertActiveVersionedSecretWorkflowAttestation({", "  assertActiveVersionedSecretWorkflowAttest_ation({"],
];
let survived = 0;
for (const [name, test, file, find, replace] of mutations) {
  const original = readFileSync(file);
  const text = original.toString("utf8");
  if (find !== null && !text.includes(find)) throw new Error(`${name}: ${find} not in ${file}`);
  let failed;
  try {
    writeFileSync(file, find === null ? text + replace : text.replace(find, replace));
    try {
      execFileSync("pnpm", ["exec", "vitest", "run", test], { stdio: "pipe" });
      failed = false;
    } catch {
      failed = true;
    }
  } finally {
    writeFileSync(file, original);
  }
  if (!readFileSync(file).equals(original)) throw new Error(`${file} not restored`);
  if (!failed) survived += 1;
  console.log(`${failed ? "killed  " : "SURVIVED"} ${name}`);
}
console.log(survived === 0 ? "all mutations killed" : `${survived} mutation(s) survived`);
process.exit(survived === 0 ? 0 : 1);
