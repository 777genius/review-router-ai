import type { GitLabConnectionDependencies } from "../ports/gitlab-connection-store-port";
import type {
  GitLabConnectionClaim,
  GitLabConnectionConfiguration,
  GitLabDiscoveryGrant,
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
): Promise<string> {
  validateRevision(expectedRevision);
  const actor = await readActor(dependencies);
  const configuration = { ...dependencies.configuration };
  const start = dependencies.oauth.begin();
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
    assertGrant(grant, configuration);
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
  dependencies: GitLabConnectionDependencies,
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

async function readActor(
  dependencies: GitLabConnectionDependencies,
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
  dependencies: GitLabConnectionDependencies,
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

function assertGrant(
  grant: GitLabDiscoveryGrant,
  configuration: GitLabConnectionConfiguration,
): void {
  if (
    grant.sourceBaseUrl !== configuration.sourceBaseUrl ||
    grant.scope !== "read_api" ||
    !/^[1-9][0-9]{0,19}$/u.test(grant.externalUserId) ||
    !grant.login ||
    grant.login.length > 255 ||
    /[\u0000-\u001f\u007f]/u.test(grant.login) ||
    !grant.accessToken ||
    grant.accessToken.length > 16_384 ||
    !grant.refreshToken ||
    grant.refreshToken.length > 16_384 ||
    !Number.isFinite(grant.accessTokenExpiresAt.getTime()) ||
    grant.accessTokenExpiresAt.getTime() <= Date.now()
  ) {
    throw new Error("gitlab_connection_provider_invalid");
  }
}
