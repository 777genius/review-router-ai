export type ProtectedGitLabPublisherRotation = Readonly<{
  projectId: string;
  fullName: string;
  workspaceId: string;
  userId: string;
  authorizationId: string;
  authorizationRevision: number;
  attemptId: string;
  accountId: string;
  tokenId: string;
  installationId: string;
  apiBaseUrl: string;
  audience: string;
}>;
type RotationReceipt = ProtectedGitLabPublisherRotation &
  Readonly<{
    rotationAttemptId: string;
    replacementTokenId: string;
  }>;

/** Rotate a server-held bot credential using the existing durable mutation journal. */
export async function rotateProtectedGitLabPublisher(
  input: ProtectedGitLabPublisherRotation,
  dependencies: {
    readonly journal: {
      beginRotation(input: ProtectedGitLabPublisherRotation): Promise<string>;
      recordRotationToken(input: RotationReceipt): Promise<void>;
      recordRotationFile(input: RotationReceipt): Promise<void>;
      completeRotation(input: RotationReceipt): Promise<void>;
      requireRepair(attemptId: string): Promise<void>;
    };
    readonly credentials: {
      replace(input: {
        provisioningId: string;
        projectId: string;
        workspaceId: string;
        userId: string;
        authorizationId: string;
        authorizationRevision: number;
        accountId: string;
        oldTokenId: string;
        tokenId: string;
        rotationAttemptId: string;
        token: string;
        expiresAt: Date;
      }): Promise<void>;
    };
    readonly accounts: {
      createToken(input: {
        projectId: string;
        accountId: string;
        name: string;
        expiresAt: string;
        now: Date;
      }): Promise<{ tokenId: string; token: string }>;
      revokeToken(input: {
        projectId: string;
        accountId: string;
        tokenId: string;
      }): Promise<void>;
    };
    readonly gateway: {
      assertProtectedProjectPublisher(input: {
        projectId: string;
        accountId: string;
        tokenId: string;
        token: string;
        expiresAt: Date;
        apiBaseUrl: string;
        audience: string;
      }): Promise<void>;
    };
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
