import type {
  GitLabInstallationGateway,
  GitLabProjectServiceAccounts,
} from "@reviewrouter/features-gitlab-integration";
import type {
  GitLabPublisherRotationIdentity,
  PrismaGitLabPublisherJournal,
} from "./gitlab-project-publisher-journal";

/** The caller must validate the project owner and current CI setup first. */
export async function rotateGitLabProjectPublisher(
  input: GitLabPublisherRotationIdentity,
  dependencies: {
    readonly journal: Pick<
      PrismaGitLabPublisherJournal,
      | "beginRotation"
      | "recordRotationToken"
      | "recordRotationFile"
      | "completeRotation"
      | "requireRepair"
    >;
    readonly accounts: Pick<
      GitLabProjectServiceAccounts,
      "createToken" | "revokeToken"
    >;
    readonly gateway: Pick<
      GitLabInstallationGateway,
      "replaceEncryptedProjectPublisher"
    >;
    readonly assertCurrent: () => Promise<void>;
    readonly now: () => Date;
  },
): Promise<void> {
  await dependencies.assertCurrent();
  const now = dependencies.now();
  if (!Number.isFinite(now.getTime()))
    throw new Error("gitlab_project_setup_invalid");
  const rotationAttemptId = await dependencies.journal.beginRotation(input);
  try {
    await dependencies.assertCurrent();
    const replacement = await dependencies.accounts.createToken({
      projectId: input.projectId,
      accountId: input.accountId,
      name: `ReviewRouter ${rotationAttemptId.replaceAll("-", "")}`,
      expiresAt: new Date(now.getTime() + 30 * 86_400_000)
        .toISOString()
        .slice(0, 10),
      now,
    });
    const receipt = {
      ...input,
      rotationAttemptId,
      replacementTokenId: replacement.tokenId,
    };
    await dependencies.journal.recordRotationToken(receipt);
    await dependencies.assertCurrent();
    await dependencies.gateway.replaceEncryptedProjectPublisher({
      projectId: input.projectId,
      accountId: input.accountId,
      oldTokenId: input.tokenId,
      newTokenId: replacement.tokenId,
      newToken: replacement.token,
      now,
    });
    await dependencies.journal.recordRotationFile(receipt);
    await dependencies.assertCurrent();
    await dependencies.accounts.revokeToken({
      projectId: input.projectId,
      accountId: input.accountId,
      tokenId: input.tokenId,
    });
    await dependencies.journal.completeRotation(receipt);
  } catch {
    try {
      await dependencies.journal.requireRepair(input.attemptId);
    } catch {
      /* Keep the durable pending phase. */
    }
    throw new Error("gitlab_project_setup_repair_required");
  }
}
