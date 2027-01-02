import type {
  GitLabProtectedInstallationGateway as GitLabInstallationGateway,
  GitLabManagedReviewBranchPort as GitLabManagedReviewBranchGateway,
} from "../ports/gitlab-protected-installation-port";
import type {
  GitLabPublisherRotationIdentity,
  GitLabProtectedInstallationJournal,
} from "../ports/gitlab-protected-installation-port";

/** Provision only from a durable selected-project receipt. Pending external
 * effects are left for reconciliation and are never automatically replayed. */
export async function ensureGitLabManagedReviewBranch(
  input: GitLabPublisherRotationIdentity & {
    readonly runtimeImage: string;
    /** Images that still have a trusted release binding. */
    readonly trustedRuntimeImages?: readonly string[] | undefined;
    readonly baseSha: string;
    readonly baseHasRootCi: boolean;
    readonly runnerTag?: string | undefined;
  },
  dependencies: {
    readonly journal: Pick<
      GitLabProtectedInstallationJournal,
      "readManagedBranch" | "claimManagedBranch" | "advanceManagedBranch"
    >;
    readonly branch: GitLabManagedReviewBranchGateway;
    readonly installation: Pick<
      GitLabInstallationGateway,
      "prepareProtectedReviewSetup"
    >;
    readonly assertCurrent: () => Promise<void>;
  },
): Promise<void> {
  await dependencies.assertCurrent();
  let receipt = await dependencies.journal.readManagedBranch(input);
  const create = !receipt;
  if (create) receipt = await dependencies.journal.claimManagedBranch(input);
  // The recorded tag is authoritative; never report a different one as saved.
  const runnerTag = receipt?.runnerTag ?? undefined;
  if (input.runnerTag !== undefined && input.runnerTag !== runnerTag)
    throw new Error("gitlab_runner_tag_unchangeable");
  if (receipt?.state === "create_pending") {
    try {
      await dependencies.assertCurrent();
      const details = {
        projectId: input.projectId,
        branch: receipt.name,
        baseSha: receipt.baseSha,
        baseHasRootCi: receipt.baseHasRootCi,
        runtimeImage: receipt.runtimeImage,
        runnerTag,
      };
      const created = create
        ? await dependencies.branch.create(details)
        : await dependencies.branch.reconcileCreate(details);
      await dependencies.journal.advanceManagedBranch({
        ...input,
        branch: receipt.name,
        commitSha: created.commitSha,
        from: "create_pending",
      });
      await dependencies.assertCurrent();
      await dependencies.branch.protect({
        projectId: input.projectId,
        branch: receipt.name,
      });
      const candidate =
        await dependencies.installation.prepareProtectedReviewSetup({
          projectId: input.projectId,
          fullName: input.fullName,
          runtimeImage: receipt.runtimeImage,
          managedBranch: {
            name: receipt.name,
            commitSha: created.commitSha,
            runnerTag,
          },
        });
      if (
        candidate.changed ||
        candidate.configSha !== created.commitSha ||
        candidate.protectedBranch !== receipt.name
      )
        throw new Error("gitlab_managed_branch_attestation_invalid");
      await dependencies.assertCurrent();
      await dependencies.journal.advanceManagedBranch({
        ...input,
        branch: receipt.name,
        commitSha: created.commitSha,
        from: "protect_pending",
      });
    } catch {
      throw new Error("gitlab_managed_branch_repair_required");
    }
    assertSupportedRuntimeImage(receipt.runtimeImage, input);
    return;
  }
  if (!receipt) throw new Error("gitlab_managed_branch_repair_required");
  // The worker owns this transition and reconciles its own commit.
  if (receipt.state === "update_pending")
    throw new Error("gitlab_managed_branch_update_required");
  if (
    (receipt.state !== "ready" && receipt.state !== "protect_pending") ||
    !receipt.commitSha
  )
    throw new Error("gitlab_managed_branch_repair_required");
  try {
    const candidate =
      await dependencies.installation.prepareProtectedReviewSetup({
        projectId: input.projectId,
        fullName: input.fullName,
        runtimeImage: receipt.runtimeImage,
        managedBranch: {
          name: receipt.name,
          commitSha: receipt.commitSha,
          runnerTag,
        },
      });
    if (
      candidate.changed ||
      candidate.configSha !== receipt.commitSha ||
      candidate.protectedBranch !== receipt.name
    )
      throw new Error("gitlab_managed_branch_attestation_invalid");
    await dependencies.assertCurrent();
    if (receipt.state === "protect_pending")
      await dependencies.journal.advanceManagedBranch({
        ...input,
        branch: receipt.name,
        commitSha: receipt.commitSha,
        from: "protect_pending",
      });
  } catch {
    throw new Error("gitlab_managed_branch_repair_required");
  }
  assertSupportedRuntimeImage(receipt.runtimeImage, input);
}

/** The branch keeps the image it was created with. Reviews continue on that
 * image until its release binding is retired. */
function assertSupportedRuntimeImage(
  image: string,
  input: {
    readonly runtimeImage: string;
    readonly trustedRuntimeImages?: readonly string[] | undefined;
  },
): void {
  if (
    image !== input.runtimeImage &&
    !input.trustedRuntimeImages?.includes(image)
  )
    throw new Error("gitlab_managed_branch_update_required");
}
