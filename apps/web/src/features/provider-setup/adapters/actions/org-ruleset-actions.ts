"use server";

import { PrismaAuditLogRepository } from "@reviewrouter/features-audit-log/composition";
import {
  OctokitOrgRulesetSetupGateway,
  PrismaOrgRulesetProvisioningRepository,
  requestOrgRulesetProvisioning,
  type OrgRulesetEnforcement,
  type OrgRulesetScope,
} from "@reviewrouter/features-org-ruleset-provisioning";
import { PostgresLeaseLock } from "@reviewrouter/platform-locks";
import {
  assertDashboardMutationAllowed,
  createGitHubAppInstallationOctokit,
} from "../../../workspace-access/adapters/server/dashboard-mutations";
import { createDashboardRateLimitPolicy } from "../../../dashboard-mutations/adapters/server/dashboard-rate-limits";
import { assertDashboardEntitlement } from "../../../repository/adapters/server/dashboard-repository-guards";
import { getPrisma } from "../../../../platform/database/prisma";
import { readFormString } from "../../../dashboard-mutations/application/dashboard-action-form-readers";
import { safeDashboardErrorCode } from "../../../dashboard-mutations/application/dashboard-error-codes";
import { assertOrgRulesetOrganizationPlanAllowed } from "../../application/dashboard-github-verification";
import {
  revalidateDashboard,
  redirectWithParams,
} from "../../../dashboard-navigation/adapters/server/dashboard-mutation-navigation";

export async function enableOrgRulesetWorkflowAction(
  formData: FormData,
): Promise<never> {
  const params = await enableOrgRulesetWorkflowMutation(formData);

  revalidateDashboard();
  redirectWithParams(params);
}

export async function enableOrgRulesetWorkflowClientAction(
  formData: FormData,
): Promise<{ readonly params: Record<string, string> }> {
  const params = await enableOrgRulesetWorkflowMutation(formData);

  return { params };
}

async function enableOrgRulesetWorkflowMutation(
  formData: FormData,
): Promise<Record<string, string>> {
  const prisma = getPrisma();
  const workspaceId = readFormString(formData, "workspaceId");
  const githubInstallationId = readFormString(formData, "githubInstallationId");
  let params: Record<string, string>;

  try {
    const installation = await prisma.gitHubInstallation.findUnique({
      where: { githubInstallationId: BigInt(githubInstallationId) },
      select: {
        id: true,
        workspaceId: true,
        accountLogin: true,
        accountType: true,
        status: true,
      },
    });
    if (!installation || installation.workspaceId !== workspaceId) {
      throw new Error("installation_not_found");
    }
    if (installation.accountType !== "Organization") {
      throw new Error("org_ruleset_requires_organization_installation");
    }

    const actor = await assertDashboardMutationAllowed(workspaceId);
    await assertDashboardEntitlement({
      prisma,
      workspaceId,
      actor: actor.actor,
      feature: "workflow_provisioning",
    });
    await createDashboardRateLimitPolicy(
      prisma,
    ).assertOrgRulesetProvisioningAllowed({
      workspaceId,
      githubInstallationId,
    });

    const octokit =
      await createGitHubAppInstallationOctokit(githubInstallationId);
    await assertOrgRulesetOrganizationPlanAllowed({
      octokit,
      organizationLogin: installation.accountLogin,
    });
    const scope = readFormString(formData, "scope") as OrgRulesetScope;
    const enforcement = readFormString(
      formData,
      "enforcement",
    ) as OrgRulesetEnforcement;
    const result = await new PostgresLeaseLock(prisma).withLock(
      `org-ruleset:${workspaceId}:provision`,
      5 * 60_000,
      async () =>
        requestOrgRulesetProvisioning(
          {
            workspaceId,
            githubInstallationId,
            scope,
            enforcement,
            actor: actor.actor,
            requestedAt: new Date(),
          },
          {
            provisioning: new PrismaOrgRulesetProvisioningRepository(prisma),
            setupGateway: new OctokitOrgRulesetSetupGateway(octokit),
            auditLog: new PrismaAuditLogRepository(prisma),
          },
        ),
    );

    params = {
      notice: "org_ruleset_queued",
      workspace: workspaceId,
      section: "repositories",
      provisioning: result.provisioningId,
    };
  } catch (error) {
    params = {
      error: safeDashboardErrorCode(error),
      workspace: workspaceId,
      section: "repositories",
    };
  }

  return params;
}
