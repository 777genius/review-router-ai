import {
  PrismaGitLabAutomationStore,
  type GitLabAutomationIdentity,
  type GitLabAutomationProjectIdentity,
  type GitLabConnectionConfiguration,
  type GitLabConnectionOAuthPort,
} from "@reviewrouter/features-auth/gitlab-connection";
import { ReviewRequestedIntentState } from "@reviewrouter/features-review-executions";
import type { GitLabDispatchCredentialLeases } from "./gitlab-review-dispatch-authority";

/** Uses the existing OAuth refresh protocol without a browser session. */
export class GitLabAutomationCredentialLeases implements GitLabDispatchCredentialLeases {
  constructor(
    private readonly store: Pick<
      PrismaGitLabAutomationStore,
      "lease" | "commitRefresh" | "failRefresh" | "assertLease"
    >,
    private readonly oauth: Pick<GitLabConnectionOAuthPort, "refresh">,
    private readonly configuration: GitLabConnectionConfiguration,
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
    let lease = await this.store.lease(identity, this.configuration);
    if (lease.kind === "refresh") {
      const claim = lease;
      try {
        signal?.throwIfAborted();
        const grant = await this.oauth.refresh(claim);
        signal?.throwIfAborted();
        await this.store.commitRefresh(
          identity,
          this.configuration,
          claim,
          grant,
        );
      } catch (error) {
        await this.store.failRefresh(claim);
        throw error;
      }
      // The provider refresh token rotates. Never repeat it on an uncertain
      // response, including cancellation after the provider call.
      lease = await this.store.lease(identity, this.configuration);
      if (lease.kind === "refresh") {
        await this.store.failRefresh(lease);
        throw new Error("gitlab_connection_reconnect_required");
      }
    }
    signal?.throwIfAborted();
    const current = lease;
    return {
      userId: current.userId,
      authorizationId: current.authorizationId,
      revision: current.revision,
      externalUserId: current.externalUserId,
      accessToken: current.accessToken,
      accessTokenExpiresAt: current.accessTokenExpiresAt,
      assertCurrent: async () => {
        signal?.throwIfAborted();
        await this.store.assertLease(identity, this.configuration, current);
        signal?.throwIfAborted();
      },
    };
  }
}
