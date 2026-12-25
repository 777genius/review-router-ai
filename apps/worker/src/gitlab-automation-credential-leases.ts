import {
  gitLabRefreshNotSent,
  PrismaGitLabAutomationStore,
  type GitLabAutomationIdentity,
  type GitLabAutomationProjectIdentity,
} from "@reviewrouter/features-auth/gitlab-connection";
import { ReviewRequestedIntentState } from "@reviewrouter/features-review-executions";
import type { GitLabDispatchCredentialLeases } from "./gitlab-review-dispatch-authority";
import type { GitLabWorkerInstances } from "./gitlab-worker-instances";

/** Uses the existing OAuth refresh protocol without a browser session. */
export class GitLabAutomationCredentialLeases implements GitLabDispatchCredentialLeases {
  constructor(
    private readonly store: Pick<
      PrismaGitLabAutomationStore,
      | "lease"
      | "commitRefresh"
      | "failRefresh"
      | "releaseRefresh"
      | "assertLease"
    >,
    private readonly instances: Pick<GitLabWorkerInstances, "connection">,
  ) {}

  async acquire(
    input: Parameters<GitLabDispatchCredentialLeases["acquire"]>[0],
  ) {
    const { intent, scope, signal } = input;
    const identity: GitLabAutomationIdentity = {
      requestId: intent.requestId,
      workspaceId: intent.workspaceId,
      repositoryConnectionId: intent.repositoryConnectionId,
      scmRepositoryIdentityId: intent.scmRepositoryIdentityId,
      projectId: scope.projectId,
      userId: scope.userId,
      authorizationId: scope.authorizationId,
      externalUserId: scope.externalUserId,
      sourceBaseUrl: scope.sourceBaseUrl,
      intentState: intent.state,
      intentVersion: intent.version,
      purpose:
        intent.state === ReviewRequestedIntentState.Superseded ||
        intent.state === ReviewRequestedIntentState.Terminal
          ? "cleanup"
          : "active",
    };
    return this.acquireIdentity(identity, signal);
  }

  /** An event must be scoped to a selected project before its first intent exists. */
  async acquireProject(
    identity: GitLabAutomationProjectIdentity,
    signal?: AbortSignal,
  ) {
    return this.acquireIdentity(identity, signal);
  }

  private async acquireIdentity(
    identity: GitLabAutomationIdentity | GitLabAutomationProjectIdentity,
    signal?: AbortSignal,
  ) {
    signal?.throwIfAborted();
    const { configuration, oauth, instance } =
      await this.instances.connection(identity);
    let lease = await this.store.lease(identity, configuration);
    if (lease.kind === "refresh") {
      const claim = lease;
      try {
        signal?.throwIfAborted();
        const grant = await oauth.refresh(claim);
        signal?.throwIfAborted();
        await this.store.commitRefresh(identity, configuration, claim, grant);
      } catch (error) {
        if (error instanceof Error && error.message === gitLabRefreshNotSent) {
          await this.store.releaseRefresh(claim);
          throw error;
        }
        await this.store.failRefresh(claim);
        throw error;
      }
      // The provider refresh token rotates. Never repeat it on an uncertain
      // response, including cancellation after the provider call.
      lease = await this.store.lease(identity, configuration);
      if (lease.kind === "refresh") {
        await this.store.failRefresh(lease);
        throw new Error("gitlab_connection_reconnect_required");
      }
    }
    signal?.throwIfAborted();
    const current = lease;
    return {
      /** The only host this token may be sent to. */
      instance,
      userId: current.userId,
      authorizationId: current.authorizationId,
      revision: current.revision,
      externalUserId: current.externalUserId,
      accessToken: current.accessToken,
      accessTokenExpiresAt: current.accessTokenExpiresAt,
      assertCurrent: async () => {
        signal?.throwIfAborted();
        await this.store.assertLease(identity, configuration, current);
        signal?.throwIfAborted();
      },
    };
  }
}
