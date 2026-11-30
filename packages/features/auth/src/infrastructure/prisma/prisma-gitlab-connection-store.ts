import { GitHubConnectionFailure } from "../../domain/github-connection";
import {
  snapshotGitLabActor,
  snapshotGitLabClaim,
  snapshotGitLabGrant,
  snapshotGitLabLease,
} from "../../domain/gitlab-connection-snapshots";
import { gitLabResume } from "../../domain/gitlab-connection-policy";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { GitLabConnectionStorePort } from "../../application/ports/gitlab-connection-port";
import {
  GitLabConnectionFailure,
  type GitLabConnectionActor,
  type GitLabConnectionConfiguration,
  type GitLabConnectionGrant,
  type GitLabConnectionLease,
  type GitLabConnectionPurpose,
  type GitLabConsentClaim,
  type GitLabConsentStart,
  type GitLabRefreshClaim,
  type GitLabResumeContext,
} from "../../domain/gitlab-connection";
import type { GitHubUserAuthorizationEnvironment } from "../github/github-user-authorization-authority";
import type { GitLabConnectionContext } from "./gitlab-connection-context";
import { validateGitLabConfiguration } from "./gitlab-connection-records";
import {
  cancelGitLabConsent,
  claimGitLabConsent,
  confirmGitLabConsent,
  prepareGitLabConsent,
  readGitLabConfirmation,
  readGitLabResume,
  stageGitLabConsent,
} from "./prisma-gitlab-connection-consent";
import {
  abandonGitLabSetup,
  assertGitLabLeaseInTransaction,
  commitGitLabRefresh,
  disconnectGitLabConnection,
  failGitLabRefresh,
  finishGitLabSetup,
  invalidateGitLabLease,
  leaseGitLabConnection,
  readGitLabConnection,
} from "./prisma-gitlab-connection-credentials";

export class PrismaGitLabConnectionStore implements GitLabConnectionStorePort {
  private readonly context: GitLabConnectionContext;
  constructor(
    prisma: PrismaClient,
    configuration: GitLabConnectionConfiguration,
    env: GitHubUserAuthorizationEnvironment = process.env,
  ) {
    validateGitLabConfiguration(configuration);
    this.context = {
      prisma,
      configuration: Object.freeze({ ...configuration }),
      env,
    };
  }
  read(actor: GitLabConnectionActor, purpose: GitLabConnectionPurpose) {
    return gitLabStoreResult(
      readGitLabConnection(this.context, snapshotGitLabActor(actor), purpose),
    );
  }
  prepare(input: {
    readonly actor: GitLabConnectionActor;
    readonly purpose: GitLabConnectionPurpose;
    readonly expectedRevision: number | null;
    readonly resume: GitLabResumeContext;
    readonly start: GitLabConsentStart;
  }) {
    return gitLabStoreResult(
      prepareGitLabConsent(this.context, {
        ...input,
        actor: snapshotGitLabActor(input.actor),
        start: Object.freeze({ ...input.start }),
        resume: gitLabResume(
          input.resume,
          this.context.configuration,
          input.purpose,
        ),
      }),
    );
  }
  claim(actor: GitLabConnectionActor, state: string) {
    return gitLabStoreResult(
      claimGitLabConsent(this.context, snapshotGitLabActor(actor), state),
    );
  }
  stage(claim: GitLabConsentClaim, grant: GitLabConnectionGrant) {
    return gitLabStoreResult(
      stageGitLabConsent(
        this.context,
        snapshotGitLabClaim(claim),
        snapshotGitLabGrant(grant),
      ),
    );
  }
  confirmation(actor: GitLabConnectionActor, state: string) {
    return gitLabStoreResult(
      readGitLabConfirmation(this.context, snapshotGitLabActor(actor), state),
    );
  }
  resume(actor: GitLabConnectionActor, state: string) {
    return gitLabStoreResult(
      readGitLabResume(this.context, snapshotGitLabActor(actor), state),
    );
  }
  invalidateLease(lease: GitLabConnectionLease) {
    return gitLabStoreResult(
      invalidateGitLabLease(this.context, snapshotGitLabLease(lease)),
    );
  }
  confirm(actor: GitLabConnectionActor, state: string) {
    return gitLabStoreResult(
      confirmGitLabConsent(this.context, snapshotGitLabActor(actor), state),
    );
  }
  cancel(actor: GitLabConnectionActor, state: string) {
    return gitLabStoreResult(
      cancelGitLabConsent(this.context, snapshotGitLabActor(actor), state),
    );
  }
  disconnect(actor: GitLabConnectionActor, expectedRevision: number | null) {
    return gitLabStoreResult(
      disconnectGitLabConnection(
        this.context,
        snapshotGitLabActor(actor),
        expectedRevision,
      ),
    );
  }
  lease(
    actor: GitLabConnectionActor,
    purpose: GitLabConnectionPurpose,
    resume?: GitLabResumeContext,
  ) {
    return gitLabStoreResult(
      leaseGitLabConnection(
        this.context,
        snapshotGitLabActor(actor),
        purpose,
        resume === undefined
          ? undefined
          : gitLabResume(resume, this.context.configuration, purpose),
      ),
    );
  }
  commitRefresh(
    actor: GitLabConnectionActor,
    claim: GitLabRefreshClaim,
    grant: GitLabConnectionGrant,
  ) {
    return gitLabStoreResult(
      commitGitLabRefresh(
        this.context,
        snapshotGitLabActor(actor),
        { ...claim },
        snapshotGitLabGrant(grant),
      ),
    );
  }
  failRefresh(claim: GitLabRefreshClaim) {
    return gitLabStoreResult(failGitLabRefresh(this.context, { ...claim }));
  }
  assertLease(actor: GitLabConnectionActor, lease: GitLabConnectionLease) {
    const capturedActor = snapshotGitLabActor(actor),
      capturedLease = snapshotGitLabLease(lease);
    return this.context.prisma.$transaction((tx) =>
      this.assertLeaseInTransaction(tx, capturedActor, capturedLease),
    );
  }
  assertLeaseInTransaction(
    tx: Prisma.TransactionClient,
    actor: GitLabConnectionActor,
    lease: GitLabConnectionLease,
  ) {
    return gitLabStoreResult(
      assertGitLabLeaseInTransaction(
        tx,
        this.context,
        snapshotGitLabActor(actor),
        snapshotGitLabLease(lease),
      ),
    );
  }
  finishSetup(actor: GitLabConnectionActor, lease: GitLabConnectionLease) {
    return gitLabStoreResult(
      finishGitLabSetup(
        this.context,
        snapshotGitLabActor(actor),
        snapshotGitLabLease(lease),
      ),
    );
  }
  abandonSetup(actor: GitLabConnectionActor, expectedRevision: number | null) {
    return gitLabStoreResult(
      abandonGitLabSetup(
        this.context,
        snapshotGitLabActor(actor),
        expectedRevision,
      ),
    );
  }
}

/** Shared consent locks keep their original owner; expose this port's closed failure type. */
function gitLabStoreResult<Value>(result: Promise<Value>): Promise<Value> {
  return result.catch((error: unknown) => {
    if (error instanceof GitHubConnectionFailure)
      throw new GitLabConnectionFailure(error.code);
    throw error;
  });
}
