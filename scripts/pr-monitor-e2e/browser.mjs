/** Real Chromium → production view/SDK/SSE → verified GitHub webhook. Loopback fixture ports only. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { registerGitHubWebhookRoutes } from "../../packages/features/github-installations/src/interface/http/register-github-webhook-routes.ts";
import { createPrMonitorVerifiedEvents } from "../../apps/api/src/features/pr-monitor/adapters/verified-events.ts";
import { createPrMonitorEventStream } from "../../apps/web/src/server/pr-monitor/adapters/event-stream.ts";
import { PrMonitorAccessError } from "../../apps/web/src/server/pr-monitor/adapters/errors.ts";
import { createPrMonitorReader } from "../../apps/web/src/server/pr-monitor/composition/pr-monitor-reader.root.ts";
import { createGitHubFixture } from "./github-fixture.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const output = path.join(root, "tmp/pr-monitor-e2e", randomUUID());
await mkdir(output, { recursive: true });
const scope = {
  actorId: "TEST-actor",
  workspaceId: "TEST-workspace",
  repositoryId: "TEST-repository",
};
const session = randomUUID();
const webhookSecret = randomUUID();
const fixture = createGitHubFixture();
const reader = await createPrMonitorReader(fixture.transport);
const repository = { provider: "github", owner: "fixture", repo: "sample" };
const deliveries = new Map();
let revision = null;
let allowed = true;
let browser;
const pageErrors = [];
const app = Fastify({ logger: false });
const receipt = {
  scope:
    "Production React UI, packed SDK/Get Modular, verified webhook and SSE over loopback HTTP; injected session, delivery store and GitHub transport; not hosted Next/PostgreSQL qualification",
  passed: false,
  checks: [],
  output,
};

async function bundle() {
  await build({
    absWorkingDir: root,
    entryPoints: ["scripts/pr-monitor-e2e/client.tsx"],
    outfile: path.join(output, "client.js"),
    bundle: true,
    platform: "browser",
    format: "esm",
    target: "es2022",
    jsx: "automatic",
    loader: { ".css": "local-css" },
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "fixture-routing",
        setup(builder) {
          builder.onResolve({ filter: /^next\/navigation$/ }, () => ({
            path: path.join(root, "scripts/pr-monitor-e2e/navigation.ts"),
          }));
        },
      },
    ],
  });
  // Use the product's genuine global CSS, tokens and Tailwind compiler.
  const require = createRequire(import.meta.url);
  const pluginPath = require.resolve("@tailwindcss/postcss");
  const postcss = createRequire(pluginPath)("postcss");
  const tailwind = (await import(pluginPath)).default;
  const cssPath = path.join(root, "apps/web/app/globals.css");
  const css = await postcss([
    tailwind({ base: path.join(root, "apps/web") }),
  ]).process(await readFile(cssPath, "utf8"), { from: cssPath });
  await writeFile(path.join(output, "host.css"), css.css);
}

const deliveryPort = {
  async tryStartProcessing(event) {
    if (deliveries.has(event.deliveryId)) return false;
    deliveries.set(event.deliveryId, event);
    return true;
  },
  async markProcessed(id) {
    const event = deliveries.get(id)?.normalizedEvent;
    if (event?.installationId === "1" && event?.repositoryId === "2")
      revision = id;
  },
  async markFailed() {
    throw new Error("Unexpected failed fixture delivery");
  },
};
async function authorize(request) {
  if (request.headers.cookie !== `pr-monitor-fixture=${session}` || !allowed)
    throw new PrMonitorAccessError(403);
  if (
    request.query.workspaceId !== scope.workspaceId ||
    request.query.repositoryId !== scope.repositoryId
  )
    throw new PrMonitorAccessError(403);
}
async function routes() {
  await registerGitHubWebhookRoutes(app, {
    webhookSecret,
    deliveries: deliveryPort,
    installations: {
      async upsertInstallation() {
        throw new Error("Unexpected installation event");
      },
      async markInstallationRemoved() {
        throw new Error("Unexpected installation event");
      },
    },
    additionalEvents: createPrMonitorVerifiedEvents(deliveryPort),
    clock: { now: () => new Date() },
  });
  app.get("/api/dashboard/pr-monitor", async (request, reply) => {
    try {
      await authorize(request);
      return { scope, result: await reader.list({ repository }) };
    } catch {
      return reply.code(403).send({ error: "access_unavailable" });
    }
  });
  app.get("/api/dashboard/pr-monitor/snapshot", async (request, reply) => {
    try {
      await authorize(request);
      return {
        scope,
        result: await reader.get({
          pullRequest: { repository, number: Number(request.query.number) },
        }),
      };
    } catch {
      return reply.code(403).send({ error: "access_unavailable" });
    }
  });
  app.get("/api/dashboard/pr-monitor/events", async (request, reply) => {
    const lifetime = new AbortController();
    reply.raw.on("close", () => lifetime.abort());
    reply.hijack();
    reply.raw.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      connection: "keep-alive",
    });
    const stream = createPrMonitorEventStream({
      authorize: () => authorize(request),
      readRevision: async () => revision,
      signal: lifetime.signal,
      intervalMs: 50,
      maxDurationMs: 55_000,
    });
    const cursor = stream.getReader();
    try {
      for (;;) {
        const chunk = await cursor.read();
        if (chunk.done) break;
        reply.raw.write(chunk.value);
      }
    } finally {
      cursor.releaseLock();
      reply.raw.end();
    }
  });
  for (const filename of ["client.js", "host.css"])
    app.get(`/${filename}`, async (_request, reply) =>
      reply
        .type(filename.endsWith("css") ? "text/css" : "text/javascript")
        .send(await readFile(path.join(output, filename))),
    );
  app.get("/", async (request, reply) => {
    if (request.headers.cookie !== `pr-monitor-fixture=${session}`)
      return reply.code(403).send("Fixture session required");
    const initialPage = await reader.list({ repository });
    const seed = {
      actorId: scope.actorId,
      workspaceId: scope.workspaceId,
      seedId: randomUUID(),
      repositories: [
        {
          id: scope.repositoryId,
          owner: "fixture",
          name: "sample",
          fullName: "fixture/sample",
        },
      ],
      initialRepositoryId: scope.repositoryId,
      initialPage,
      now: new Date().toISOString(),
    };
    return reply
      .type("text/html")
      .send(
        `<!doctype html><html lang="en" data-theme="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/host.css"><title>PR Monitor browser qualification</title></head><body><main style="max-width:1200px;margin:auto;padding:24px"><div id="root"></div></main><script id="seed" type="application/json">${JSON.stringify(seed).replaceAll("<", "\\u003c")}</script><script type="module" src="/client.js"></script></body></html>`,
      );
  });
}
async function webhook(base, { valid = true, repositoryId = 2 } = {}) {
  const body = JSON.stringify({
    action: "completed",
    installation: { id: 1 },
    repository: { id: repositoryId, full_name: "fixture/sample" },
    check_run: {
      conclusion: "success",
      secret: "TEST_SECRET_PROVIDER_PAYLOAD",
    },
  });
  return fetch(`${base}/webhooks/github`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-github-event": "check_run",
      "x-github-delivery": randomUUID(),
      "x-hub-signature-256": `sha256=${valid ? createHmac("sha256", webhookSecret).update(body).digest("hex") : "0".repeat(64)}`,
    },
    body,
  });
}
async function run() {
  await bundle();
  await routes();
  const base = await app.listen({ host: "127.0.0.1", port: 0 });
  const executablePath =
    process.env.PR_MONITOR_E2E_BROWSER ||
    ["/usr/bin/chromium", "/usr/bin/google-chrome"].find((candidate) =>
      existsSync(candidate),
    ) ||
    chromium.executablePath();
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
      name: "pr-monitor-fixture",
      value: session,
      url: base,
      httpOnly: true,
      sameSite: "Strict",
    },
  ]);
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const initialReconciliation = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/dashboard/pr-monitor",
  );
  await page.goto(base);
  await initialReconciliation;
  await page.getByRole("button", { name: /Open pull request #3:/ }).click();
  const ci = page.getByRole("region", { name: "CI lane", exact: true });
  await ci.getByText("Queued", { exact: true }).waitFor();
  await page.getByText("Live updates connected", { exact: true }).waitFor();
  fixture.setPhase("passed");
  assert.equal((await webhook(base, { valid: false })).status, 401);
  assert.equal(revision, null);
  assert.equal((await webhook(base, { repositoryId: 99 })).status, 200);
  assert.equal(revision, null);
  await page.waitForTimeout(250);
  assert.equal(await ci.getByText("Queued", { exact: true }).count(), 1);
  assert.equal((await webhook(base)).status, 200);
  await ci.getByText("Passed", { exact: true }).waitFor({ timeout: 15_000 });
  await page
    .getByRole("region", { name: "Workflow run 50 attempt 2", exact: true })
    .getByText("Success", { exact: true })
    .first()
    .waitFor();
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
  assert.equal(await page.locator("img").count(), 0);
  assert(
    !(await page.locator("body").innerText()).includes(
      "TEST_SECRET_PROVIDER_PAYLOAD",
    ),
  );
  receipt.checks.push(
    "Invalid signature and foreign repository cannot invalidate; verified scoped webhook changes visible queued CI to passed while earlier failed attempts and review/merge remain independent",
  );
  for (const theme of ["dark", "light"])
    for (const [name, width] of [
      ["desktop", 1440],
      ["intermediate", 900],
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
  fixture.setPhase("pushed");
  await webhook(base);
  await ci.getByText("Queued", { exact: true }).waitFor({ timeout: 15_000 });
  await page
    .getByLabel(`Head commit ${"b".repeat(40)}`)
    .first()
    .waitFor();
  receipt.checks.push(
    "New head invalidates previous success; hostile title stays escaped; six responsive light/dark views have no viewport overflow",
  );
  fixture.setPhase("limited");
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page
    .getByText(/GitHub has temporarily limited requests/)
    .first()
    .waitFor();
  const before = fixture.calls();
  await webhook(base);
  await page.waitForTimeout(400);
  assert.equal(fixture.calls(), before);
  assert(
    await page
      .getByRole("button", { name: "Refresh", exact: true })
      .isDisabled(),
  );
  receipt.checks.push(
    "Rate-limit retry deadline blocks SSE and manual refetch without discarding the prior snapshot",
  );
  allowed = false;
  await page
    .getByRole("button", { name: "Reload access" })
    .waitFor({ timeout: 15_000 });
  assert.equal(
    await page.getByRole("region", { name: "CI lane", exact: true }).count(),
    0,
  );
  assert.equal(
    await page.getByRole("button", { name: /Open pull request/ }).count(),
    0,
  );
  assert.deepEqual(pageErrors, []);
  receipt.checks.push(
    "Stream reauthorization denial clears private list/detail and closes updates; no renderer errors",
  );
  receipt.passed = true;
}
try {
  await run();
} catch (error) {
  receipt.error = String(error.stack ?? error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await app.close();
  receipt.head = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim();
  const hash = createHash("sha256");
  hash.update(execFileSync("git", ["diff", "--binary", "HEAD"], { cwd: root }));
  const files = execFileSync(
    "git",
    ["ls-files", "--others", "--exclude-standard", "-z"],
    { cwd: root, encoding: "utf8" },
  )
    .split("\0")
    .filter(Boolean)
    .sort();
  for (const file of files)
    hash.update(file + "\0").update(await readFile(path.join(root, file)));
  receipt.worktreeDeltaSha256 = hash.digest("hex");
  await writeFile(
    path.join(output, "receipt.json"),
    JSON.stringify(receipt, null, 2),
  );
  process.stdout.write(JSON.stringify(receipt, null, 2) + "\n");
}
