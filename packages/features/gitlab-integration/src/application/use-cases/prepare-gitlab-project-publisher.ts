/**
 * The journal is durable and uses compare-and-set transitions. A pending
 * provider call means its outcome may be unknown; neither this use case nor
 * the caller may replay it without first reconciling the exact resource.
 */
export interface GitLabPublisherJournal {
  begin(input: {
    readonly projectId: string;
    readonly workspaceId: string;
    readonly userId: string;
    readonly authorizationId: string;
    readonly authorizationRevision: number;
  }): Promise<{ readonly attemptId: string; readonly username: string }>;
  transition(input: {
    readonly attemptId: string;
    readonly from: GitLabPublisherPhase;
    readonly to: GitLabPublisherPhase;
    readonly accountId?: string | undefined;
    readonly tokenId?: string | undefined;
  }): Promise<void>;
  requireRepair(attemptId: string): Promise<void>;
  /** Forgets an attempt whose account creation was refused before any effect. */
  release(attemptId: string): Promise<void>;
}

export type GitLabPublisherPhase =
  | "claimed"
  | "account_pending"
  | "account_created"
  | "membership_pending"
  | "membership_created"
  | "token_pending"
  | "token_created"
  | "installing"
  | "completed"
  | "suspended"
  | "repair_required";

export interface GitLabPublisherProvider {
  assertProjectReviewVariablesAbsent(projectId: string): Promise<void>;
  createAccount(input: {
    readonly projectId: string;
    readonly username: string;
  }): Promise<{ readonly accountId: string }>;
  addDeveloper(input: {
    readonly projectId: string;
    readonly accountId: string;
  }): Promise<void>;
  createToken(input: {
    readonly projectId: string;
    readonly accountId: string;
    readonly name: string;
    readonly expiresAt: string;
    readonly now: Date;
  }): Promise<{ readonly tokenId: string; readonly token: string }>;
}

/** Runs only after the caller has validated the selected project's CI plan. */
export async function prepareGitLabProjectPublisher(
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
    /** Rechecks the workspace administrator and current api-scoped grant. */
    readonly assertCurrent: () => Promise<void>;
  },
): Promise<{
  readonly attemptId: string;
  readonly accountId: string;
  readonly tokenId: string;
  readonly token: string;
}> {
  const { provider, journal, assertCurrent } = dependencies;
  if (
    !/^[1-9][0-9]{0,15}$/u.test(input.projectId) ||
    !Number.isSafeInteger(Number(input.projectId)) ||
    !input.userId ||
    !input.workspaceId ||
    !input.authorizationId ||
    !Number.isSafeInteger(input.authorizationRevision) ||
    input.authorizationRevision < 0 ||
    !Number.isFinite(input.now.getTime())
  )
    throw new Error("gitlab_project_setup_invalid");
  await assertCurrent();
  await provider.assertProjectReviewVariablesAbsent(input.projectId);
  await assertCurrent();
  const attempt = await journal.begin(input);
  const attemptKey = attempt.attemptId.replaceAll("-", "");
  if (
    !/^[a-f0-9]{32}$/u.test(attemptKey) ||
    attempt.username !== `reviewrouter_${attemptKey}`
  ) {
    await journal.requireRepair(attempt.attemptId);
    throw new Error("gitlab_project_setup_repair_required");
  }
  const transition = (
    from: GitLabPublisherPhase,
    to: GitLabPublisherPhase,
    values: { accountId?: string; tokenId?: string } = {},
  ) =>
    journal.transition({ attemptId: attempt.attemptId, from, to, ...values });
  try {
    await transition("claimed", "account_pending");
    await assertCurrent();
    let account: { readonly accountId: string };
    try {
      account = await provider.createAccount({
        projectId: input.projectId,
        username: attempt.username,
      });
    } catch (error) {
      if (
        !(error instanceof Error) ||
        error.message !== "gitlab_service_account_api_error_429"
      )
        throw error;
      await journal.release(attempt.attemptId);
      throw new Error("gitlab_service_account_rate_limited", { cause: error });
    }
    await transition("account_pending", "account_created", {
      accountId: account.accountId,
    });
    await transition("account_created", "membership_pending");
    await assertCurrent();
    await provider.addDeveloper({
      projectId: input.projectId,
      accountId: account.accountId,
    });
    await transition("membership_pending", "membership_created");
    await transition("membership_created", "token_pending");
    await assertCurrent();
    const expiresAt = new Date(input.now.getTime() + 30 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const token = await provider.createToken({
      projectId: input.projectId,
      accountId: account.accountId,
      name: `ReviewRouter ${attemptKey}`,
      expiresAt,
      now: input.now,
    });
    await transition("token_pending", "token_created", {
      tokenId: token.tokenId,
    });
    await assertCurrent();
    // Only the in-memory caller receives the secret; journal records identifiers.
    await transition("token_created", "installing");
    return {
      attemptId: attempt.attemptId,
      accountId: account.accountId,
      tokenId: token.tokenId,
      token: token.token,
    };
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "gitlab_service_account_rate_limited"
    )
      throw error;
    // The exact pending/created resource may require human reconciliation.
    // This handler must not delete or replay any provider mutation.
    try {
      await journal.requireRepair(attempt.attemptId);
    } catch {
      /* retain pending state */
    }
    throw new Error("gitlab_project_setup_repair_required", { cause: error });
  }
}
