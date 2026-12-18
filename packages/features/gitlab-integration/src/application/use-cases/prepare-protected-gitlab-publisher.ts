import {
  prepareGitLabProjectPublisher,
  type GitLabPublisherJournal,
  type GitLabPublisherProvider,
} from "./prepare-gitlab-project-publisher";

/** Creates a project bot and stores its credential without writing it to GitLab CI. */
export async function prepareProtectedGitLabPublisher(
  input: {
    readonly projectId: string;
    readonly workspaceId: string;
    readonly userId: string;
    readonly authorizationId: string;
    readonly authorizationRevision: number;
    readonly now: Date;
  },
  dependencies: {
    readonly provider: GitLabPublisherProvider;
    readonly journal: GitLabPublisherJournal;
    readonly assertCurrent: () => Promise<void>;
    readonly credentials: {
      save(value: {
        readonly provisioningId: string;
        readonly projectId: string;
        readonly workspaceId: string;
        readonly userId: string;
        readonly authorizationId: string;
        readonly authorizationRevision: number;
        readonly accountId: string;
        readonly tokenId: string;
        readonly token: string;
        readonly expiresAt: Date;
      }): Promise<void>;
    };
  },
): Promise<{
  readonly attemptId: string;
  readonly accountId: string;
  readonly tokenId: string;
}> {
  const prepared = await prepareGitLabProjectPublisher(input, dependencies);
  try {
    await dependencies.assertCurrent();
    const expiresAt = new Date(
      new Date(input.now.getTime() + 30 * 86_400_000)
        .toISOString()
        .slice(0, 10),
    );
    await dependencies.credentials.save({
      provisioningId: prepared.attemptId,
      projectId: input.projectId,
      workspaceId: input.workspaceId,
      userId: input.userId,
      authorizationId: input.authorizationId,
      authorizationRevision: input.authorizationRevision,
      accountId: prepared.accountId,
      tokenId: prepared.tokenId,
      token: prepared.token,
      expiresAt,
    });
    await dependencies.assertCurrent();
    return {
      attemptId: prepared.attemptId,
      accountId: prepared.accountId,
      tokenId: prepared.tokenId,
    };
  } catch {
    try {
      await dependencies.journal.requireRepair(prepared.attemptId);
    } catch {
      /* retain pending state */
    }
    throw new Error("gitlab_project_setup_repair_required");
  }
}
