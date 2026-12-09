/** Real Chromium → production view/SDK/SSE → verified GitHub webhook. Loopback fixture ports only. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyRequest } from "fastify";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright-core";
import tailwind from "@tailwindcss/postcss";
import type {
  WebhookDeliveryRecord,
  WebhookDeliveryRepositoryPort,
} from "../../packages/features/github-installations/src/index.ts";
import { registerGitHubWebhookRoutes } from "../../packages/features/github-installations/src/interface/http/register-github-webhook-routes.ts";
import { createPrMonitorVerifiedEvents } from "../../apps/api/src/features/pr-monitor/adapters/verified-events.ts";
import { createPrMonitorEventStream } from "../../apps/web/src/features/pr-monitor/adapters/server/monitor/event-stream.ts";
import { PrMonitorAccessError } from "../../apps/web/src/features/pr-monitor/adapters/server/monitor/errors.ts";
import { createPrMonitorReader } from "../../apps/web/src/features/pr-monitor/adapters/server/monitor/pr-monitor-reader.root.ts";
import type { PrMonitorViewProps } from "../../apps/web/src/features/pr-monitor/ui.ts";
import { createGitHubFixture } from "./github-fixture.ts";
import { observeMonitor } from "./browser-observation.ts";
import { cleanupFixture, withDeadline } from "./runtime.ts";
import { worktreeDigest } from "./source-fingerprint.ts";

type Receipt = {
  readonly scope: string;
  passed: boolean;
  readonly checks: string[];
  readonly output: string;
  browserVersion?: string;
  error?: string;
  head?: string;
  worktreeDeltaSha256?: string;
  readonly sourceEvidence: string;
  signedUpdateElapsedMs?: number;
  cleanupFailures?: string[];
};
type MonitorQuery = {
  workspaceId?: string;
  repositoryId?: string;
  number?: string;
};
type Postcss = Parameters<
  NonNullable<
    Extract<ReturnType<typeof tailwind>, { postcssPlugin: string }>["Once"]
  >
>[1]["postcss"];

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
const repository = {
  provider: "github",
  owner: "fixture",
  repo: "sample",
} as const;
const deliveries = new Map<string, WebhookDeliveryRecord>();
let revision: string | null = null;
let allowed = true;
let browser: Browser | undefined;
const pageErrors: string[] = [];
const app = Fastify({ logger: false });
const receipt: Receipt = {
  scope:
    "Production React UI, packed SDK/Get Modular, verified webhook and SSE over loopback HTTP; injected session, delivery store and GitHub transport; not hosted Next/PostgreSQL qualification",
  passed: false,
  checks: [],
  output,
  sourceEvidence:
    "HEAD and start/end worktree fingerprints only; not immutable build-input attestation",
};

async function sourceIdentity() {
  const head = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim();
  return { head, worktreeDeltaSha256: await worktreeDigest(root, head) };
}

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
  const postcss: Postcss = createRequire(pluginPath)("postcss");
  const cssPath = path.join(root, "apps/web/app/globals.css");
  const css = await postcss([
    tailwind({ base: path.join(root, "apps/web") }),
  ]).process(await readFile(cssPath, "utf8"), { from: cssPath });
  await writeFile(path.join(output, "host.css"), css.css);
}

const deliveryPort: WebhookDeliveryRepositoryPort = {
  async tryStartProcessing(event) {
    if (deliveries.has(event.deliveryId)) return false;
    deliveries.set(event.deliveryId, event);
    return true;
  },
  async markProcessed(id) {
    const event = deliveries.get(id)?.normalizedEvent;
    if (
      typeof event === "object" &&
      event !== null &&
      "installationId" in event &&
      event.installationId === "1" &&
      "repositoryId" in event &&
      event.repositoryId === "2"
    )
      revision = id;
  },
  async markFailed() {
    throw new Error("Unexpected failed fixture delivery");
  },
};
async function authorize(
  request: FastifyRequest<{ Querystring: MonitorQuery }>,
) {
  if (request.headers.cookie !== `pr-monitor-fixture=${session}` || !allowed)
    throw new PrMonitorAccessError(403);
  if (
    request.query.workspaceId !== scope.workspaceId ||
    request.query.repositoryId !== scope.repositoryId
  )
    throw new PrMonitorAccessError(403);
}
async function routes(
  reader: Awaited<ReturnType<typeof createPrMonitorReader>>,
) {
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
    additionalEvents: createPrMonitorVerifiedEvents(async (delivery) => {
      if (!(await deliveryPort.tryStartProcessing(delivery))) return false;
      await deliveryPort.markProcessed(delivery.deliveryId);
      return true;
    }),
    clock: { now: () => new Date() },
  });
  app.get<{ Querystring: MonitorQuery }>(
    "/api/dashboard/pr-monitor",
    async (request, reply) => {
      try {
        await authorize(request);
        return { scope, result: await reader.list({ repository }) };
      } catch {
        return reply.code(403).send({ error: "access_unavailable" });
      }
    },
  );
  app.get<{ Querystring: MonitorQuery }>(
    "/api/dashboard/pr-monitor/snapshot",
    async (request, reply) => {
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
    },
  );
  app.head<{ Querystring: MonitorQuery }>(
    "/api/dashboard/pr-monitor/events",
    async (request, reply) => {
      reply.header("cache-control", "no-store");
      try {
        await authorize(request);
        return reply.code(204).send();
      } catch {
        return reply.code(403).send();
      }
    },
  );
  app.get<{ Querystring: MonitorQuery }>(
    "/api/dashboard/pr-monitor/events",
    { exposeHeadRoute: false },
    async (request, reply) => {
      const lifetime = new globalThis.AbortController();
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
    },
  );
  for (const filename of ["client.js", "host.css"])
    app.get(`/${filename}`, async (_request, reply) =>
      reply
        .type(filename.endsWith("css") ? "text/css" : "text/javascript")
        .send(await readFile(path.join(output, filename))),
    );
  app.get("/", async (request, reply) => {
    if (request.headers.cookie !== `pr-monitor-fixture=${session}` || !allowed)
      return reply.code(403).send("Fixture access required");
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
    } satisfies PrMonitorViewProps;
    return reply
      .type("text/html")
      .send(
        `<!doctype html><html lang="en" data-theme="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/host.css"><title>PR Monitor browser qualification</title></head><body><main style="max-width:1200px;margin:auto;padding:24px"><div id="root"></div></main><script id="seed" type="application/json">${JSON.stringify(seed).replaceAll("<", "\\u003c")}</script><script type="module" src="/client.js"></script></body></html>`,
      );
  });
}
async function webhook(
  base: string,
  {
    valid = true,
    repositoryId = 2,
    signal,
  }: { valid?: boolean; repositoryId?: number; signal?: AbortSignal } = {},
) {
  const deliveryId = randomUUID();
  const body = JSON.stringify(
    fixture.checkRunEvent({ installationId: 1, repositoryId }),
  );
  const response = await globalThis.fetch(`${base}/webhooks/github`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-github-event": "check_run",
      "x-github-delivery": deliveryId,
      "x-hub-signature-256": `sha256=${valid ? createHmac("sha256", webhookSecret).update(body).digest("hex") : "0".repeat(64)}`,
    },
    body,
    signal: globalThis.AbortSignal.any([
      ...(signal ? [signal] : []),
      globalThis.AbortSignal.timeout(15_000),
    ]),
  });
  await response.body?.cancel().catch(() => {});
  return { status: response.status, deliveryId };
}
async function run() {
  // Record the initial source fingerprint for comparison after cleanup.
  Object.assign(receipt, await sourceIdentity());
  await bundle();
  await routes(await createPrMonitorReader(fixture.transport));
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
  receipt.browserVersion = browser.version();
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
  const observed = await observeMonitor(page, scope);
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await Promise.all([
    page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/dashboard/pr-monitor",
    ),
    page.goto(base),
  ]);
  await page.getByRole("button", { name: /Open pull request #3:/ }).click();
  const ci = page.getByRole("region", { name: "CI lane", exact: true });
  await ci.getByText("Queued", { exact: true }).waitFor();
  await page.getByText("Live updates connected", { exact: true }).waitFor();
  await observed.after(undefined);
  // Bound the signed-update proof and require reconciliation of its delivery.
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
    fixture.setPhase("passed");
    assert.equal(
      (
        await deadline.wait(() =>
          webhook(base, { valid: false, signal: deadline.signal }),
        )
      ).status,
      401,
    );
    assert.equal(revision, null);
    assert.equal(
      (
        await deadline.wait(() =>
          webhook(base, { repositoryId: 99, signal: deadline.signal }),
        )
      ).status,
      200,
    );
    assert.equal(revision, null);
    await deadline.wait(() => page.waitForTimeout(250));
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
      webhook(base, { signal: deadline.signal }),
    );
    assert.equal(verified.status, 200);
    assert.equal(revision, verified.deliveryId);
    await deadline.wait(() =>
      observed.after(
        beforeRevision,
        deadline.remaining(15_000),
        verified.deliveryId,
      ),
    );
    assert.equal(
      await deadline.wait(() => observed.revision()),
      verified.deliveryId,
    );
    await deadline.wait(() =>
      ci
        .getByText("Passed", { exact: true })
        .waitFor({ timeout: deadline.remaining(15_000) }),
    );
    assert.equal(
      await deadline.wait(() => observed.firstPassedRevision()),
      verified.deliveryId,
      "Passed must first appear after the exact signed revision is received",
    );
    const snapshotStarts = await deadline.wait(() =>
      observed.firstPassedSnapshotStarts(),
    );
    assert(
      snapshotStarts &&
        snapshotStarts.length > 0 &&
        snapshotStarts.every((revision) => revision === verified.deliveryId),
      "Every snapshot request preceding the first Passed render must start after the exact signed delivery",
    );
  });
  receipt.signedUpdateElapsedMs = performance.now() - signedUpdateStartedAt;
  assert(receipt.signedUpdateElapsedMs < 25_000);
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
    "Invalid signature and the injected fixture repository filter cannot invalidate; the browser observes the exact verified delivery revision and queued CI becomes passed before the 30-second fallback poll; earlier failed attempts and review/merge remain independent",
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
  fixture.setPhase("pushed");
  const beforePush = await observed.revision();
  assert.equal((await webhook(base)).status, 200);
  await observed.after(beforePush);
  await ci.getByText("Queued", { exact: true }).waitFor({ timeout: 15_000 });
  await page
    .getByLabel(`Head commit ${"b".repeat(40)}`)
    .first()
    .waitFor();
  receipt.checks.push(
    "New head invalidates previous success; hostile title stays escaped; six responsive light/dark views have no viewport overflow",
  );
  fixture.setRateLimited(true);
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page
    .getByText(/GitHub has temporarily limited requests/)
    .first()
    .waitFor();
  await observed.settled();
  await page.getByText(/Showing a saved snapshot/).waitFor();
  const before = fixture.calls();
  const beforeReads = observed.reads();
  const beforeRevision = await observed.revision();
  const cooldownDelivery = await webhook(base);
  assert.equal(cooldownDelivery.status, 200);
  assert.equal(revision, cooldownDelivery.deliveryId);
  await observed.received(beforeRevision, cooldownDelivery.deliveryId);
  // Observe a full debounce window: cooldown hints must not trigger a read.
  await page.waitForTimeout(500);
  assert.equal(fixture.calls(), before);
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
  receipt.checks.push(
    "Successful webhook is observed by the browser's real EventSource; after reconciliation debounce, rate-limit retry deadline blocks browser/provider reads and manual refresh while the saved previous-head snapshot remains visible",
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
  const reload = await page.reload({ waitUntil: "domcontentloaded" });
  assert.equal(reload?.status(), 403);
  assert.equal(await page.locator("#seed").count(), 0);
  assert.deepEqual(pageErrors, []);
  receipt.checks.push(
    "Stream reauthorization denial clears private list/detail and closes updates; revoked reload contains no HTML seed; no renderer errors",
  );
  receipt.passed = true;
}
try {
  await run();
} catch (error) {
  receipt.error =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.exitCode = 1;
} finally {
  await cleanupFixture(
    [
      ["browser", () => browser?.close()],
      ["server", () => app.close()],
      [
        "source evidence",
        async () => {
          assert.deepEqual(
            await sourceIdentity(),
            {
              head: receipt.head,
              worktreeDeltaSha256: receipt.worktreeDeltaSha256,
            },
            "Source changed during PR Monitor browser qualification",
          );
          receipt.checks.push(
            "HEAD and start/end worktree fingerprints only; not immutable build-input attestation",
          );
        },
      ],
      [
        "receipt",
        () =>
          writeFile(
            path.join(output, "receipt.json"),
            JSON.stringify(receipt, null, 2),
          ),
      ],
      [
        "stdout receipt",
        () => process.stdout.write(JSON.stringify(receipt, null, 2) + "\n"),
      ],
    ],
    (step) => {
      (receipt.cleanupFailures ??= []).push(step);
      receipt.passed = false;
      process.exitCode = 1;
    },
  );
}
