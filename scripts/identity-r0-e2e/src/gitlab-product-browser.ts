/**
 * Actual ReviewRouter GitLab consent, discovery and installation browser cases.
 * Every case starts through the existing central sign-in UI; no token, session,
 * provider response or principal is injected. SQL is an observation only.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import type { Pool } from "pg";
import type { Browser, Page, Response, Locator } from "playwright-core";
import { origin } from "./config.ts";
import { loginThroughUi } from "./actual-web-protocol.ts";
import { openGitLabBrowserContext } from "./gitlab-browser-context.ts";
import {
  assertGitLabAuthorization,
  finishGitLabConsent,
} from "./gitlab-consent.ts";
import {
  gitLabProductCases,
  gitLabTestProfile,
  type GitLabFixtureSeed,
} from "./gitlab-profile.ts";
import type { GitLabOAuthFixture } from "./gitlab-fixture.ts";
import { record } from "./gitlab-http.ts";
import {
  captureGitLabProductWitness,
  assertGitLabProductWitness,
  readGitLabGrants,
  assertGitLabActiveGrant,
  assertGitLabIntent,
  readGitLabInstalledInventory,
} from "./gitlab-product-state.ts";

/** Observe one real product JSON response without retaining its private payload. */
async function responseJson(
  response: Response,
): Promise<Record<string, unknown>> {
  assert.equal(response.status(), 200);
  const body = await response.body();
  assert.ok(body.length <= 262_144, "gitlab_fixture_product_response_limit");
  return record(JSON.parse(body.toString("utf8")));
}

/** Check the committed local continuation, including saved workspace and nonce. */
function assertReturn(
  page: Page,
  workspaceId: string | null,
  state: string,
  result: "confirm" | "declined" | "connected",
): void {
  const url = new URL(page.url());
  assert.equal(url.origin, origin);
  assert.equal(
    url.pathname,
    workspaceId === null ? "/connections/gitlab" : "/setup/gitlab",
  );
  assert.deepEqual(
    [...url.searchParams.keys()].sort(),
    (workspaceId === null
      ? ["consent", "gitlabResult"]
      : ["consent", "gitlabResult", "workspaceId"]
    ).sort(),
  );
  assert.equal(url.searchParams.get("gitlabResult"), result);
  assert.equal(url.searchParams.get("consent"), state);
  assert.equal(url.searchParams.get("workspaceId"), workspaceId);
}

/** Follow the product form through native GitLab consent and a real callback. */
async function consent(input: {
  readonly page: Page;
  readonly seed: GitLabFixtureSeed;
  readonly purpose: "inventory" | "setup";
  readonly workspaceId: string | null;
  readonly approve: boolean;
  readonly signal: AbortSignal;
  readonly screenshot?: string;
}): Promise<string> {
  const { page, seed } = input;
  const requestPromise = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.origin === gitLabTestProfile.providerInstance &&
      url.pathname === "/oauth/authorize" &&
      request.method() === "GET" &&
      request.isNavigationRequest() &&
      request.frame() === page.mainFrame()
    );
  });
  const [request] = await Promise.all([
    requestPromise,
    page
      .getByRole("button", {
        name:
          input.purpose === "inventory"
            ? "Connect GitLab"
            : "Authorize installation changes",
        exact: true,
      })
      .click(),
  ]);
  const authorization = assertGitLabAuthorization(
    request.url(),
    seed,
    input.purpose === "inventory" ? "read_api" : "api",
    gitLabTestProfile.productCallbackUrl,
  );
  const state = authorization.searchParams.get("state");
  assert.ok(state !== null);
  await page.waitForURL(
    (url) => url.origin === gitLabTestProfile.providerInstance,
  );
  const callbackResponse = page.waitForResponse((response) => {
    const request = response.request();
    const url = new URL(request.url());
    return (
      url.href.startsWith(gitLabTestProfile.productCallbackUrl + "?") &&
      url.origin === origin &&
      url.pathname === "/api/connections/gitlab/callback" &&
      request.method() === "GET" &&
      request.isNavigationRequest() &&
      request.frame() === page.mainFrame()
    );
  });
  const [callback, observed] = await Promise.all([
    callbackResponse,
    finishGitLabConsent({
      page,
      seed,
      callbackUrl: gitLabTestProfile.productCallbackUrl,
      productReturnPath:
        input.workspaceId === null ? "/connections/gitlab" : "/setup/gitlab",
      approve: input.approve,
      requireConsent: true,
      signal: input.signal,
      ...(input.screenshot === undefined
        ? {}
        : { screenshot: input.screenshot }),
    }),
  ]);
  assert.equal(observed.consentShown, true);
  assert.equal(callback.status(), 303);
  assert.equal(callback.headers()["cache-control"], "no-store");
  const returned = new URL(callback.request().url());
  assert.equal(returned.searchParams.get("state"), state);
  assert.equal(returned.searchParams.has("code"), input.approve);
  assert.equal(
    returned.searchParams.get("error"),
    input.approve ? null : "access_denied",
  );
  assertReturn(
    page,
    input.workspaceId,
    state,
    input.approve ? "confirm" : "declined",
  );
  input.signal.throwIfAborted();
  return state;
}

/** Explicit local confirmation commits the staged native grant exactly once. */
async function confirm(
  page: Page,
  purpose: "inventory" | "setup",
  workspaceId: string,
  state: string,
): Promise<void> {
  await page
    .getByRole("heading", { name: "Confirm this GitLab account", exact: true })
    .waitFor();
  await Promise.all([
    page.waitForURL(
      (url) =>
        url.origin === origin &&
        url.pathname === "/setup/gitlab" &&
        url.searchParams.get("gitlabResult") === "connected",
    ),
    page
      .getByRole("button", {
        name:
          purpose === "inventory"
            ? "Use this GitLab account"
            : "Allow these installation changes",
        exact: true,
      })
      .click(),
  ]);
  assertReturn(page, workspaceId, state, "connected");
}

/** Read the two owned native projects through the product's read_api discovery. */
async function discover(page: Page, seed: GitLabFixtureSeed): Promise<void> {
  const [response] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url() === origin + "/api/dashboard/gitlab/discover" &&
        response.request().method() === "POST",
    ),
    page.getByRole("button", { name: "Find projects", exact: true }).click(),
  ]);
  const body = await responseJson(response);
  assert.deepEqual(
    Object.keys(record(response.request().postDataJSON())).sort(),
    ["sourceUrl", "workspaceId"],
  );
  assert.ok(Array.isArray(body.projects));
  const projects = body.projects.map(record);
  assert.deepEqual(
    projects.map((value) => value.projectId).sort(),
    [seed.sourceProject.id, seed.controlProject.id].sort(),
  );
  assert.equal(
    record(body.source).baseUrl,
    seed.configuration.providerInstance,
  );
  assert.equal(record(body.source).inputPath, seed.group.path);
  await page
    .getByRole("heading", { name: "Select repositories", exact: true })
    .waitFor();
}

/** Use visible labelled checkboxes without replacing the saved project choice. */
function projectCheckbox(page: Page, fullName: string): Locator {
  return page
    .locator("label")
    .filter({ has: page.getByText(fullName, { exact: true }) })
    .getByRole("checkbox");
}

/** Four genuine product cases preserve original central deadlines and local assets. */
export async function exerciseGitLabProductBrowser(input: {
  readonly fixture: GitLabOAuthFixture;
  readonly browser: Browser;
  readonly database: Pool;
  readonly screens: string;
  readonly signal: AbortSignal;
  readonly complete: (name: (typeof gitLabProductCases)[number]) => void;
}): Promise<{
  readonly cases: readonly string[];
  readonly productCallbacks: 3;
  readonly centralSessions: 4;
}> {
  const { fixture, browser, database, screens, signal } = input;
  const seed = fixture.seed;
  const sourceUrl = seed.configuration.providerInstance + "/" + seed.group.path;
  const completed: string[] = [];
  let userId: string | undefined;
  let installed: string | undefined;
  for (const name of gitLabProductCases) {
    await fixture.assertRunning();
    const owner = await openGitLabBrowserContext(browser);
    let failed = false;
    let primary: unknown;
    try {
      const login = await loginThroughUi(owner.context, "existing-bound");
      assert.equal(login.callbackStatus, 302);
      const page = login.page;
      const original = await captureGitLabProductWitness(
        database,
        owner.context,
        signal,
      );
      if (userId === undefined) userId = original.session.user_id;
      assert.equal(original.session.user_id, userId);
      const setup =
        origin +
        "/setup/gitlab?workspaceId=" +
        encodeURIComponent(original.workspaceId);
      if (name === "gitlab-product-decline-preserves-central-session") {
        const before = await readGitLabGrants(database, original, seed);
        assert.deepEqual(before, []);
        await page.goto(origin + "/connections/gitlab");
        const state = await consent({
          page,
          seed,
          purpose: "inventory",
          workspaceId: null,
          approve: false,
          signal,
        });
        await page
          .getByText(
            "GitLab authorization was cancelled. Your existing connection and sign-in are unchanged.",
            { exact: true },
          )
          .waitFor();
        await assertGitLabIntent({
          database,
          original,
          seed,
          state,
          status: "cancelled",
          purpose: "inventory",
          workspaceId: null,
          sourceUrl: null,
          projectIds: [],
        });
        assert.deepEqual(
          await readGitLabGrants(database, original, seed),
          before,
        );
        await page.screenshot({
          path: join(screens, "gitlab-declined-still-signed-in.png"),
          fullPage: true,
        });
      } else if (
        name === "gitlab-product-inventory-consent-resumes-discovery"
      ) {
        await page.goto(setup);
        await page.locator("#gitlab-source-url").fill(sourceUrl);
        const state = await consent({
          page,
          seed,
          purpose: "inventory",
          workspaceId: original.workspaceId,
          approve: true,
          signal,
          screenshot: join(screens, "gitlab-native-consent.png"),
        });
        assert.equal(
          await page.locator("#gitlab-source-url").inputValue(),
          sourceUrl,
        );
        assert.deepEqual(await readGitLabGrants(database, original, seed), []);
        await assertGitLabIntent({
          database,
          original,
          seed,
          state,
          status: "confirming",
          purpose: "inventory",
          workspaceId: original.workspaceId,
          sourceUrl,
          projectIds: [],
        });
        await confirm(page, "inventory", original.workspaceId, state);
        await assertGitLabIntent({
          database,
          original,
          seed,
          state,
          status: "completed",
          purpose: "inventory",
          workspaceId: original.workspaceId,
          sourceUrl,
          projectIds: [],
        });
        assertGitLabActiveGrant(
          await readGitLabGrants(database, original, seed),
          "inventory",
          original,
          seed,
        );
        assert.equal(
          await page.locator("#gitlab-source-url").inputValue(),
          sourceUrl,
        );
        await discover(page, seed);
        assert.equal(
          await page.locator("#gitlab-review-token").inputValue(),
          "",
        );
        await page.screenshot({
          path: join(screens, "gitlab-inventory-connected.png"),
          fullPage: true,
        });
      } else if (
        name === "gitlab-product-setup-consent-provisions-owned-project"
      ) {
        await page.goto(setup);
        await page.locator("#gitlab-source-url").fill(sourceUrl);
        const inventory = assertGitLabActiveGrant(
          await readGitLabGrants(database, original, seed),
          "inventory",
          original,
          seed,
        );
        await discover(page, seed);
        await projectCheckbox(page, seed.controlProject.path).uncheck();
        assert.equal(
          await projectCheckbox(page, seed.sourceProject.path).isChecked(),
          true,
        );
        const state = await consent({
          page,
          seed,
          purpose: "setup",
          workspaceId: original.workspaceId,
          approve: true,
          signal,
        });
        assert.equal(
          await page.locator("#gitlab-source-url").inputValue(),
          sourceUrl,
        );
        await assertGitLabIntent({
          database,
          original,
          seed,
          state,
          status: "confirming",
          purpose: "setup",
          workspaceId: original.workspaceId,
          sourceUrl,
          projectIds: [seed.sourceProject.id],
        });
        assert.equal(
          (await readGitLabGrants(database, original, seed)).filter(
            (row) => row.purpose === "setup",
          ).length,
          0,
        );
        await confirm(page, "setup", original.workspaceId, state);
        const setupGrant = assertGitLabActiveGrant(
          await readGitLabGrants(database, original, seed),
          "setup",
          original,
          seed,
        );
        assert.equal(setupGrant.inventoryRevision, inventory.revision);
        assert.deepEqual(setupGrant.setupContext, {
          workspaceId: original.workspaceId,
          sourceUrl,
          projectIds: [seed.sourceProject.id],
        });
        await discover(page, seed);
        assert.equal(
          await projectCheckbox(page, seed.sourceProject.path).isChecked(),
          true,
        );
        assert.equal(
          await projectCheckbox(page, seed.controlProject.path).isChecked(),
          false,
        );
        const reviewCredential = page.getByLabel(
          "Project or group review token",
          { exact: true },
        );
        const install = page.getByRole("button", {
          name: "Install ReviewRouter",
          exact: true,
        });
        assert.equal(await reviewCredential.inputValue(), "");
        assert.equal(await reviewCredential.getAttribute("type"), "password");
        assert.ok(await install.isDisabled(), "gitlab_fixture_review_required");
        await page.screenshot({
          path: join(screens, "gitlab-setup-resumed.png"),
          fullPage: true,
        });
        await reviewCredential.fill(seed.reviewToken);
        assert.ok(await install.isEnabled(), "gitlab_fixture_review_ready");
        await reviewCredential.focus();
        await page.keyboard.press("Tab");
        assert.ok(
          await install.evaluate(
            (element) => element === document.activeElement,
          ),
          "gitlab_fixture_review_keyboard",
        );
        const [response, commandRequest] = await Promise.all([
          page.waitForResponse(
            (response) =>
              response.url() === origin + "/api/dashboard/gitlab/install" &&
              response.request().method() === "POST",
          ),
          page.waitForRequest(
            (request) =>
              request.url() ===
                origin + "/api/dashboard/gitlab/codex-command" &&
              request.method() === "POST",
          ),
          install.click(),
        ]);
        const result = await responseJson(response);
        const installationBody = record(response.request().postDataJSON());
        assert.deepEqual(Object.keys(installationBody).sort(), [
          "reviewToken",
          "selectedProjectIds",
          "sourceUrl",
          "workspaceId",
        ]);
        assert.ok(
          installationBody.reviewToken === seed.reviewToken,
          "gitlab_fixture_review_credential_bound",
        );
        const commandBody = record(commandRequest.postDataJSON());
        assert.deepEqual(Object.keys(commandBody).sort(), [
          "installationId",
          "workspaceId",
        ]);
        assert.ok(
          commandBody.workspaceId === original.workspaceId &&
            commandBody.installationId === result.installationId,
          "gitlab_fixture_codex_request_minimal",
        );
        assert.equal(result.requested, 1);
        assert.equal(result.succeeded, 1);
        assert.equal(result.failed, 0);
        assert.deepEqual(result.setupMergeRequests, []);
        await page
          .getByRole("heading", { name: "GitLab is connected", exact: true })
          .waitFor();
        assert.ok(
          !(await page.locator("body").innerText()).includes(seed.reviewToken),
          "gitlab_fixture_review_credential_hidden",
        );
        const rows = await readGitLabGrants(database, original, seed);
        assertGitLabActiveGrant(rows, "inventory", original, seed);
        const spent = rows.find((row) => row.purpose === "setup");
        assert.ok(spent !== undefined);
        assert.equal(spent.status, "revoked");
        assert.equal(spent.hasAccess, false);
        assert.equal(spent.hasRefresh, false);
        assert.ok(spent.revision > setupGrant.revision);
        await fixture.assertInstalled();
        installed = await readGitLabInstalledInventory(
          database,
          original,
          seed,
        );
        await page.screenshot({
          path: join(screens, "gitlab-installation-complete.png"),
          fullPage: true,
        });
      } else {
        assert.equal(
          name,
          "gitlab-product-disconnect-preserves-central-session",
        );
        assert.ok(installed !== undefined);
        assert.equal(
          await readGitLabInstalledInventory(database, original, seed),
          installed,
        );
        await page.goto(origin + "/connections/gitlab");
        await page
          .getByRole("button", { name: "Disconnect GitLab", exact: true })
          .click();
        await page
          .getByText(
            "Your GitLab grant is disconnected. Sign-in, workspaces and installed repositories are unchanged.",
            { exact: true },
          )
          .waitFor();
        const rows = await readGitLabGrants(database, original, seed);
        assert.equal(rows.length, 2);
        for (const row of rows) {
          assert.equal(row.status, "revoked");
          assert.equal(row.hasAccess, false);
          assert.equal(row.hasRefresh, false);
        }
        assert.equal(
          await readGitLabInstalledInventory(database, original, seed),
          installed,
        );
        await fixture.assertInstalled();
      }
      await assertGitLabProductWitness(
        database,
        owner.context,
        original,
        signal,
      );
      await fixture.assertRunning();
      signal.throwIfAborted();
      assert.ok(
        Date.now() < original.deadline,
        "gitlab_fixture_original_session_deadline",
      );
    } catch (error) {
      failed = true;
      primary = error;
    }
    try {
      await owner.close();
    } catch (cleanup) {
      throw new AggregateError(
        failed ? [primary, cleanup] : [cleanup],
        "gitlab_fixture_product_cleanup_failed",
        { cause: cleanup },
      );
    }
    if (failed) throw primary;
    completed.push(name);
    input.complete(name);
  }
  assert.deepEqual(completed, [...gitLabProductCases]);
  return { cases: completed, productCallbacks: 3, centralSessions: 4 };
}
