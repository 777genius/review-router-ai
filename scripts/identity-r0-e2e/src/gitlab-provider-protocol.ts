/**
 * Real GitLab OAuth protocol observations over the owned native HTTP service.
 * These sink-client controls do not impersonate a product callback or prove an
 * authenticated ReviewRouter session. Product consent is exercised separately.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import type { Browser } from "playwright-core";
import {
  gitLabTestProfile,
  gitLabProtocolCases,
  type GitLabFixtureSeed,
} from "./gitlab-profile.ts";
import { gitLabRequest, positiveId, record, secret } from "./gitlab-http.ts";
import { openGitLabBrowserContext } from "./gitlab-browser-context.ts";
import {
  assertGitLabAuthorization,
  finishGitLabConsent,
} from "./gitlab-consent.ts";
import { startGitLabProtocolCallback } from "./gitlab-callback.ts";
import type { GitLabOAuthFixture } from "./gitlab-fixture.ts";

interface NativeGrant {
  readonly access: string;
  readonly refresh: string;
  readonly expiresAt: number;
}

/** Get a real authorization code using the provider's own browser controls. */
async function authorizationCode(
  browser: Browser,
  seed: GitLabFixtureSeed,
  signal: AbortSignal,
): Promise<{ readonly code: string; readonly verifier: string }> {
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const callback = await startGitLabProtocolCallback(state, signal);
  let owner: Awaited<ReturnType<typeof openGitLabBrowserContext>> | undefined;
  let outcome:
    | {
        readonly ok: true;
        readonly value: { readonly code: string; readonly verifier: string };
      }
    | { readonly ok: false; readonly error: unknown };
  try {
    owner = await openGitLabBrowserContext(browser);
    const url = new URL("/oauth/authorize", gitLabTestProfile.providerInstance);
    for (const [name, value] of Object.entries({
      client_id: seed.configuration.clientId,
      redirect_uri: gitLabTestProfile.protocolCallbackUrl,
      response_type: "code",
      scope: "read_api",
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    }))
      url.searchParams.set(name, value);
    assertGitLabAuthorization(
      url.href,
      seed,
      "read_api",
      gitLabTestProfile.protocolCallbackUrl,
    );
    const page = await owner.context.newPage();
    await page.goto(url.href);
    await finishGitLabConsent({
      page,
      seed,
      callbackUrl: gitLabTestProfile.protocolCallbackUrl,
      approve: true,
      requireConsent: false,
      signal,
    });
    const code = await callback.code;
    signal.throwIfAborted();
    outcome = { ok: true, value: { code, verifier } };
  } catch (error) {
    outcome = { ok: false, error };
  }
  const results = await Promise.allSettled([
    ...(owner === undefined ? [] : [owner.close()]),
    callback.close(),
  ]);
  const cleanup = results.flatMap((value) =>
    value.status === "rejected" ? [value.reason as unknown] : [],
  );
  if (cleanup.length > 0)
    throw new AggregateError(
      outcome.ok ? cleanup : [outcome.error, ...cleanup],
      "gitlab_fixture_native_oauth_cleanup_failed",
      { cause: cleanup[0] },
    );
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

/** Read native owner/client/scope and finite expiry before admitting a grant. */
async function admit(
  body: unknown,
  startedAt: number,
  seed: GitLabFixtureSeed,
  signal: AbortSignal,
): Promise<NativeGrant> {
  const value = record(body);
  assert.equal(typeof value.token_type, "string");
  assert.equal(String(value.token_type).toLowerCase(), "bearer");
  const access = secret(value.access_token);
  const refresh = secret(value.refresh_token);
  assert.ok(
    typeof value.expires_in === "number" &&
      Number.isSafeInteger(value.expires_in) &&
      value.expires_in > 0 &&
      value.expires_in <= 2_147_483_647,
  );
  const tokenDeadline = startedAt + value.expires_in * 1000;
  const infoStart = Date.now();
  const info = await gitLabRequest({
    path: "/oauth/token/info",
    token: { kind: "bearer", value: access },
    signal,
  });
  assert.equal(info.status, 200);
  const observed = record(info.value);
  assert.equal(positiveId(observed.resource_owner_id), seed.nativeUser.id);
  assert.equal(record(observed.application).uid, seed.configuration.clientId);
  assert.deepEqual(observed.scope, ["read_api"]);
  assert.ok(
    typeof observed.expires_in === "number" &&
      Number.isSafeInteger(observed.expires_in) &&
      observed.expires_in > 0 &&
      observed.expires_in <= 2_147_483_647,
  );
  const expiresAt = Math.min(
    tokenDeadline,
    infoStart + observed.expires_in * 1000,
  );
  const user = await gitLabRequest({
    path: "/api/v4/user",
    token: { kind: "bearer", value: access },
    signal,
  });
  assert.equal(user.status, 200);
  assert.equal(positiveId(record(user.value).id), seed.nativeUser.id);
  assert.equal(record(user.value).username, seed.nativeUser.login);
  signal.throwIfAborted();
  assert.ok(Date.now() < expiresAt, "gitlab_fixture_original_token_deadline");
  return { access, refresh, expiresAt };
}

/** Use confidential client_secret_post once, without mixing authentication modes. */
async function exchange(
  seed: GitLabFixtureSeed,
  code: string,
  verifier: string,
  signal: AbortSignal,
) {
  return gitLabRequest({
    path: "/oauth/token",
    method: "POST",
    signal,
    body: new URLSearchParams({
      client_id: seed.configuration.clientId,
      client_secret: seed.clientSecret,
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      redirect_uri: gitLabTestProfile.protocolCallbackUrl,
    }),
  });
}

/** Qualify four native provider controls without exporting credentials or bodies. */
export async function exerciseGitLabProviderProtocol(input: {
  readonly fixture: GitLabOAuthFixture;
  readonly browser: Browser;
  readonly signal: AbortSignal;
  readonly complete: (name: (typeof gitLabProtocolCases)[number]) => void;
}): Promise<{
  readonly cases: readonly string[];
  readonly nativeProvider: true;
}> {
  const { fixture, browser, signal } = input;
  const seed = fixture.seed;
  const cases: string[] = [];
  const fresh = async (): Promise<NativeGrant> => {
    await fixture.assertRunning();
    const authorization = await authorizationCode(browser, seed, signal);
    const started = Date.now();
    const result = await exchange(
      seed,
      authorization.code,
      authorization.verifier,
      signal,
    );
    assert.equal(result.status, 200);
    return admit(result.value, started, seed, signal);
  };
  await fixture.assertRunning();
  const wrong = await authorizationCode(browser, seed, signal);
  const rejected = await exchange(
    seed,
    wrong.code,
    randomBytes(32).toString("base64url"),
    signal,
  );
  assert.equal(rejected.status, 400);
  assert.equal(record(rejected.value).error, "invalid_grant");
  signal.throwIfAborted();
  await fixture.assertRunning();
  cases.push(gitLabProtocolCases[0]);
  input.complete(gitLabProtocolCases[0]);

  const one = await authorizationCode(browser, seed, signal);
  const oneStart = Date.now();
  const first = await exchange(seed, one.code, one.verifier, signal);
  assert.equal(first.status, 200);
  await admit(first.value, oneStart, seed, signal);
  const replay = await exchange(seed, one.code, one.verifier, signal);
  assert.equal(replay.status, 400);
  assert.equal(record(replay.value).error, "invalid_grant");
  signal.throwIfAborted();
  await fixture.assertRunning();
  cases.push(gitLabProtocolCases[1]);
  input.complete(gitLabProtocolCases[1]);

  const old = await fresh();
  const refreshBody = (value: string) =>
    new URLSearchParams({
      client_id: seed.configuration.clientId,
      client_secret: seed.clientSecret,
      grant_type: "refresh_token",
      refresh_token: value,
      redirect_uri: gitLabTestProfile.protocolCallbackUrl,
    });
  const refreshStart = Date.now();
  const renewed = await gitLabRequest({
    path: "/oauth/token",
    method: "POST",
    body: refreshBody(old.refresh),
    signal,
  });
  assert.equal(renewed.status, 200);
  const current = await admit(renewed.value, refreshStart, seed, signal);
  assert.notEqual(current.access, old.access);
  assert.notEqual(current.refresh, old.refresh);
  const oldAccess = await gitLabRequest({
    path: "/api/v4/user",
    token: { kind: "bearer", value: old.access },
    signal,
  });
  assert.equal(oldAccess.status, 401);
  const oldRefresh = await gitLabRequest({
    path: "/oauth/token",
    method: "POST",
    body: refreshBody(old.refresh),
    signal,
  });
  assert.equal(oldRefresh.status, 400);
  assert.equal(record(oldRefresh.value).error, "invalid_grant");
  signal.throwIfAborted();
  await fixture.assertRunning();
  cases.push(gitLabProtocolCases[2]);
  input.complete(gitLabProtocolCases[2]);

  const readOnly = await fresh();
  const request = {
    path: "/api/v4/projects/" + seed.sourceProject.id,
    token: { kind: "bearer" as const, value: readOnly.access },
    signal,
  };
  const before = await gitLabRequest(request);
  assert.equal(before.status, 200);
  const refusal = await gitLabRequest({
    ...request,
    method: "PUT",
    body: { description: "This write must be refused." },
  });
  assert.equal(refusal.status, 403);
  const after = await gitLabRequest(request);
  assert.equal(after.status, 200);
  assert.equal(
    record(after.value).description,
    record(before.value).description,
  );
  signal.throwIfAborted();
  assert.ok(Date.now() < readOnly.expiresAt);
  signal.throwIfAborted();
  await fixture.assertRunning();
  cases.push(gitLabProtocolCases[3]);
  input.complete(gitLabProtocolCases[3]);
  await fixture.assertRunning();
  assert.deepEqual(cases, [...gitLabProtocolCases]);
  return { cases, nativeProvider: true };
}
