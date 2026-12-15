import type {
  GitLabInstallationGateway,
  GitLabManagedReviewBranchGateway,
} from "@reviewrouter/features-gitlab-integration";
import type {
  GitLabPublisherRotationIdentity,
  PrismaGitLabPublisherJournal,
} from "./gitlab-project-publisher-journal";

/** Provision only from a durable selected-project receipt. Pending external
 * effects are left for reconciliation and are never automatically replayed. */
export async function ensureGitLabManagedReviewBranch(
  input: GitLabPublisherRotationIdentity & {
    readonly runtimeImage: string;
    readonly baseSha: string;
    readonly baseHasRootCi: boolean;
  },
  dependencies: {
    readonly journal: Pick<
      PrismaGitLabPublisherJournal,
      "readManagedBranch" | "claimManagedBranch" | "advanceManagedBranch"
    >;
    readonly branch: Pick<
      GitLabManagedReviewBranchGateway,
      "create" | "protect"
    >;
    readonly installation: Pick<
      GitLabInstallationGateway,
      "prepareProtectedReviewSetup"
    >;
    readonly assertCurrent: () => Promise<void>;
  },
): Promise<void> {
  await dependencies.assertCurrent();
  let receipt = await dependencies.journal.readManagedBranch(input);
  if (!receipt) {
    receipt = await dependencies.journal.claimManagedBranch(input);
    try {
      await dependencies.assertCurrent();
      const created = await dependencies.branch.create({
        projectId: input.projectId,
        branch: receipt.name,
        baseSha: receipt.baseSha,
        baseHasRootCi: receipt.baseHasRootCi,
        runtimeImage: receipt.runtimeImage,
      });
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
          managedBranch: { name: receipt.name, commitSha: created.commitSha },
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
      return;
    } catch {
      throw new Error("gitlab_managed_branch_repair_required");
    }
  }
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
        managedBranch: { name: receipt.name, commitSha: receipt.commitSha },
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
  if (receipt.runtimeImage !== input.runtimeImage)
    throw new Error("gitlab_managed_branch_update_required");
}
