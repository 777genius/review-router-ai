/** Actual Next routes/session/DB/App authentication and signed webhook → SSE → Chromium. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdir,
  readFile,
  realpath,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, URLSearchParams } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import { chromium, type Browser } from "playwright-core";
import { createPrismaClient } from "../../packages/platform/db/src/index.ts";
import {
  githubAppIdentityHash,
  githubObservationWebhookRecordType,
  githubObservationWebhookRecordVersion,
} from "../../packages/features/github-installations/src/index.ts";
import { registerGitHubWebhookRoutes } from "../../packages/features/github-installations/src/interface/http/register-github-webhook-routes.ts";
import { createDefaultGitHubWebhookDependencies } from "../../apps/api/src/github/github-webhook-composition.ts";
import {
  createDatabaseFixture,
  withDatabase,
  type DatabaseFixture,
} from "../accounts-reference-e2e/src/database.ts";
import {
  startNextApp,
  type AppFixture,
} from "../accounts-reference-e2e/src/app.ts";
import {
  startGatewayFixture,
  type GatewayFixture,
} from "../accounts-reference-e2e/src/gateway-fixture.ts";
import { startSkillsGitHubFixture } from "../accounts-reference-e2e/src/skills-github-fixture.ts";
import {
  createSessionCookie,
  viewerIdentity,
} from "../accounts-reference-e2e/src/auth.ts";
import { assertExplicitTestDatabaseUrl } from "../accounts-reference-e2e/src/cli.ts";
import {
  FIXTURES,
  type FixtureSecrets,
} from "../accounts-reference-e2e/src/contracts.ts";
import { readSourceRevision } from "../accounts-reference-e2e/src/source-revision.ts";
import { restoreOwnedNextEnv } from "../lib/next-generated-env.ts";
import { createGitHubFixture } from "./github-fixture.ts";
import { observeMonitor } from "./browser-observation.ts";
import { cleanupFixture, withDeadline } from "./runtime.ts";
import { worktreeDigest } from "./source-fingerprint.ts";

type GitHubFixture = Awaited<ReturnType<typeof startSkillsGitHubFixture>>;
type Receipt = {
  readonly head: string;
  passed: boolean;
  readonly output: string;
  readonly checks: string[];
  readonly databaseMode:
    | "explicit-test-postgresql"
    | "isolated-pglite-development";
  readonly compilerProfile: "low-memory-webpack" | "default";
  readonly scope: string;
  browserVersion?: string;
  error?: string;
  cleanupFailure?: boolean;
  cleanupFailures?: string[];
  worktreeDeltaSha256?: string;
  readonly sourceEvidence: string;
  githubRequests?: GitHubFixture["requests"];
  externalRequests?: readonly string[];
  failedNavigations?: readonly string[];
  pageErrors?: readonly string[];
  browserConnectedOnFailure?: boolean;
  failedAt?: string;
  pageCrashedAt?: string;
  failureScreenshotError?: string;
  signedUpdateElapsedMs?: number;
};

const root = fileURLToPath(new URL("../../", import.meta.url));
const databaseUrl = process.env.PR_MONITOR_E2E_DATABASE_URL ?? null;
if (databaseUrl) assertExplicitTestDatabaseUrl(databaseUrl);
const head = await readSourceRevision(
  root,
  process.env.PR_MONITOR_E2E_EXPECTED_REVISION ?? null,
);
const originalWorktreeDigest = await worktreeDigest(root, head);
const output = path.resolve(
  process.env.PR_MONITOR_HOST_E2E_OUTPUT ??
    path.join(root, "tmp/pr-monitor-host-e2e"),
  randomUUID(),
);
function requireScratchDirectory(directory: string, checkout: string) {
  const relative = path.relative(checkout, directory);
  if (
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  )
    return;
  if (!relative) throw new Error("Host evidence cannot overwrite the checkout");
  // git check-ignore fails closed for tracked or non-ignored output paths.
  execFileSync("git", ["check-ignore", "-q", "--", relative], {
    cwd: checkout,
  });
}
requireScratchDirectory(output, root);
await mkdir(output, { recursive: true, mode: 0o700 });
requireScratchDirectory(await realpath(output), await realpath(root));
const nextEnvPath = path.join(root, "apps/web/next-env.d.ts");
const originalNextEnv = await readFile(nextEnvPath, "utf8");
const executablePath =
  process.env.PR_MONITOR_E2E_BROWSER ||
  ["/usr/bin/chromium", "/usr/bin/google-chrome"].find((candidate) =>
    existsSync(candidate),
  ) ||
  chromium.executablePath();
const scope = {
  actorId: FIXTURES.users.viewer,
  workspaceId: FIXTURES.workspaces.orgAlpha,
  repositoryId: "rr-e2e-pr-monitor-repository",
};
const repository = { owner: "rr-e2e-org-alpha", repo: "pr-monitor-project" };
const installationId = 920000000001;
const repositoryId = 930000000001;
const provider = createGitHubFixture(repository);
const webhookSecret = randomBytes(32).toString("base64url");
const appIdentity = { appId: "990001", apiBaseUrl: "https://api.github.com" };
const secrets: FixtureSecrets = {
  authSecret: randomBytes(32).toString("base64url"),
  gatewayAccountsContextSecret: randomBytes(32).toString("base64url"),
  githubClientId: randomBytes(32).toString("base64url"),
  githubClientSecret: randomBytes(32).toString("base64url"),
  managementToken: randomBytes(32).toString("base64url"),
  personalControlToken: randomBytes(32).toString("base64url"),
};
const receipt: Receipt = {
  head,
  passed: false,
  output,
  checks: [],
  sourceEvidence:
    "HEAD and start/end worktree fingerprints only; not immutable build-input attestation",
  databaseMode: databaseUrl
    ? "explicit-test-postgresql"
    : "isolated-pglite-development",
  compilerProfile:
    process.env.PR_MONITOR_E2E_LOW_MEMORY === "1"
      ? "low-memory-webpack"
      : "default",
  scope:
    "Real Next dashboard/API/SSE, genuine signed synthetic NextAuth session, maintained migrations and Prisma delivery owner, production App-bound fenced webhook composition and authenticated GitHub App HTTP fixture. No live SCM, live user credential, deployment or production release claim.",
};
let database: DatabaseFixture | undefined;
let prisma: ReturnType<typeof createPrismaClient> | undefined;
let github: GitHubFixture | undefined;
let gateway: GatewayFixture | undefined;
let app: AppFixture | undefined;
let browser: Browser | undefined;
let hooks: FastifyInstance | undefined;
const pageErrors: string[] = [];
const externalRequests: string[] = [];
const failedNavigations: string[] = [];

async function seedRepository() {
  assert(database, "Database fixture must be started before repository seed");
  await withDatabase(
    database.databaseUrl,
    async (client) => {
      await client.query(
        'UPDATE "GitHubInstallation" SET status=\'active\' WHERE "githubInstallationId"=$1 AND "workspaceId"=$2',
        [installationId, scope.workspaceId],
      );
      await client.query(
        `INSERT INTO "RepositoryConnection"
        (id, "workspaceId", "externalRepositoryId", "installationId", "githubRepositoryId", owner, name, "fullName", "defaultBranch", visibility, "updatedAt")
        VALUES ($1,$2,$3,'rr-e2e-install-alpha-suspended',$4,$5,$6,$7,'main','private',NOW())`,
        [
          scope.repositoryId,
          scope.workspaceId,
          String(repositoryId),
          repositoryId,
          repository.owner,
          repository.repo,
          `${repository.owner}/${repository.repo}`,
        ],
      );
    },
    {
      connectionTimeoutMillis: 5_000,
      statement_timeout: 5_000,
      lock_timeout: 3_000,
      query_timeout: 7_000,
    },
  );
}

async function startWebhook() {
  assert(prisma, "Prisma client must be ready before webhook registration");
  hooks = Fastify({ logger: false });
  await registerGitHubWebhookRoutes(
    hooks,
    createDefaultGitHubWebhookDependencies({
      webhookSecret,
      prisma,
      env: {
        GITHUB_APP_ID: appIdentity.appId,
        GITHUB_API_BASE_URL: appIdentity.apiBaseUrl,
      },
    }),
  );
  return hooks.listen({ host: "127.0.0.1", port: 0 });
}

async function webhook(
  origin: string,
  {
    valid = true,
    foreign = false,
    signal,
  }: {
    valid?: boolean;
    foreign?: boolean;
    signal?: AbortSignal;
  } = {},
) {
  const deliveryId = randomUUID();
  const body = JSON.stringify(
    provider.checkRunEvent({
      installationId,
      repositoryId: foreign ? repositoryId + 1 : repositoryId,
    }),
  );
  const response = await globalThis.fetch(`${origin}/webhooks/github`, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-github-event": "check_run",
      "x-github-delivery": deliveryId,
      "x-hub-signature-256": `sha256=${valid ? createHmac("sha256", webhookSecret).update(body).digest("hex") : "0".repeat(64)}`,
    },
    signal: signal ?? globalThis.AbortSignal.timeout(15_000),
  });
  await response.body?.cancel().catch(() => {});
  return { status: response.status, deliveryId };
}

async function authorizedRoutes() {
  assert(app, "Next fixture must be started before route qualification");
  assert(github, "GitHub fixture must be started before route qualification");
  const viewer = await createSessionCookie(viewerIdentity(), secrets, app.url);
  const foreign = await createSessionCookie(
    {
      userId: FIXTURES.users.foreign,
      sourceProvider: "github",
      externalUserId: FIXTURES.identities.foreign.externalUserId,
      sourceLogin: FIXTURES.identities.foreign.login,
      sourceAvatarUrl: null,
    },
    secrets,
    app.url,
  );
  const query = new URLSearchParams({
    workspaceId: scope.workspaceId,
    repositoryId: scope.repositoryId,
  });
  const endpoint = `${app.url}/api/dashboard/pr-monitor?${query}`;
  const before = provider.calls();
  const status = async (url: string, cookie?: string) => {
    const response = await globalThis.fetch(url, {
      ...(cookie ? { headers: { cookie } } : {}),
      signal: globalThis.AbortSignal.timeout(15_000),
    });
    await response.body?.cancel();
    return response.status;
  };
  assert.equal(
    await status(
      `${github.origin}/repos/${repository.owner}/${repository.repo}/pulls`,
    ),
    401,
  );
  const githubBefore = github.requests.length;
  assert.equal(await status(endpoint), 401);
  assert.equal(await status(endpoint, foreign.header), 403);
  const eventQuery = new URLSearchParams(query);
  eventQuery.set("actorId", scope.actorId);
  const deniedStream = await globalThis.fetch(
    `${app.url}/api/dashboard/pr-monitor/events?${eventQuery}`,
    { signal: globalThis.AbortSignal.timeout(15_000) },
  );
  assert.equal(deniedStream.status, 200);
  assert.equal(await deniedStream.text(), "event: denied\ndata: {}\n\n");
  eventQuery.set("actorId", "stale-session-actor");
  const staleActor = await globalThis.fetch(
    `${app.url}/api/dashboard/pr-monitor/events?${eventQuery}`,
    {
      headers: { cookie: viewer.header },
      signal: globalThis.AbortSignal.timeout(15_000),
    },
  );
  assert.equal(staleActor.status, 200);
  assert.equal(await staleActor.text(), "event: denied\ndata: {}\n\n");
  assert.equal(provider.calls(), before);
  assert.equal(github.requests.length, githubBefore);
  const permitted = await globalThis.fetch(endpoint, {
    headers: { cookie: viewer.header },
    signal: globalThis.AbortSignal.timeout(15_000),
  });
  assert.equal(permitted.status, 200);
  const payload: unknown = await permitted.json();
  assert(typeof payload === "object" && payload !== null);
  assert("scope" in payload && "result" in payload);
  assert.deepEqual(payload.scope, scope);
  const result = payload.result;
  assert(typeof result === "object" && result !== null);
  assert("ok" in result && "value" in result);
  assert.equal(result.ok, true);
  const value = result.value;
  assert(typeof value === "object" && value !== null && "items" in value);
  assert(Array.isArray(value.items));
  const first: unknown = value.items[0];
  assert(typeof first === "object" && first !== null && "number" in first);
  assert.equal(first.number, 3);
  const exchanges = github.requests
    .slice(githubBefore)
    .filter(
      (request) =>
        request.method === "POST" && request.path.includes("/access_tokens"),
    );
  assert(exchanges.length > 0);
  for (const exchange of exchanges) {
    assert.equal(
      exchange.path,
      `/app/installations/${installationId}/access_tokens`,
    );
    assert.deepEqual(exchange.tokenRequest?.repository_ids, [repositoryId]);
    assert.deepEqual(exchange.tokenRequest?.permissions, {
      actions: "read",
      checks: "read",
      pull_requests: "read",
      statuses: "read",
    });
  }
  receipt.checks.push(
    "Actual Next routes deny signed-out and foreign actors before GitHub IO; signed session resolves the expected scope and App JWT exchanges for a read token",
  );
  return viewer;
}

async function browserFlow(
  viewer: Awaited<ReturnType<typeof createSessionCookie>>,
  webhookOrigin: string,
) {
  assert(app, "Next fixture must be started before browser qualification");
  assert(prisma, "Prisma client must be ready before browser qualification");
  const deliveryClient = prisma;
  assert(
    database,
    "Database fixture must be started before browser qualification",
  );
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  receipt.browserVersion = browser.version();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  await context.addCookies([
    {
      name: viewer.name,
      value: viewer.value,
      url: app.url,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (
      ["http:", "https:"].includes(url.protocol) &&
      !["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname)
    ) {
      externalRequests.push(
        `${route.request().method()} ${url.origin}${url.pathname}`,
      );
      await route.abort();
    } else await route.continue();
  });
  const page = await context.newPage();
  const observed = await observeMonitor(page, scope);
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(120_000);
  page.on("crash", () => {
    receipt.pageCrashedAt = new Date().toISOString();
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("requestfailed", (request) => {
    if (!request.isNavigationRequest() || failedNavigations.length >= 10)
      return;
    const url = new URL(request.url());
    failedNavigations.push(
      `${request.method()} ${url.origin}${url.pathname}: ${request.failure()?.errorText ?? "unknown"}`,
    );
  });
  await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/dashboard/pr-monitor",
      { timeout: 120_000 },
    ),
    page.goto(
      `${app.url}/dashboard?${new URLSearchParams({ workspace: scope.workspaceId, section: "pull-requests", repositoryId: scope.repositoryId })}`,
      { waitUntil: "domcontentloaded" },
    ),
  ]);
  await page
    .getByRole("heading", { name: "Pull requests", exact: true, level: 1 })
    .waitFor();
  await page.getByRole("button", { name: /Open pull request #3:/ }).click();
  const ci = page.getByRole("region", { name: "CI lane", exact: true });
  await ci.getByText("Queued", { exact: true }).waitFor();
  await page.getByText("Live updates connected", { exact: true }).waitFor();
  await observed.after(undefined);
  // The existing SSE request still has its original signed cookie. Require
  // a fresh authority-only request to revoke the visible private data.
  const sessionDenied = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/dashboard/pr-monitor/events" &&
      response.request().method() === "HEAD" &&
      response.status() === 401,
    { timeout: 20_000 },
  );
  await context.clearCookies({ name: viewer.name });
  await sessionDenied;
  await page.getByRole("button", { name: "Reload access" }).waitFor();
  assert.equal(await ci.count(), 0);
  assert.equal(
    await page.getByRole("button", { name: /Open pull request/ }).count(),
    0,
  );
  await context.addCookies([
    {
      name: viewer.name,
      value: viewer.value,
      url: app.url,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await page.reload({ waitUntil: "domcontentloaded" });
  await ci.getByText("Queued", { exact: true }).waitFor();
  await page.getByText("Live updates connected", { exact: true }).waitFor();
  await observed.after(undefined);
  receipt.checks.push(
    "A fresh session-authority HEAD request revokes visible private data after the browser cookie is removed while its original SSE request is open; restoring the signed session and reloading recovers the timeline",
  );
  // Bound all HTTP and DB awaits, exclude pre-delivery reads, and require
  // reconciliation of the exact committed signed delivery.
  const signedUpdateStartedAt = performance.now();
  await withDeadline(25_000, async (deadline) => {
    const beforeRevision = await deadline.wait(() => observed.revision());
    await deadline.wait(() =>
      Promise.all([
        ...[
          "/api/dashboard/pr-monitor",
          "/api/dashboard/pr-monitor/snapshot",
        ].map((pathname) =>
          page.waitForResponse(
            (response) => new URL(response.url()).pathname === pathname,
            { timeout: deadline.remaining() },
          ),
        ),
        page
          .getByRole("button", { name: "Refresh", exact: true })
          .click({ timeout: deadline.remaining() }),
      ]),
    );
    await deadline.wait(() =>
      page.waitForFunction(
        () =>
          Array.from(document.querySelectorAll("button")).some(
            (button) =>
              button.textContent?.trim() === "Refresh" && !button.disabled,
          ),
        undefined,
        { timeout: deadline.remaining() },
      ),
    );
    await deadline.wait(() => observed.settled());
    const beforeSignedReads = observed.reads();
    await deadline.wait(() => observed.watchFirstPassed());
    provider.setPhase("passed");
    const invalid = await deadline.wait(() =>
      webhook(webhookOrigin, { valid: false, signal: deadline.signal }),
    );
    assert.equal(invalid.status, 401);
    const foreign = await deadline.wait(() =>
      webhook(webhookOrigin, { foreign: true, signal: deadline.signal }),
    );
    assert.equal(foreign.status, 200);
    const foreignStored = await deadline.wait(() =>
      deliveryClient.gitHubWebhookDelivery.findUniqueOrThrow({
        where: { deliveryId: foreign.deliveryId },
      }),
    );
    assert.equal(foreignStored.status, "processed");
    assert.deepEqual(foreignStored.normalizedEvent, {
      type: githubObservationWebhookRecordType,
      version: githubObservationWebhookRecordVersion,
      installationId: String(installationId),
      repositoryId: String(repositoryId + 1),
    });
    // Observe complete cursor cycles after the foreign delivery has committed.
    // The first heartbeat may have been in flight at the time of the commit.
    const heartbeatCount = await deadline.wait(() => observed.heartbeatCount());
    await deadline.wait(() =>
      observed.waitForHeartbeats(
        heartbeatCount + 2,
        deadline.remaining(10_000),
      ),
    );
    assert.equal(
      await deadline.wait(() =>
        ci.getByText("Queued", { exact: true }).count(),
      ),
      1,
    );
    assert.equal(
      await deadline.wait(() => observed.revision()),
      beforeRevision,
    );
    assert.equal(observed.reads(), beforeSignedReads);
    const verified = await deadline.wait(() =>
      webhook(webhookOrigin, { signal: deadline.signal }),
    );
    assert.equal(verified.status, 200);
    const budget = deadline.remaining(5_000);
    const { invalidCount, stored } = await deadline.wait(() =>
      deliveryClient.$transaction(
        async (transaction) => {
          await transaction.$queryRaw`SELECT set_config('statement_timeout', ${String(budget)}, true)`;
          const invalidCount = await transaction.gitHubWebhookDelivery.count({
            where: { deliveryId: invalid.deliveryId },
          });
          const stored =
            await transaction.gitHubWebhookDelivery.findUniqueOrThrow({
              where: { deliveryId: verified.deliveryId },
              include: { fence: true },
            });
          return { invalidCount, stored };
        },
        { maxWait: budget, timeout: budget },
      ),
    );
    assert.equal(invalidCount, 0);
    assert.equal(stored.status, "processed");
    assert.equal(typeof stored.payloadHash, "string");
    assert(
      stored.fence,
      "Production webhook must commit through its App-bound fence",
    );
    assert.equal(
      stored.fence.appIdentityHash,
      githubAppIdentityHash(appIdentity),
    );
    assert.equal(stored.fence.generation, 1n);
    assert.notEqual(stored.fence.effectTransactionId, null);
    assert.deepEqual(stored.normalizedEvent, {
      type: githubObservationWebhookRecordType,
      version: githubObservationWebhookRecordVersion,
      installationId: String(installationId),
      repositoryId: String(repositoryId),
    });
    await deadline.wait(() =>
      observed.after(
        beforeRevision,
        deadline.remaining(15_000),
        `${stored.updatedAt.toISOString()}:${stored.id}`,
      ),
    );
    await deadline.wait(() =>
      ci
        .getByText("Passed", { exact: true })
        .waitFor({ timeout: deadline.remaining(15_000) }),
    );
    assert.equal(
      await deadline.wait(() => observed.firstPassedRevision()),
      `${stored.updatedAt.toISOString()}:${stored.id}`,
      "Passed must first appear after the exact signed revision is received",
    );
    const signedRevision = `${stored.updatedAt.toISOString()}:${stored.id}`;
    const snapshotStarts = await deadline.wait(() =>
      observed.firstPassedSnapshotStarts(),
    );
    assert(
      snapshotStarts &&
        snapshotStarts.length > 0 &&
        snapshotStarts.every((revision) => revision === signedRevision),
      "Every snapshot request preceding the first Passed render must start after the exact signed delivery",
    );
    const history = await deadline.wait(() => observed.revisionHistory());
    assert(
      !history.some((revision) => revision.endsWith(`:${foreignStored.id}`)),
      "The foreign durable delivery must never appear on the scoped stream",
    );
  });
  receipt.signedUpdateElapsedMs = performance.now() - signedUpdateStartedAt;
  assert(
    receipt.signedUpdateElapsedMs < 25_000,
    `Signed update took ${Math.round(receipt.signedUpdateElapsedMs)}ms; it must finish before periodic reconciliation`,
  );
  await page
    .getByRole("region", { name: "Workflow run 50 attempt 1", exact: true })
    .getByText("Failure", { exact: true })
    .first()
    .waitFor();
  await page
    .getByRole("region", { name: "Review lane", exact: true })
    .getByText("Awaiting approval on this head")
    .waitFor();
  await page
    .getByRole("region", { name: "Merge lane", exact: true })
    .getByText("Eligibility not established")
    .waitFor();
  assert(
    !(await page.locator("body").innerText()).includes(
      "TEST_SECRET_PROVIDER_PAYLOAD",
    ),
  );
  assert.equal(await page.locator('img[src="x"]').count(), 0);
  receipt.checks.push(
    "Verified signed event is persisted by the real Prisma owner; the real DB cursor, Next SSE and shared UI turn queued CI into passed; foreign/unsigned events do not update the scope",
  );
  for (const theme of ["dark", "light"])
    for (const [name, width] of [
      ["desktop", 1440],
      ["intermediate", 900],
      ["mobile", 390],
    ] as const) {
      await page.setViewportSize({ width, height: 1000 });
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      await page.screenshot({
        path: path.join(output, `${name}-${theme}.png`),
        fullPage: true,
        animations: "disabled",
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        `Viewport overflow at ${name}-${theme}`,
      );
      assert(
        await page.evaluate(() =>
          Array.from(document.querySelectorAll('[aria-label$=" lane"]')).every(
            (lane) => lane.scrollWidth <= lane.clientWidth,
          ),
        ),
        `Status lane content overflow at ${name}-${theme}`,
      );
    }
  await page.setViewportSize({ width: 1440, height: 1000 });
  provider.setPhase("pushed");
  const beforePush = await observed.revision();
  assert.equal((await webhook(webhookOrigin)).status, 200);
  await observed.after(beforePush);
  await ci.getByText("Queued", { exact: true }).waitFor();
  await page
    .getByLabel(`Head commit ${"b".repeat(40)}`)
    .first()
    .waitFor();
  provider.setRateLimited(true);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page
    .getByText(/GitHub has temporarily limited requests/)
    .first()
    .waitFor();
  await observed.settled();
  await page.getByText(/Showing a saved snapshot/).waitFor();
  const before = provider.calls();
  const beforeReads = observed.reads();
  const beforeRevision = await observed.revision();
  const cooldownDelivery = await webhook(webhookOrigin);
  assert.equal(cooldownDelivery.status, 200);
  const cooldownStored =
    await deliveryClient.gitHubWebhookDelivery.findUniqueOrThrow({
      where: { deliveryId: cooldownDelivery.deliveryId },
    });
  assert.equal(cooldownStored.status, "processed");
  await observed.received(
    beforeRevision,
    `${cooldownStored.updatedAt.toISOString()}:${cooldownStored.id}`,
  );
  // Observe a full debounce window without acknowledging a skipped read.
  await page.waitForTimeout(500);
  assert.equal(provider.calls(), before);
  assert.equal(observed.reads(), beforeReads);
  assert(await page.getByText(/Showing a saved snapshot/).isVisible());
  assert(
    await page
      .getByLabel(`Head commit ${"b".repeat(40)}`)
      .first()
      .isVisible(),
  );
  assert(
    await page
      .getByRole("button", { name: "Refresh", exact: true })
      .isDisabled(),
  );
  // A fresh authenticated HTML request runs the actual Next bootstrap,
  // without the mounted browser's React Query cooldown cache.
  const bootstrap = await context.request.get(page.url(), { timeout: 15_000 });
  assert.equal(bootstrap.status(), 200);
  const bootstrapHtml = await bootstrap.text();
  assert(
    !bootstrapHtml.includes("TEST pull request with a deliberately long title"),
    "A rate-limited bootstrap must not serialize old private observations",
  );
  assert(
    bootstrapHtml.includes("rate_limited"),
    "A rate-limited bootstrap must carry the provider cooldown",
  );
  assert.equal(provider.calls(), before);
  await bootstrap.dispose();
  receipt.checks.push(
    "A fresh authenticated Next dashboard bootstrap honors the server Retry-After without another GitHub data read",
  );
  await withDatabase(
    database.databaseUrl,
    async (client) => {
      await client.query(
        'DELETE FROM "WorkspaceMember" WHERE "workspaceId"=$1 AND "userId"=$2',
        [scope.workspaceId, scope.actorId],
      );
    },
    {
      connectionTimeoutMillis: 5_000,
      statement_timeout: 5_000,
      lock_timeout: 3_000,
      query_timeout: 7_000,
    },
  );
  await page.getByRole("button", { name: "Reload access" }).waitFor();
  assert.equal(
    await page.getByRole("region", { name: "CI lane", exact: true }).count(),
    0,
  );
  assert.equal(
    await page.getByRole("button", { name: /Open pull request/ }).count(),
    0,
  );
  const revokedReload = await page.reload({ waitUntil: "domcontentloaded" });
  assert(revokedReload, "Revoked dashboard reload must return a response");
  assert(
    !(await revokedReload.text()).includes(
      "TEST pull request with a deliberately long title",
    ),
    "Revoked Next dashboard must not serialize the private PR seed",
  );
  assert.equal(
    await page.getByRole("button", { name: /Open pull request #3:/ }).count(),
    0,
  );
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(externalRequests, []);
  receipt.checks.push(
    "New SHA invalidates prior success; successful cooldown webhook is observed by real EventSource, then Retry-After blocks browser/provider reads while retaining the saved snapshot; DB membership revocation clears private UI and Next reload omits the private seed; responsive screenshots and no renderer/external-request errors",
  );
}

async function run() {
  database = await createDatabaseFixture({
    repoRoot: root,
    workDir: output,
    databaseUrl,
    isolatedPglite: databaseUrl === null,
  });
  await seedRepository();
  const boundedDatabaseUrl = new URL(database.databaseUrl);
  boundedDatabaseUrl.searchParams.set(
    "options",
    `${boundedDatabaseUrl.searchParams.get("options") ?? ""} -c statement_timeout=5000 -c lock_timeout=5000`,
  );
  prisma = createPrismaClient({
    databaseUrl: boundedDatabaseUrl.toString(),
    poolMax: 2,
    poolConnectionTimeoutMs: 5_000,
    transactionMaxWaitMs: 5_000,
    transactionTimeoutMs: 5_000,
  });
  github = await startSkillsGitHubFixture({
    readPermissions: {
      checks: "read",
      actions: "read",
      statuses: "read",
      pull_requests: "read",
    },
    readRepositoryIds: [repositoryId],
    read: async (requestPath) =>
      requestPath.startsWith(`/repos/${repository.owner}/${repository.repo}/`)
        ? provider.transport({ path: requestPath, headers: {} })
        : null,
  });
  const webhookOrigin = await startWebhook();
  gateway = await startGatewayFixture({
    repoRoot: root,
    workDir: output,
    databaseUrl: database.databaseUrl,
    secrets,
  });
  if (receipt.compilerProfile === "low-memory-webpack") {
    const appTemp = path.join(output, "app-tmp");
    await mkdir(appTemp, { recursive: true, mode: 0o700 });
    // Preserve the actual app-then-workspace dependency lookup for external
    // temporary output. Fresh owned links never replace an existing path.
    for (const [target, link] of [
      [
        path.join(root, "apps/web/node_modules"),
        path.join(appTemp, "node_modules"),
      ],
      [path.join(root, "node_modules"), path.join(output, "node_modules")],
    ] as const)
      await symlink(
        target,
        link,
        process.platform === "win32" ? "junction" : "dir",
      );
  }
  app = await startNextApp({
    repoRoot: root,
    workDir: output,
    databaseUrl: database.databaseUrl,
    gatewayUrl: gateway.url,
    secrets,
    browserExecutable: executablePath,
    lowMemoryWebpack: receipt.compilerProfile === "low-memory-webpack",
    isolateNextOutput: true,
    skillsGitHub: github,
  });
  const viewer = await authorizedRoutes();
  await browserFlow(viewer, webhookOrigin);
  receipt.passed = true;
}

function redactFixtureError(error: unknown): string {
  let message =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
  for (const secret of [
    ...Object.values(secrets),
    webhookSecret,
    database?.databaseUrl,
    github?.privateKey,
  ])
    if (typeof secret === "string" && secret.length >= 8)
      message = message.replaceAll(secret, "<fixture-secret>");
  return message.slice(0, 16_384);
}

try {
  await run();
} catch (error) {
  receipt.failedAt = new Date().toISOString();
  receipt.error = redactFixtureError(error);
  receipt.browserConnectedOnFailure = browser?.isConnected() ?? false;
  const page = browser?.contexts()[0]?.pages()[0];
  if (page && !page.isClosed())
    await page
      .screenshot({ path: path.join(output, "failure.png"), timeout: 5_000 })
      .catch((screenshotError: unknown) => {
        receipt.failureScreenshotError = redactFixtureError(
          screenshotError,
        ).slice(0, 2_048);
      });
  process.exitCode = 1;
} finally {
  await cleanupFixture(
    [
      ["browser", () => browser?.close()],
      ["Next", () => app?.stop()],
      [
        "Next generated metadata",
        async () => {
          const current = await readFile(nextEnvPath, "utf8");
          if (current === originalNextEnv) return;
          // The low-memory wrapper overrides distDir after Next appends /dev;
          // captured generated imports therefore use app-tmp/next/types exactly.
          const types =
            receipt.compilerProfile === "low-memory-webpack"
              ? path.join(output, "app-tmp/next/types")
              : path.join(root, "apps/web/.next/dev/types");
          const owned = `./${path.relative(path.dirname(nextEnvPath), types).replaceAll("\\", "/")}`;
          await writeFile(
            nextEnvPath,
            restoreOwnedNextEnv(originalNextEnv, current, owned),
          );
        },
      ],
      ["webhooks", () => hooks?.close()],
      ["GitHub", () => github?.stop()],
      ["gateway", () => gateway?.stop()],
      ["Prisma", () => prisma?.$disconnect()],
      ["database", () => database?.close()],
      [
        "source evidence",
        async () => {
          receipt.worktreeDeltaSha256 = originalWorktreeDigest;
          assert.equal(await readSourceRevision(root, null), head);
          assert.equal(
            await worktreeDigest(root, head),
            originalWorktreeDigest,
          );
          receipt.checks.push(
            "HEAD and start/end worktree fingerprints only; not immutable build-input attestation",
          );
        },
      ],
      [
        "receipt",
        async () => {
          receipt.githubRequests = github?.requests ?? [];
          receipt.externalRequests = externalRequests;
          receipt.failedNavigations = failedNavigations;
          receipt.pageErrors = pageErrors;
          await writeFile(
            path.join(output, "receipt.json"),
            JSON.stringify(receipt, null, 2),
          );
        },
      ],
      [
        "stdout receipt",
        () => process.stdout.write(JSON.stringify(receipt, null, 2) + "\n"),
      ],
    ],
    (step) => {
      (receipt.cleanupFailures ??= []).push(step);
      receipt.cleanupFailure = true;
      process.exitCode = 1;
      receipt.passed = false;
    },
  );
}
