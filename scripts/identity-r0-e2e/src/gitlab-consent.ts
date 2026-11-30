/**
 * Drive GitLab's own sign-in and consent pages without intercepting callbacks.
 * Callback URLs and secret state stay private; only closed observations escape.
 */
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { gitLabTestProfile, type GitLabFixtureSeed } from "./gitlab-profile.ts";

/** Bind the actual browser authorization request to the fixed client and purpose. */
export function assertGitLabAuthorization(
  value: string,
  seed: GitLabFixtureSeed,
  scope: "read_api" | "api",
  callback: string,
): URL {
  const url = new URL(value);
  assert.equal(url.origin, gitLabTestProfile.providerInstance);
  assert.equal(url.pathname, "/oauth/authorize");
  assert.equal(url.username, "");
  assert.equal(url.password, "");
  assert.equal(url.hash, "");
  const expected: Readonly<Record<string, string>> = {
    client_id: seed.configuration.clientId,
    redirect_uri: callback,
    response_type: "code",
    code_challenge_method: "S256",
    scope,
  };
  for (const [key, field] of Object.entries(expected)) {
    assert.deepEqual(url.searchParams.getAll(key), [field]);
  }
  for (const key of ["code_challenge", "state"]) {
    assert.equal(url.searchParams.getAll(key).length, 1);
    assert.match(url.searchParams.get(key) ?? "", /^[A-Za-z0-9_-]{43,128}$/u);
  }
  assert.equal(url.searchParams.has("access_token"), false);
  assert.equal(url.searchParams.has("client_secret"), false);
  assert.equal(url.searchParams.has("code_verifier"), false);
  return url;
}

/** Use native credentials only on the pinned local GitLab sign-in form. */
export async function finishGitLabConsent(input: {
  readonly page: Page;
  readonly seed: GitLabFixtureSeed;
  readonly callbackUrl: string;
  readonly productReturnPath?: "/connections/gitlab" | "/setup/gitlab";
  readonly approve: boolean;
  readonly requireConsent: boolean;
  readonly screenshot?: string;
  readonly signal: AbortSignal;
}): Promise<{ readonly consentShown: boolean }> {
  const { page, seed } = input;
  assert.ok(
    [
      gitLabTestProfile.productCallbackUrl,
      gitLabTestProfile.protocolCallbackUrl,
    ].some((allowed) => allowed === input.callbackUrl),
  );
  const callback = new URL(input.callbackUrl);
  if (input.productReturnPath !== undefined)
    assert.equal(input.callbackUrl, gitLabTestProfile.productCallbackUrl);
  const atCallback = (url: URL): boolean =>
    url.origin === callback.origin &&
    url.pathname === (input.productReturnPath ?? callback.pathname);
  input.signal.throwIfAborted();
  let here = new URL(page.url());
  if (atCallback(here)) {
    assert.ok(
      input.approve && !input.requireConsent,
      "gitlab_fixture_consent_was_skipped",
    );
    return { consentShown: false };
  }
  assert.equal(here.origin, gitLabTestProfile.providerInstance);
  if (here.pathname === "/users/sign_in") {
    const form = page.locator('form[action="/users/sign_in"]');
    await form.locator('input[name="user[login]"]').fill(seed.nativeUser.login);
    await form
      .locator('input[name="user[password]"]')
      .fill(seed.nativeUser.password);
    await Promise.all([
      page.waitForURL(
        (url) =>
          atCallback(url) ||
          (url.origin === gitLabTestProfile.providerInstance &&
            url.pathname === "/oauth/authorize"),
      ),
      form.getByRole("button", { name: "Sign in", exact: true }).click(),
    ]);
  }
  input.signal.throwIfAborted();
  here = new URL(page.url());
  if (atCallback(here)) {
    assert.ok(
      input.approve && !input.requireConsent,
      "gitlab_fixture_consent_was_skipped",
    );
    return { consentShown: false };
  }
  assert.equal(here.origin, gitLabTestProfile.providerInstance);
  assert.equal(here.pathname, "/oauth/authorize");
  const authorize = page.getByRole("button", {
    name: "Authorize ReviewRouter owned OAuth TEST",
    exact: true,
  });
  await authorize.waitFor({ state: "visible" });
  assert.equal(await authorize.isEnabled(), true);
  await page
    .getByText("ReviewRouter owned OAuth TEST", { exact: false })
    .first()
    .waitFor();
  if (input.screenshot !== undefined)
    await page.screenshot({ path: input.screenshot, fullPage: true });
  input.signal.throwIfAborted();
  await Promise.all([
    page.waitForURL(atCallback),
    input.approve
      ? authorize.click()
      : page.getByRole("button", { name: "Cancel", exact: true }).click(),
  ]);
  input.signal.throwIfAborted();
  return { consentShown: true };
}
