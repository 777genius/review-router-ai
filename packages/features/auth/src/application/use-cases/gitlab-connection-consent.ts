import type { GitLabConnectionDependencies } from "../ports/gitlab-connection-store-port";
import {
  gitLabRefreshNotSent,
  validateGitLabDiscoveryGrant,
  type GitLabConnectionClaim,
  type GitLabConnectionConfiguration,
  type GitLabConnectionLease,
  type GitLabConnectionScope,
} from "../../domain/gitlab-connection";
import {
  hasLiveScmConsentAuthority,
  sameScmConsentGeneration,
  type ScmConsentActor,
} from "../../domain/scm-consent-actor";

type CallbackResult =
  | { readonly kind: "code"; readonly code: string }
  | { readonly kind: "declined" }
  | { readonly kind: "failed" };

export async function beginGitLabConnection(
  expectedRevision: number | null,
  dependencies: GitLabConnectionDependencies,
  scope: GitLabConnectionScope = "read_api",
): Promise<string> {
  validateRevision(expectedRevision);
  const actor = await readActor(dependencies);
  const configuration = { ...dependencies.configuration };
  if (scope !== "read_api" && scope !== "api")
    throw new Error("gitlab_connection_unavailable");
  const start = dependencies.oauth.begin(scope);
  if (start.scope !== scope) throw new Error("gitlab_connection_unavailable");
  await dependencies.store.prepare({
    actor,
    configuration,
    expectedRevision,
    start,
  });
  try {
    await recheckActor(actor, dependencies);
    return start.authorizationUrl;
  } catch (error) {
    await dependencies.store.cancel(start.state, actor);
    throw error;
  }
}

export async function completeGitLabConnection(
  input: { readonly state: string; readonly result: CallbackResult },
  dependencies: GitLabConnectionDependencies,
): Promise<{ readonly outcome: "connected" | "declined" }> {
  const state = input.state;
  const result = { ...input.result };
  if (!/^[A-Za-z0-9_-]{43}$/u.test(state)) {
    throw new Error("gitlab_connection_intent_unavailable");
  }
  const actor = await readActor(dependencies);
  const configuration = { ...dependencies.configuration };
  // The durable claim must precede the external, one-use code exchange.
  const claim = await dependencies.store.claim({ actor, configuration, state });
  try {
    assertClaim(claim, actor, configuration, state);
    await recheckActor(actor, dependencies);
    if (result.kind === "declined") {
      await dependencies.store.cancel(state, actor);
      await recheckActor(actor, dependencies);
      return { outcome: "declined" };
    }
    if (result.kind !== "code") {
      throw new Error("gitlab_connection_provider_unavailable");
    }
    const grant = await dependencies.oauth.exchange({
      state,
      code: result.code,
      claim,
    });
    if (grant.scope !== claim.scope)
      throw new Error("gitlab_connection_provider_unavailable");
    validateGitLabDiscoveryGrant(grant, configuration, new Date());
    await recheckActor(actor, dependencies);
    await dependencies.store.complete(claim, grant);
    await recheckActor(actor, dependencies);
    // Never expose a provider token or provider response to a route or UI.
    return { outcome: "connected" };
  } catch (error) {
    await dependencies.store.cancel(state, actor);
    throw error;
  }
}

export async function disconnectGitLabConnection(
  expectedRevision: number | null,
  dependencies: Omit<GitLabConnectionDependencies, "oauth">,
): Promise<void> {
  validateRevision(expectedRevision);
  const actor = await readActor(dependencies);
  await recheckActor(actor, dependencies);
  await dependencies.store.disconnect({
    actor,
    configuration: { ...dependencies.configuration },
    expectedRevision,
  });
  await recheckActor(actor, dependencies);
}

/** The callback receives server-only authority and must not serialize the lease. */
export async function withGitLabConnection<Value>(
  dependencies: GitLabConnectionDependencies,
  work: (
    lease: GitLabConnectionLease,
    assertCurrent: () => Promise<void>,
  ) => Promise<Value>,
): Promise<Value> {
  const actor = await readActor(dependencies);
  const configuration = { ...dependencies.configuration };
  let selected = await dependencies.store.lease(actor, configuration);
  if (selected.kind === "refresh") {
    const claim = selected;
    try {
      await recheckActor(actor, dependencies);
      const grant = await dependencies.oauth.refresh(claim);
      if (grant.scope !== claim.scope)
        throw new Error("gitlab_connection_provider_unavailable");
      validateGitLabDiscoveryGrant(grant, configuration, new Date());
      if (grant.externalUserId !== claim.externalUserId) {
        throw new Error("gitlab_connection_owner_conflict");
      }
      await recheckActor(actor, dependencies);
      await dependencies.store.commitRefresh(
        actor,
        configuration,
        claim,
        grant,
      );
    } catch (error) {
      if (error instanceof Error && error.message === gitLabRefreshNotSent) {
        await dependencies.store.releaseRefresh(claim);
        throw new Error("gitlab_connection_provider_unavailable", {
          cause: error,
        });
      }
      await dependencies.store.failRefresh(claim);
      throw error;
    }
    // Never automatically repeat a rotating refresh.
    selected = await dependencies.store.lease(actor, configuration);
    if (selected.kind === "refresh") {
      await dependencies.store.failRefresh(selected);
      throw new Error("gitlab_connection_reconnect_required");
    }
  }
  const lease = selected;
  const assertCurrent = async () => {
    await recheckActor(actor, dependencies);
    await dependencies.store.assertLease(actor, configuration, lease);
    await recheckActor(actor, dependencies);
  };
  await assertCurrent();
  let result: Value;
  try {
    result = await work(lease, assertCurrent);
  } catch (error) {
    if (error instanceof Error && error.message === "gitlab_api_error_401") {
      await dependencies.store.invalidateLease(lease);
      throw new Error("gitlab_connection_reconnect_required", { cause: error });
    }
    throw error;
  }
  await assertCurrent();
  return result;
}

async function readActor(
  dependencies: Pick<GitLabConnectionDependencies, "principals">,
): Promise<ScmConsentActor> {
  const actor = await dependencies.principals.read();
  if (
    actor === null ||
    !actor.userId ||
    actor.userId !== actor.userId.trim() ||
    actor.userId.length > 256 ||
    !hasLiveScmConsentAuthority(actor)
  ) {
    throw new Error("gitlab_connection_requires_sign_in");
  }
  return { ...actor };
}

async function recheckActor(
  expected: ScmConsentActor,
  dependencies: Pick<GitLabConnectionDependencies, "principals">,
): Promise<void> {
  const current = await readActor(dependencies);
  if (
    !sameScmConsentGeneration(expected, current) ||
    !hasLiveScmConsentAuthority(expected)
  ) {
    throw new Error("gitlab_connection_requires_sign_in");
  }
}

function validateRevision(revision: number | null): void {
  if (
    revision !== null &&
    (!Number.isSafeInteger(revision) ||
      revision < 0 ||
      revision > 2_147_483_645)
  ) {
    throw new Error("gitlab_connection_changed");
  }
}

function assertClaim(
  claim: GitLabConnectionClaim,
  actor: ScmConsentActor,
  configuration: GitLabConnectionConfiguration,
  state: string,
): void {
  validateRevision(claim.expectedRevision);
  if (
    claim.state !== state ||
    !sameScmConsentGeneration(actor, claim.actor) ||
    claim.configuration.clientId !== configuration.clientId ||
    claim.configuration.sourceBaseUrl !== configuration.sourceBaseUrl ||
    claim.configuration.callbackUrl !== configuration.callbackUrl
  ) {
    throw new Error("gitlab_connection_intent_unavailable");
  }
}
