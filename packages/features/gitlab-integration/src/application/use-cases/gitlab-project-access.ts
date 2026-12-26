import type { GitLabProtectedInstallationGateway as GitLabInstallationGateway } from "../ports/gitlab-protected-installation-port";
import type { GitLabProtectedInstallationLease as GitLabConnectionLease } from "../ports/gitlab-protected-installation-port";
import type { GitLabProtectedInstallationJournal as GitLabPublisherResumeJournal } from "../ports/gitlab-protected-installation-port";

/** Recheck the selected ID and suspend only this owner's receipt on a definitive denial. */
export async function checkGitLabAccountProjectAccess(
  input: {
    readonly projectId: string;
    /** Absent until this user has a receipt: there is nothing to suspend. */
    readonly workspaceId?: string | undefined;
    readonly lease: GitLabConnectionLease;
  },
  dependencies: {
    readonly gateway: Pick<
      GitLabInstallationGateway,
      "resolveSelectedAccountProject"
    >;
    readonly journal: Pick<
      GitLabPublisherResumeJournal,
      "capturePermissionReceipt" | "suspendForPermissionLoss"
    >;
    readonly assertCurrent: () => Promise<void>;
  },
) {
  const { lease } = input;
  if (lease.scope !== "api") throw new Error("gitlab_setup_consent_required");
  await dependencies.assertCurrent();
  const identity =
    input.workspaceId === undefined
      ? null
      : {
          projectId: input.projectId,
          workspaceId: input.workspaceId,
          userId: lease.userId,
          authorizationId: lease.authorizationId,
          authorizationRevision: lease.revision,
        };
  const receipt =
    identity && (await dependencies.journal.capturePermissionReceipt(identity));
  try {
    const selected = await dependencies.gateway.resolveSelectedAccountProject({
      projectId: input.projectId,
      externalUserId: lease.externalUserId,
    });
    await dependencies.assertCurrent();
    return selected;
  } catch (error) {
    if (
      error instanceof Error &&
      [
        "gitlab_project_permission_required",
        "gitlab_project_archived",
        "gitlab_api_error_403",
        "gitlab_api_error_404",
      ].includes(error.message)
    ) {
      await dependencies.assertCurrent();
      if (identity)
        await dependencies.journal.suspendForPermissionLoss({
          ...identity,
          receipt,
        });
      throw new Error(
        error.message === "gitlab_project_archived"
          ? "gitlab_project_archived"
          : "gitlab_project_permission_required",
        { cause: error },
      );
    }
    throw error;
  }
}
