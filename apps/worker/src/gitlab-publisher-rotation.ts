import { decryptGitLabPublisherCredential } from "@reviewrouter/features-auth";
import {
  GitLabInstallationGateway,
  GitLabProjectServiceAccounts,
  rotateProtectedGitLabPublisher,
  type ProtectedGitLabPublisherRotation,
} from "@reviewrouter/features-gitlab-integration";
import type { GitLabAutomationCredentialLeases } from "./gitlab-automation-credential-leases";
import type {
  GitLabReviewIngressScope,
  GitLabReviewIngressScopes,
} from "./gitlab-review-ingress-scope";

type RotationReceipt = ProtectedGitLabPublisherRotation & {
  readonly rotationAttemptId: string;
  readonly replacementTokenId: string;
};

/** The database adapter must fence every operation to the same selected project. */
export interface GitLabPublisherRotationStore {
  candidates(
    after: string,
    limit: number,
  ): Promise<
    readonly {
      id: string;
      projectId: string;
      scmRepositoryIdentityId: string;
      sourceBaseUrl: string;
    }[]
  >;
  forScope(scope: GitLabReviewIngressScope): GitLabPublisherRotationScope;
}

export interface GitLabPublisherRotationScope {
  readDue(): Promise<{
    provisioningId: string;
    projectId: string;
    accountId: string;
    tokenId: string;
    installationId: string;
    ciphertext: string;
    expiresAt: Date;
  } | null>;
  beginRotation(input: ProtectedGitLabPublisherRotation): Promise<string>;
  assertRotation(
    input: ProtectedGitLabPublisherRotation,
    rotationAttemptId: string,
  ): Promise<void>;
  recordRotationToken(input: RotationReceipt): Promise<void>;
  recordRotationFile(input: RotationReceipt): Promise<void>;
  completeRotation(input: RotationReceipt): Promise<void>;
  requireRepair(
    input: ProtectedGitLabPublisherRotation,
    rotationAttemptId: string,
  ): Promise<void>;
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
}

/** Renew the server-held project bot under the existing selected-project OAuth authority. */
export class GitLabPublisherRotationSweep {
  private after = "";
  private readonly retryAfter = new Map<string, number>();
  constructor(
    private readonly d: {
      store: GitLabPublisherRotationStore;
      scopes: Pick<GitLabReviewIngressScopes, "read">;
      leases: Pick<GitLabAutomationCredentialLeases, "acquireProject">;
      apiBaseUrl: string;
      audience: string;
      env: Readonly<Record<string, string | undefined>>;
      now: () => Date;
    },
  ) {}

  async run(
    limit: number,
  ): Promise<{ scanned: number; rotated: number; failed: number }> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
      throw new Error("gitlab_rotation_batch_invalid");
    const rows = await this.d.store.candidates(this.after, limit);
    if (!rows.length) {
      this.after = "";
      return { scanned: 0, rotated: 0, failed: 0 };
    }
    this.after = rows.at(-1)!.id;
    let rotated = 0;
    let failed = 0;
    const now = this.d.now().getTime();
    for (const row of rows) {
      if ((this.retryAfter.get(row.id) ?? 0) > now) continue;
      try {
        if (await this.rotate(row)) rotated++;
        this.retryAfter.delete(row.id);
      } catch {
        if (this.retryAfter.size >= 1000)
          this.retryAfter.delete(this.retryAfter.keys().next().value!);
        this.retryAfter.set(row.id, now + 300_000);
        failed++;
      }
    }
    return { scanned: rows.length, rotated, failed };
  }

  private async rotate(candidate: {
    id: string;
    projectId: string;
    scmRepositoryIdentityId: string;
    sourceBaseUrl: string;
  }): Promise<boolean> {
    const { d } = this;
    const initial = await d.scopes.read(
      candidate.projectId,
      candidate.sourceBaseUrl,
    );
    if (
      initial.repositoryConnectionId !== candidate.id ||
      initial.scmRepositoryIdentityId !== candidate.scmRepositoryIdentityId
    )
      throw new Error("gitlab_rotation_scope_changed");
    const lease = await d.leases.acquireProject({
      purpose: "inventory",
      projectId: initial.projectId,
      workspaceId: initial.workspaceId,
      repositoryConnectionId: initial.repositoryConnectionId,
      scmRepositoryIdentityId: initial.scmRepositoryIdentityId,
      userId: initial.userId,
      authorizationId: initial.authorizationId,
      externalUserId: initial.externalUserId,
      sourceBaseUrl: initial.sourceBaseUrl,
    });
    const current = await d.scopes.read(
      candidate.projectId,
      candidate.sourceBaseUrl,
    );
    if (
      !sameScope(initial, current) ||
      lease.userId !== current.userId ||
      lease.authorizationId !== current.authorizationId ||
      lease.externalUserId !== current.externalUserId ||
      lease.revision !== current.authorizationRevision
    )
      throw new Error("gitlab_rotation_scope_changed");
    // A rotation makes several bounded provider calls after its durable claim.
    // Wait for the existing OAuth refresh path instead of starting on a grant
    // that is about to expire and unnecessarily requiring manual repair.
    if (lease.accessTokenExpiresAt.getTime() <= d.now().getTime() + 120_000)
      return false;
    await lease.assertCurrent();
    const store = d.store.forScope(current);
    const credential = await store.readDue();
    if (!credential) return false;
    if (
      credential.projectId !== current.projectId ||
      !Number.isFinite(credential.expiresAt.getTime()) ||
      credential.expiresAt.getTime() - d.now().getTime() > 7 * 86_400_000
    )
      throw new Error("gitlab_rotation_scope_changed");
    const token = decryptGitLabPublisherCredential(
      credential,
      credential.ciphertext,
      d.env,
    );
    const input: ProtectedGitLabPublisherRotation = {
      projectId: current.projectId,
      fullName: current.fullName,
      workspaceId: current.workspaceId,
      userId: current.userId,
      authorizationId: current.authorizationId,
      authorizationRevision: lease.revision,
      attemptId: credential.provisioningId,
      accountId: credential.accountId,
      tokenId: credential.tokenId,
      installationId: credential.installationId,
      apiBaseUrl: d.apiBaseUrl,
      audience: d.audience,
    };
    let rotationAttemptId: string | undefined;
    const assertCurrent = async () => {
      if (rotationAttemptId)
        await store.assertRotation(input, rotationAttemptId);
      else await lease.assertCurrent();
    };
    const gateway = new GitLabInstallationGateway({
      token: lease.accessToken,
      tokenAuthMode: "bearer",
      assertCurrent,
      instance: lease.instance,
    });
    await gateway.assertProtectedProjectPublisher({
      projectId: input.projectId,
      accountId: input.accountId,
      tokenId: input.tokenId,
      token,
      expiresAt: credential.expiresAt,
      apiBaseUrl: input.apiBaseUrl,
      audience: input.audience,
    });
    if (lease.accessTokenExpiresAt.getTime() <= d.now().getTime() + 60_000)
      return false;
    await rotateProtectedGitLabPublisher(input, {
      journal: {
        beginRotation: async (identity) => {
          rotationAttemptId = await store.beginRotation(identity);
          return rotationAttemptId;
        },
        recordRotationToken: (receipt) => store.recordRotationToken(receipt),
        recordRotationFile: (receipt) => store.recordRotationFile(receipt),
        completeRotation: (receipt) => store.completeRotation(receipt),
        requireRepair: async () => {
          if (rotationAttemptId)
            await store.requireRepair(input, rotationAttemptId);
        },
      },
      credentials: store,
      accounts: new GitLabProjectServiceAccounts(
        lease.accessToken,
        lease.instance,
      ),
      gateway,
      assertCurrent,
      now: d.now,
    });
    return true;
  }
}

function sameScope(
  a: GitLabReviewIngressScope,
  b: GitLabReviewIngressScope,
): boolean {
  return (
    a.projectId === b.projectId &&
    a.workspaceId === b.workspaceId &&
    a.repositoryConnectionId === b.repositoryConnectionId &&
    a.scmRepositoryIdentityId === b.scmRepositoryIdentityId &&
    a.bindingVersion === b.bindingVersion &&
    a.fullName === b.fullName &&
    a.archived === b.archived &&
    a.userId === b.userId &&
    a.authorizationId === b.authorizationId &&
    a.externalUserId === b.externalUserId
  );
}
