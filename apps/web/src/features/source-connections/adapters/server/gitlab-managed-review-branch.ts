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
    /** Images that still have a trusted release binding. */
    readonly trustedRuntimeImages?: readonly string[] | undefined;
    readonly baseSha: string;
    readonly baseHasRootCi: boolean;
    readonly runnerTag?: string | undefined;
  },
  dependencies: {
    readonly journal: Pick<
      PrismaGitLabPublisherJournal,
      "readManagedBranch" | "claimManagedBranch" | "advanceManagedBranch"
    >;
    readonly branch: Pick<
      GitLabManagedReviewBranchGateway,
      "create" | "reconcileCreate" | "protect"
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
  const create = !receipt;
  if (create) receipt = await dependencies.journal.claimManagedBranch(input);
  let committedTag: string | undefined;
  if (receipt?.state === "create_pending") {
    try {
      await dependencies.assertCurrent();
      const details = {
        projectId: input.projectId,
        branch: receipt.name,
        baseSha: receipt.baseSha,
        baseHasRootCi: receipt.baseHasRootCi,
        runtimeImage: receipt.runtimeImage,
        ...(create ? { runnerTag: input.runnerTag } : {}),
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
      committedTag = candidate.runnerTag;
    } catch {
      throw new Error("gitlab_managed_branch_repair_required");
    }
    assertRunnerTag(committedTag, input.runnerTag);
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
        managedBranch: { name: receipt.name, commitSha: receipt.commitSha },
      });
    if (
      candidate.changed ||
      candidate.configSha !== receipt.commitSha ||
      candidate.protectedBranch !== receipt.name
    )
      throw new Error("gitlab_managed_branch_attestation_invalid");
    committedTag = candidate.runnerTag;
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
  assertRunnerTag(committedTag, input.runnerTag);
  assertSupportedRuntimeImage(receipt.runtimeImage, input);
}

/** An existing branch keeps its tag; never report a different one as saved. */
function assertRunnerTag(
  committed: string | undefined,
  requested: string | undefined,
): void {
  if (requested !== undefined && requested !== committed)
    throw new Error("gitlab_runner_tag_unchangeable");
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
