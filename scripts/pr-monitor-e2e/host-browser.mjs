/** Actual Next routes/session/DB/App authentication and signed webhook → SSE → Chromium. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import { chromium } from "playwright-core";
import { createPrismaClient } from "@reviewrouter/platform-db";
import { PrismaWebhookDeliveryRepository } from "@reviewrouter/features-github-installations";
import { registerGitHubWebhookRoutes } from "../../packages/features/github-installations/src/interface/http/register-github-webhook-routes.ts";
import { createPrMonitorVerifiedEvents } from "../../apps/api/src/features/pr-monitor/adapters/verified-events.ts";
import {
  createDatabaseFixture,
  withDatabase,
} from "../accounts-reference-e2e/src/database.ts";
import { startNextApp } from "../accounts-reference-e2e/src/app.ts";
import { startGatewayFixture } from "../accounts-reference-e2e/src/gateway-fixture.ts";
import { startSkillsGitHubFixture } from "../accounts-reference-e2e/src/skills-github-fixture.ts";
import {
  createSessionCookie,
  viewerIdentity,
} from "../accounts-reference-e2e/src/auth.ts";
import { assertExplicitTestDatabaseUrl } from "../accounts-reference-e2e/src/cli.ts";
import { FIXTURES } from "../accounts-reference-e2e/src/contracts.ts";
import { readSourceRevision } from "../accounts-reference-e2e/src/source-revision.ts";
import { createGitHubFixture } from "./github-fixture.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const databaseUrl = process.env.PR_MONITOR_E2E_DATABASE_URL ?? null;
if (databaseUrl) assertExplicitTestDatabaseUrl(databaseUrl);
const head = await readSourceRevision(
  root,
  process.env.PR_MONITOR_E2E_EXPECTED_REVISION ?? null,
);
const output = path.join(
  process.env.PR_MONITOR_HOST_E2E_OUTPUT ??
    path.join(root, "tmp/pr-monitor-host-e2e"),
  randomUUID(),
);
await mkdir(output, { recursive: true, mode: 0o700 });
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
const secrets = Object.fromEntries(
  [
    "authSecret",
    "gatewayAccountsContextSecret",
    "githubClientId",
    "githubClientSecret",
    "managementToken",
    "personalControlToken",
  ].map((name) => [name, randomBytes(32).toString("base64url")]),
);
const receipt = {
  head,
  passed: false,
  output,
  checks: [],
  databaseMode: databaseUrl
    ? "explicit-test-postgresql"
    : "isolated-pglite-development",
  compilerProfile:
    process.env.PR_MONITOR_E2E_LOW_MEMORY === "1"
      ? "low-memory-webpack"
      : "default",
  scope:
    "Real Next dashboard/API/SSE, genuine signed synthetic NextAuth session, maintained migrations and Prisma delivery owner, verified HMAC webhook and authenticated GitHub App HTTP fixture. No live SCM, live user credential, deployment or production release claim.",
};
let database, prisma, github, gateway, app, browser, hooks;
const pageErrors = [];
const externalRequests = [];

async function seedRepository() {
  await withDatabase(database.databaseUrl, async (client) => {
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
  });
}

async function startWebhook() {
  hooks = Fastify({ logger: false });
  const deliveries = new PrismaWebhookDeliveryRepository(prisma);
  await registerGitHubWebhookRoutes(hooks, {
    webhookSecret,
    deliveries,
    additionalEvents: createPrMonitorVerifiedEvents(deliveries),
    installations: {
      async upsertInstallation() {
        throw new Error("Unexpected installation fixture event");
      },
      async markInstallationRemoved() {
        throw new Error("Unexpected installation fixture event");
      },
    },
    clock: { now: () => new Date() },
  });
  return hooks.listen({ host: "127.0.0.1", port: 0 });
}

async function webhook(origin, { valid = true, foreign = false } = {}) {
  const deliveryId = randomUUID();
  const body = JSON.stringify({
    action: "completed",
    installation: { id: installationId },
    repository: {
      id: foreign ? repositoryId + 1 : repositoryId,
      full_name: `${repository.owner}/${repository.repo}`,
    },
    check_run: {
      conclusion: "success",
      raw_provider_diagnostic: "TEST_SECRET_PROVIDER_PAYLOAD",
    },
  });
  const response = await fetch(`${origin}/webhooks/github`, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-github-event": "check_run",
      "x-github-delivery": deliveryId,
      "x-hub-signature-256": `sha256=${valid ? createHmac("sha256", webhookSecret).update(body).digest("hex") : "0".repeat(64)}`,
    },
  });
  return { status: response.status, deliveryId };
}

async function authorizedRoutes() {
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
  assert.equal(
    (
      await fetch(
        `${github.origin}/repos/${repository.owner}/${repository.repo}/pulls`,
      )
    ).status,
    401,
  );
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal(
    (await fetch(endpoint, { headers: { cookie: foreign.header } })).status,
    403,
  );
  const deniedStream = await fetch(
    `${app.url}/api/dashboard/pr-monitor/events?${query}`,
  );
  assert.equal(deniedStream.status, 200);
  assert.equal(await deniedStream.text(), "event: denied\ndata: {}\n\n");
  assert.equal(provider.calls(), before);
  const permitted = await fetch(endpoint, {
    headers: { cookie: viewer.header },
  });
  assert.equal(permitted.status, 200);
  const payload = await permitted.json();
  assert.deepEqual(payload.scope, scope);
  assert.equal(payload.result.ok, true);
  assert.equal(payload.result.value.items[0].number, 3);
  assert(
    github.requests.some(
      (request) =>
        request.method === "POST" && request.path.includes("/access_tokens"),
    ),
  );
  receipt.checks.push(
    "Actual Next routes deny signed-out and foreign actors before GitHub IO; signed session resolves the expected scope and App JWT exchanges for a read token",
  );
  return viewer;
}

async function browserFlow(viewer, webhookOrigin) {
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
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
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(120_000);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const initialRead = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/dashboard/pr-monitor",
    { timeout: 120_000 },
  );
  await page.goto(
    `${app.url}/dashboard?${new URLSearchParams({ workspace: scope.workspaceId, section: "pull-requests", repositoryId: scope.repositoryId })}`,
    { waitUntil: "domcontentloaded" },
  );
  await initialRead;
  await page
    .getByRole("heading", { name: "Pull requests", exact: true, level: 1 })
    .waitFor();
  await page.getByRole("button", { name: /Open pull request #3:/ }).click();
  const ci = page.getByRole("region", { name: "CI lane", exact: true });
  await ci.getByText("Queued", { exact: true }).waitFor();
  await page.getByText("Live updates connected", { exact: true }).waitFor();
  provider.setPhase("passed");
  const invalid = await webhook(webhookOrigin, { valid: false });
  assert.equal(invalid.status, 401);
  assert.equal(
    await prisma.gitHubWebhookDelivery.count({
      where: { deliveryId: invalid.deliveryId },
    }),
    0,
  );
  assert.equal((await webhook(webhookOrigin, { foreign: true })).status, 200);
  await page.waitForTimeout(2_250);
  assert.equal(await ci.getByText("Queued", { exact: true }).count(), 1);
  const verified = await webhook(webhookOrigin);
  assert.equal(verified.status, 200);
  const stored = await prisma.gitHubWebhookDelivery.findUniqueOrThrow({
    where: { deliveryId: verified.deliveryId },
  });
  assert.equal(stored.status, "processed");
  assert.equal(typeof stored.payloadHash, "string");
  assert.deepEqual(stored.normalizedEvent, {
    type: "github.pr_monitor.invalidated",
    version: 1,
    installationId: String(installationId),
    repositoryId: String(repositoryId),
  });
  await ci.getByText("Passed", { exact: true }).waitFor();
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
      ["mobile", 390],
    ]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      await page.screenshot({
        path: path.join(output, `${name}-${theme}.png`),
        fullPage: true,
      });
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
        `Viewport overflow at ${name}-${theme}`,
      );
    }
  await page.setViewportSize({ width: 1440, height: 1000 });
  provider.setPhase("pushed");
  await webhook(webhookOrigin);
  await ci.getByText("Queued", { exact: true }).waitFor();
  await page
    .getByLabel(`Head commit ${"b".repeat(40)}`)
    .first()
    .waitFor();
  provider.setPhase("limited");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page
    .getByText(/GitHub has temporarily limited requests/)
    .first()
    .waitFor();
  const before = provider.calls();
  await webhook(webhookOrigin);
  await page.waitForTimeout(2_250);
  assert.equal(provider.calls(), before);
  assert(
    await page
      .getByRole("button", { name: "Refresh", exact: true })
      .isDisabled(),
  );
  await withDatabase(database.databaseUrl, async (client) => {
    await client.query(
      'DELETE FROM "WorkspaceMember" WHERE "workspaceId"=$1 AND "userId"=$2',
      [scope.workspaceId, scope.actorId],
    );
  });
  await page.getByRole("button", { name: "Reload access" }).waitFor();
  assert.equal(
    await page.getByRole("region", { name: "CI lane", exact: true }).count(),
    0,
  );
  assert.equal(
    await page.getByRole("button", { name: /Open pull request/ }).count(),
    0,
  );
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(externalRequests, []);
  receipt.checks.push(
    "New SHA invalidates prior success; Retry-After blocks more provider reads while fresh DB membership revocation still clears private UI immediately; responsive host screenshots and no renderer/external-request errors",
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
  prisma = createPrismaClient({
    databaseUrl: database.databaseUrl,
    poolMax: 2,
  });
  github = await startSkillsGitHubFixture({
    readPermissions: {
      metadata: "read",
      contents: "read",
      checks: "read",
      actions: "read",
      pull_requests: "read",
    },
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
  app = await startNextApp({
    repoRoot: root,
    workDir: output,
    databaseUrl: database.databaseUrl,
    gatewayUrl: gateway.url,
    secrets,
    browserExecutable: executablePath,
    lowMemoryWebpack: receipt.compilerProfile === "low-memory-webpack",
    skillsGitHub: github,
  });
  const viewer = await authorizedRoutes();
  await browserFlow(viewer, webhookOrigin);
  receipt.passed = true;
}

try {
  await run();
} catch (error) {
  let message = String(error?.stack ?? error);
  for (const secret of [
    ...Object.values(secrets),
    webhookSecret,
    database?.databaseUrl,
    github?.privateKey,
  ])
    if (typeof secret === "string" && secret.length >= 8)
      message = message.replaceAll(secret, "<fixture-secret>");
  receipt.error = message;
  process.exitCode = 1;
} finally {
  for (const close of [
    () => browser?.close(),
    () => app?.stop(),
    () => hooks?.close(),
    () => github?.stop(),
    () => gateway?.stop(),
    () => prisma?.$disconnect(),
    () => database?.close(),
  ]) {
    try {
      await close();
    } catch {
      receipt.cleanupFailure = true;
      process.exitCode = 1;
      receipt.passed = false;
    }
  }
  const delta = createHash("sha256");
  delta.update(
    execFileSync("git", ["diff", "--binary", "HEAD"], { cwd: root }),
  );
  const files = execFileSync(
    "git",
    ["ls-files", "--others", "--exclude-standard", "-z"],
    { cwd: root, encoding: "utf8" },
  )
    .split("\0")
    .filter(Boolean)
    .sort();
  for (const file of files)
    delta.update(file + "\0").update(await readFile(path.join(root, file)));
  receipt.worktreeDeltaSha256 = delta.digest("hex");
  receipt.githubRequests = github?.requests ?? [];
  await writeFile(
    path.join(output, "receipt.json"),
    JSON.stringify(receipt, null, 2),
  );
  process.stdout.write(JSON.stringify(receipt, null, 2) + "\n");
}
