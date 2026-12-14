import type {
  GitLabInstallationGateway,
  GitLabProjectServiceAccounts,
} from "@reviewrouter/features-gitlab-integration";
import type {
  GitLabPublisherRotationIdentity,
  PrismaGitLabPublisherJournal,
} from "./gitlab-project-publisher-journal";
import type { PrismaGitLabProtectedPublisherCredentialWriter } from "./gitlab-protected-publisher-credential";

/** Rotate a server-held bot credential using the existing durable mutation journal. */
export async function rotateProtectedGitLabPublisher(
  input: GitLabPublisherRotationIdentity & {
    readonly apiBaseUrl: string;
    readonly audience: string;
  },
  dependencies: {
    readonly journal: Pick<
      PrismaGitLabPublisherJournal,
      | "beginRotation"
      | "recordRotationToken"
      | "recordRotationFile"
      | "completeRotation"
      | "requireRepair"
    >;
    readonly credentials: Pick<
      PrismaGitLabProtectedPublisherCredentialWriter,
      "replace"
    >;
    readonly accounts: Pick<
      GitLabProjectServiceAccounts,
      "createToken" | "revokeToken"
    >;
    readonly gateway: Pick<
      GitLabInstallationGateway,
      "assertProtectedProjectPublisher"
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
    const date = new Date(now.getTime() + 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const expiresAt = new Date(`${date}T00:00:00.000Z`);
    const replacement = await dependencies.accounts.createToken({
      projectId: input.projectId,
      accountId: input.accountId,
      name: `ReviewRouter ${rotationAttemptId.replaceAll("-", "")}`,
      expiresAt: date,
      now,
    });
    const receipt = {
      ...input,
      rotationAttemptId,
      replacementTokenId: replacement.tokenId,
    };
    await dependencies.journal.recordRotationToken(receipt);
    await dependencies.assertCurrent();
    await dependencies.gateway.assertProtectedProjectPublisher({
      projectId: input.projectId,
      accountId: input.accountId,
      tokenId: replacement.tokenId,
      token: replacement.token,
      expiresAt,
      apiBaseUrl: input.apiBaseUrl,
      audience: input.audience,
    });
    await dependencies.assertCurrent();
    await dependencies.credentials.replace({
      provisioningId: input.attemptId,
      projectId: input.projectId,
      workspaceId: input.workspaceId,
      userId: input.userId,
      authorizationId: input.authorizationId,
      authorizationRevision: input.authorizationRevision,
      accountId: input.accountId,
      oldTokenId: input.tokenId,
      tokenId: replacement.tokenId,
      rotationAttemptId,
      token: replacement.token,
      expiresAt,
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
      /* Retain the pending phase. */
    }
    throw new Error("gitlab_project_setup_repair_required");
  }
}
