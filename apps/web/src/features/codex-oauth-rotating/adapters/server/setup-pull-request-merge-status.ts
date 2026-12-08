import { PrismaWorkflowProvisioningStatusAuthority } from "@reviewrouter/features-workflow-provisioning/composition";
import type { PrismaClient } from "@reviewrouter/platform-db";

export async function markRepositoryWorkflowSetupNeedsAttention(input: {
  readonly workspaceId: string;
  readonly installationId: string;
  readonly expectedAttempt: {
    readonly attemptId: string;
    readonly revision: number;
  };
  readonly prisma: PrismaClient;
  readonly repositoryId: string;
  readonly setupBranch: string | null;
  readonly pullRequestNumber: number | null;
  readonly reason:
    | "setup_pr_closed"
    | "setup_pr_branch_deleted"
    | "setup_pr_wrong_base_branch"
    | "setup_pr_workflow_mismatch";
}): Promise<void> {
  await new PrismaWorkflowProvisioningStatusAuthority(
    input.prisma,
  ).assertFailed(input);
}

export function pullRequestNumberFromUrl(url: string): number | null {
  const match = /\/pull\/(\d+)(?:$|[?#])/.exec(url);
  if (!match) return null;

  const value = Number(match[1]);
  return Number.isInteger(value) && value > 0 ? value : null;
}
