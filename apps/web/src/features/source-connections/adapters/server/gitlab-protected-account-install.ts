import {
  installProtectedGitLabAccountProject as installProtectedGitLabAccountProjectUseCase,
  type GitLabInstallationGateway,
  type GitLabProjectServiceAccounts,
  type GitLabManagedReviewBranchGateway,
  type GitLabPublisherJournal,
} from "@reviewrouter/features-gitlab-integration";
import type { GitLabConnectionLease } from "@reviewrouter/features-auth/gitlab-connection";
import { assertGitLabWorkspaceActive } from "./gitlab-namespace-workspace";
import type { PrismaGitLabInstallationInventory } from "./gitlab-installation-inventory";
import type {
  GitLabPublisherResumeJournal,
  PrismaGitLabPublisherJournal,
} from "./gitlab-project-publisher-journal";
import type { PrismaGitLabProtectedPublisherCredentialWriter } from "./gitlab-protected-publisher-credential";
import type { PrismaGitLabProjectWebhookProvisioner } from "./gitlab-project-webhook-provisioner";

export async function installProtectedGitLabAccountProject(
  input: {
    readonly workspaceId: string;
    readonly projectId: string;
    readonly sourceBaseUrl: string;
    readonly lease: GitLabConnectionLease;
    readonly runtimeImage: string;
    readonly trustedRuntimeImages?: readonly string[] | undefined;
    readonly apiBaseUrl: string;
    readonly audience: string;
    readonly runnerTag?: string | undefined;
  },
  dependencies: {
    readonly gateway: GitLabInstallationGateway;
    readonly accounts: GitLabProjectServiceAccounts;
    readonly branch: GitLabManagedReviewBranchGateway;
    readonly journal: GitLabPublisherJournal &
      GitLabPublisherResumeJournal &
      Pick<
        PrismaGitLabPublisherJournal,
        | "beginRotation"
        | "recordRotationToken"
        | "recordRotationFile"
        | "completeRotation"
        | "readManagedBranch"
        | "claimManagedBranch"
        | "advanceManagedBranch"
      >;
    readonly credentials: Pick<
      PrismaGitLabProtectedPublisherCredentialWriter,
      "save" | "readForSetup" | "assertConfigured" | "replace"
    >;
    readonly inventory: Pick<
      PrismaGitLabInstallationInventory,
      "requestStartedAt" | "assertProjectsNotOwned" | "record"
    >;
    readonly webhook: Pick<PrismaGitLabProjectWebhookProvisioner, "ensure">;
    readonly assertCurrent: () => Promise<void>;
    readonly now: () => Date;
  },
) {
  return installProtectedGitLabAccountProjectUseCase(input, {
    ...dependencies,
    inventory: {
      requestStartedAt: () => dependencies.inventory.requestStartedAt(),
      assertProjectsNotOwned: (value) =>
        dependencies.inventory.assertProjectsNotOwned(value),
      recordProtected: ({ completion, ...value }) =>
        dependencies.inventory.record({
          ...value,
          finalize: async (tx, installationId) => {
            await assertGitLabWorkspaceActive(tx, input.workspaceId);
            if (completion.kind === "resume") {
              if (installationId !== completion.receipt.installationId)
                throw new Error("gitlab_project_setup_repair_required");
              await dependencies.journal.resume(
                { ...completion.identity, receipt: completion.receipt },
                tx,
              );
            } else {
              await dependencies.journal.completeInstallation(
                { ...completion.identity, attemptId: completion.attemptId },
                tx,
              );
            }
          },
        }),
    },
  });
}
