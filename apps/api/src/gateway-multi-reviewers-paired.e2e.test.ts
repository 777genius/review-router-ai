import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import Fastify from "fastify";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import * as gateway from "@agent-teams/account-gateway/contracts";
import {
  registerReviewActionV2ProtocolInfoRoute,
  registerReviewEvidenceV2Routes,
  registerReviewExecutionV2Routes,
  registerReviewPublicationRequestV2Routes,
  registerReviewRunControlV2Routes,
  registerReviewSnapshotReadV2Routes,
} from "@reviewrouter/features-action-control-plane/v2";
import {
  PrismaProviderAccountRepository,
  type WorkspaceAccountBinding,
} from "@reviewrouter/features-provider-accounts";
import { parseReviewConfigurationStrict } from "@reviewrouter/features-review-config";
import { PrismaReviewConfigurationRepository } from "@reviewrouter/features-review-config/composition";
import { parseReviewRunRuntimeSnapshot } from "@reviewrouter/features-review-run-control";
import {
  reviewerPlanDescriptorDigest,
  reviewModelDispatchContract,
  reviewModelDispatchDescriptorDigest,
  reviewModelDispatchNativeRetryContract,
  reviewModelDispatchNativeRetryDescriptorDigest,
  type ReviewAgentProfile,
  type ReviewModelDispatchProfileV2,
} from "@reviewrouter/shared";
import {
  systemPolicyWriteFixture,
  workspacePolicyFixture,
} from "../../../packages/features/review-config/src/tests/current-policy-fixture";
import { registerReviewRunGatewayCheckoutRoute } from "./review-run-gateway-checkout";
import { registerReviewRunGatewayRelayRoutes } from "./review-run-gateway-relay";
import { registerReviewRunSkillsRoute } from "./review-run-skills";
import { registerReviewModelDispatchRoutes } from "./review-model-dispatch";
import { reviewActionV2ProviderVoteLanesEnv } from "./review-action-v2-production-composition";
import {
  createReviewActionV2E2EHarness,
  resetReviewActionV2E2EDatabase,
} from "../../../scripts/review-action-v2-production-e2e/support/review-action-v2-e2e-harness";

const exec = promisify(execFile);
const databaseUrl = process.env.REVIEW_ROUTER_TEST_DATABASE_URL;
const actionSourceDir = process.env.REVIEW_ROUTER_ACTION_SOURCE_DIR;
const enabled =
  process.env.REVIEW_ROUTER_REVIEW_INVESTIGATION_PAIRED_E2E === "1";
if (enabled && (!databaseUrl || !actionSourceDir))
  throw new Error("paired_gateway_database_and_action_source_required");
const sha256 = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");
const redact = (value: string) =>
  value.replace(/^::add-mask::.*$/gm, "::add-mask::[redacted]");
const models = ["openai/gpt-5.4-mini", "openai/gpt-5.4-nano"];
const profileId = "openrouter-openai-responses-apikey-v1";

// Real compiled Action, signed OIDC, production API handlers, PostgreSQL and
// Gateway HTTP. Only external GitHub/provider effects and the approved binary
// are synthetic. This qualifies integration, not a live provider release.
(enabled ? it : it.skip).each([
  "shared",
  "independent",
  "unavailable-primary",
  "mixed-engines",
  "mixed-phase-incomplete",
  "mixed-filter-preserved",
  "accepted-result-recovery",
] as const)(
  "runs the compiled entrypoint through real API/SQL with %s Gateway allocations",
  async (scenario) => {
    const phaseIncomplete = scenario === "mixed-phase-incomplete";
    const filterPreserved = scenario === "mixed-filter-preserved";
    const acceptedRecovery = scenario === "accepted-result-recovery";
    const mixed =
      scenario === "mixed-engines" || phaseIncomplete || filterPreserved;
    const sharedAllocation = scenario === "shared" || mixed;
    const root = await mkdtemp(path.join(tmpdir(), "rr-multi-paired-"));
    const native = await nativeGateway();
    let fixture:
      | Awaited<ReturnType<typeof createReviewActionV2E2EHarness>>
      | undefined;
    const app = Fastify({ logger: false });
    let workerTimer: ReturnType<typeof setInterval> | undefined;
    let workerPass = Promise.resolve();
    let workerRunning = false;
    let workerError: unknown;
    let failPostCommitFreshness = false;
    let freshnessFailures = 0;
    let committedResults = 0;
    let releasedSources = 0;
    let sourcesReleased!: () => void;
    const sourceReleaseApplied = new Promise<void>((resolve) => {
      sourcesReleased = resolve;
    });
    let releaseAcknowledgements!: () => void;
    const heldAcknowledgements = new Promise<void>((resolve) => {
      releaseAcknowledgements = resolve;
    });
    try {
      // Synthetic executables remain CommonJS even inside an ESM checkout.
      await writeFile(
        path.join(root, "package.json"),
        JSON.stringify({ private: true, type: "commonjs" }),
      );
      await resetReviewActionV2E2EDatabase(databaseUrl!);
      const repository = await makeRepository(root);
      const artifact = path.join(actionSourceDir!, "dist/index.js");
      const artifactDigest = sha256(await readFile(artifact));
      const profiles = JSON.parse(
        await readFile(
          path.join(
            actionSourceDir!,
            "src/control-plane/review-agent-profiles.json",
          ),
          "utf8",
        ),
      ) as ReviewAgentProfile[];
      const approved = profiles.find(
        (profile) => profile.profileRef === "codex-default",
      )!;
      const approvedOcr = profiles.find(
        (profile) => profile.profileRef === "ocr-managed-v5",
      )!;
      const bin = path.join(root, "bin");
      await mkdir(bin);
      const childLog = path.join(root, "children.jsonl");
      const codex = path.join(bin, "synthetic-codex");
      await writeFile(
        codex,
        syntheticCodex(childLog, approved.packageVersion),
        { mode: 0o700 },
      );
      const binaryDigest = sha256(await readFile(codex));
      const ocr = path.join(bin, "synthetic-ocr");
      await writeFile(
        ocr,
        syntheticOcr(
          childLog,
          approvedOcr.packageVersion,
          phaseIncomplete
            ? "phase_incomplete"
            : filterPreserved
              ? "filter_preserved"
              : "complete",
        ),
        { mode: 0o700 },
      );
      const ocrDigest = sha256(await readFile(ocr));
      await writeFile(
        path.join(bin, "npm"),
        syntheticNpm(codex, approved.packageVersion),
        { mode: 0o700 },
      );
      await writeFile(path.join(bin, "git"), localGit(repository.directory), {
        mode: 0o700,
      });
      const limits = {
        requests: 8,
        concurrency: mixed ? 2 : 1,
        requestBytes: 1048576,
        outputBytes: 1048576,
        tokens: 16384,
      };
      const modelDispatchProfile: ReviewModelDispatchProfileV2 = {
        extensionId: reviewModelDispatchContract.extensionId,
        descriptorDigest: reviewModelDispatchDescriptorDigest,
        policyVersion: reviewModelDispatchContract.policyVersion,
        transports: ["account_gateway"],
        wireProtocols: ["openai-responses"],
        defaultAgentProfileRefs: { account_gateway: approvedOcr.profileRef },
        limits: {
          maxRequests: limits.requests,
          maxConcurrentRequests: 1,
          maxRequestBytes: limits.requestBytes,
          maxResponseBytes: limits.outputBytes,
          maxOutputTokens: limits.tokens,
        },
      };
      fixture = await createReviewActionV2E2EHarness(databaseUrl!, {
        modelTransport: "account_gateway",
        repositoryProviderSelection: "none",
        agentProfiles: [
          { ...approved, binarySha256: binaryDigest },
          ...(mixed ? [{ ...approvedOcr, binarySha256: ocrDigest }] : []),
        ],
        reviewerPlanProfile: {
          planVersion: 2,
          descriptorDigest: reviewerPlanDescriptorDigest,
        },
        ...(mixed ? { modelDispatchProfile } : {}),
        gatewayFixtureOrigin: native.origin,
        environmentOverrides: {
          [reviewActionV2ProviderVoteLanesEnv]: JSON.stringify([
            {
              providerKind: "codex",
              providerVoteIdentityHash: sha256("paired-codex"),
            },
            ...(mixed
              ? [
                  {
                    providerKind: "ocr",
                    providerVoteIdentityHash: sha256("paired-ocr"),
                  },
                ]
              : []),
          ]),
          REVIEW_ROUTER_ACCOUNT_GATEWAY_POLICY: JSON.stringify({
            profiles: [{ profileRef: profileId, limits }],
          }),
          REVIEW_ROUTER_ACCOUNT_GATEWAY_RELAY_ENABLED: "1",
          REVIEW_ROUTER_ACCOUNT_GATEWAY_ORIGIN: native.origin,
          REVIEW_ROUTER_ACCOUNT_GATEWAY_RUN_CONTROL_BEARER:
            "disposable-multi-control",
          REVIEW_ROUTER_ACCOUNT_GATEWAY_RELAY_POLICY: JSON.stringify({
            profiles: [
              {
                profile: {
                  profileId,
                  protocol: "openai-responses",
                  modelIds: models,
                  authKinds: ["api_key"],
                },
                outputTokens: limits.tokens,
              },
            ],
            ingressBytes: 1048576,
            requestTimeoutMs: 15000,
            waitBudgetMs: 0,
            maxWaits: 0,
            maxSessions: 4,
            maxInFlight: 4,
          }),
        },
      });
      const { prisma, workspaceId } = fixture;
      fixture.fakeGitHub.revision = repository;
      const accounts = new PrismaProviderAccountRepository(prisma);
      const bindings: WorkspaceAccountBinding[] = [];
      for (let index = 0; index < (sharedAllocation ? 1 : 2); index++) {
        const accountRef = `multi-account-${index}`;
        const connection = await prisma.providerAccountConnection.create({
          data: {
            ownerWorkspaceId: workspaceId,
            gatewayAccountRef: accountRef,
            profileRef: profileId,
            displayName: `Disposable reviewer ${index}`,
            state: "active",
          },
        });
        const binding = await accounts.compareAndSetBinding({
          workspaceId,
          connectionId: connection.id,
          expectedRevision: 0,
          state: "active",
        });
        bindings.push(binding);
        native.accounts.set(accountRef, {
          accountRef,
          ownerRef: `rrw_${sha256(`rr-workspace-owner-v1\0${workspaceId}`)}`,
          profileId,
          displayName: "Synthetic provider",
          metadataRevision: 1,
          authorizationEpoch: 7,
          state:
            scenario === "unavailable-primary" && index === 0
              ? "disabled"
              : "active",
        });
      }
      const config = parseReviewConfigurationStrict({
        ...workspacePolicyFixture,
        providers: models.map((model, index) => ({
          kind: "codex",
          authMode: "codex_account_gateway",
          model,
          reasoningEffort: index === 0 ? "high" : "medium",
          agenticContext: mixed && index === 1,
          fastMode: false,
          requiredHealthy: true,
          ...(mixed && index === 0
            ? { agentProfileRef: approved.profileRef }
            : {}),
          gatewayBindingId: bindings[sharedAllocation ? 0 : index]!.id,
          gatewayProfileRef: profileId,
        })),
        execution: {
          providerLimit: 2,
          providerMaxParallel: acceptedRecovery ? 1 : 2,
          inlineMinAgreement: 2,
        },
      });
      const target = { scope: "workspace" as const, workspaceId };
      await new PrismaReviewConfigurationRepository(
        prisma,
        undefined,
        false,
        undefined,
      ).saveNextVersion({
        target,
        expectedVersion: 1,
        ...systemPolicyWriteFixture(config, target),
      });
      const previousFetch = fixture.fakeGitHub.fetch;
      const issuedAppTokens = new Set<string>();
      let appMutations = 0;
      vi.spyOn(fixture.fakeGitHub, "fetch").mockImplementation(
        async (input, init) => {
          const request =
            input instanceof Request ? input : new Request(String(input), init);
          const url = new URL(request.url);
          const graphqlBody =
            request.method === "POST" && url.pathname === "/graphql"
              ? ((await request.clone().json()) as { query?: string })
              : undefined;
          const mutation =
            ["POST", "PATCH", "PUT", "DELETE"].includes(request.method) &&
            !url.pathname.endsWith("/access_tokens") &&
            (url.pathname !== "/graphql" ||
              /\bmutation\b/u.test(graphqlBody?.query ?? ""));
          if (mutation) {
            const token = request.headers
              .get("authorization")
              ?.match(/^(?:Bearer|token) (.+)$/iu)?.[1];
            if (!token || !issuedAppTokens.has(token))
              return Response.json(
                { message: "fixture_app_installation_token_required" },
                { status: 403 },
              );
            appMutations++;
          }
          if (request.method === "POST" && url.pathname === "/graphql") {
            if (graphqlBody?.query?.includes("ReviewRouterThreadInventory"))
              return Response.json({
                data: {
                  repository: {
                    pullRequest: {
                      headRefOid: repository.headSha,
                      reviewThreads: {
                        pageInfo: { hasNextPage: false, endCursor: null },
                        nodes: [],
                      },
                    },
                  },
                },
              });
          }
          if (
            request.method === "POST" &&
            url.pathname.endsWith("/access_tokens")
          ) {
            const rawBody = await request.clone().text();
            const body = (rawBody ? JSON.parse(rawBody) : {}) as {
              permissions?: Record<string, string>;
            };
            if (
              body.permissions?.contents === "read" &&
              !body.permissions?.checks &&
              !body.permissions?.issues
            )
              return Response.json(
                {
                  token: "disposable-checkout-read",
                  expires_at: new Date(Date.now() + 600000).toISOString(),
                  permissions: body.permissions,
                  repository_selection: "selected",
                },
                { status: 201 },
              );
            const response = await previousFetch(input, init);
            const issued = (await response.clone().json()) as {
              token?: string;
            };
            if (response.ok && issued.token) issuedAppTokens.add(issued.token);
            return response;
          }
          if (
            request.method === "GET" &&
            url.pathname.endsWith("/pulls/42/files")
          )
            return Response.json([
              {
                filename: "tax.js",
                status: "modified",
                additions: 1,
                deletions: 1,
                changes: 2,
                patch: repository.patch,
              },
            ]);
          if (request.method === "GET" && url.pathname.endsWith("/pulls/42")) {
            if (failPostCommitFreshness) {
              freshnessFailures++;
              return Response.json(
                { message: "disposable_post_commit_github_outage" },
                { status: 503 },
              );
            }
            const response = await previousFetch(input, init);
            const body = (await response.json()) as Record<string, unknown>;
            return Response.json({
              ...body,
              title: "Review a small tax change",
              body: "Fix the total",
              html_url:
                "https://github.com/reviewrouter-e2e/disposable-review-v2/pull/42",
              user: { login: "fixture-owner" },
            });
          }
          return previousFetch(input, init);
        },
      );
      registerReviewActionV2ProtocolInfoRoute(app);
      const errors: unknown[] = [];
      const routes: string[] = [];
      app.addHook("onRequest", async (request) => {
        routes.push(`${request.method} ${request.url}`);
      });
      const authorize = fixture.routes.runControl.authorize!;
      await registerReviewRunControlV2Routes(app, {
        ...fixture.routes.runControl,
        authorize: {
          ...authorize,
          execute: async (request) => {
            try {
              return await authorize.execute(request);
            } catch (error) {
              errors.push({
                authorizationFailure:
                  error instanceof Error ? error.stack : String(error),
                issues:
                  error instanceof Error
                    ? Reflect.get(error, "issues")
                    : undefined,
              });
              throw error;
            }
          },
        },
      });
      await registerReviewRunSkillsRoute(app, fixture.routes.reviewSkills!);
      if (acceptedRecovery) {
        // Keep private handler details inside this disposable E2E fixture.
        // The public API intentionally maps unexpected failures to a generic
        // 500; expose the exact cause only if this qualification fails.
        // Capture safe route-level diagnostics too: a response serializer or
        // schema-binding error can occur after execute() returns successfully.
        // Never record tokens, request bodies, or raw capabilities.
        const executionRoutes = fixture.routes.execution;
        Object.defineProperty(executionRoutes, "recordProtocolRejection", {
          configurable: true,
          value: (diagnostic: {
            operationId: string;
            internalFailureClass?: string;
            internalFailureCode?: string;
            internalFailureCauseCode?: string;
            protocolErrorCode: string;
            protocolIssues: readonly string[];
          }) => {
            if (diagnostic.operationId.includes("adopt")) {
              errors.push({
                adoptionProtocolFailure: {
                  errorCode: diagnostic.protocolErrorCode,
                  issues: diagnostic.protocolIssues,
                  class: diagnostic.internalFailureClass,
                  code: diagnostic.internalFailureCode,
                  cause: diagnostic.internalFailureCauseCode,
                },
              });
            }
          },
        });
        const adopt = executionRoutes.adoptObservation!;
        const executeAdopt = adopt.execute;
        vi.spyOn(adopt, "execute").mockImplementation(async (request) => {
          try {
            return await executeAdopt(request);
          } catch (error) {
            // CI logs are public. Keep only known code slugs and source
            // locations, never raw errors or request/provider contents.
            const knownCode =
              error instanceof Error &&
              /^(?:review_execution|review_action_v2|adoption)_[a-z0-9_]{1,96}$/u.test(
                error.message,
              )
                ? error.message
                : undefined;
            const rawPrismaCode =
              error instanceof Error ? Reflect.get(error, "code") : undefined;
            const prismaCode =
              typeof rawPrismaCode === "string" &&
              /^P\d{4}$/u.test(rawPrismaCode)
                ? rawPrismaCode
                : undefined;
            const frames =
              error instanceof Error
                ? (error.stack ?? "")
                    .split("\n")
                    .slice(1, 9)
                    .flatMap((line) => {
                      const match = line.match(
                        /\/(?<source>(?:apps|packages|scripts)\/[A-Za-z0-9._/-]+:\d+:\d+)/u,
                      );
                      return match?.groups?.source ? [match.groups.source] : [];
                    })
                : [];
            errors.push({
              adoptionHandlerClass:
                error instanceof TypeError
                  ? "TypeError"
                  : error instanceof RangeError
                    ? "RangeError"
                    : error instanceof Error
                      ? "Error"
                      : "non_error_throwable",
              adoptionHandlerSlug: knownCode,
              adoptionHandlerCode: prismaCode,
              adoptionHandlerFrames: frames,
            });
            throw error;
          }
        });
        const commit = fixture.routes.evidence.commit!;
        const executeCommit = commit.execute;
        vi.spyOn(commit, "execute").mockImplementation(async (request) => {
          const result = await executeCommit(request);
          committedResults++;
          // Sequential reviewers leave one ordinarily satisfied slot and one
          // accepted but unattached source. Do not fabricate persisted state.
          if (committedResults === models.length) {
            failPostCommitFreshness = true;
          }
          return result;
        });
        const release = fixture.routes.execution.releaseLease!;
        const executeRelease = release.execute;
        vi.spyOn(release, "execute").mockImplementation(async (request) => {
          const result = await executeRelease(request);
          if (failPostCommitFreshness) {
            releasedSources++;
            if (releasedSources === 1) sourcesReleased();
            // The real transition is committed. Hold only its response so the
            // first runner cannot enter its outer Gateway cleanup.
            await heldAcknowledgements;
          }
          return result;
        });
      }
      await registerReviewExecutionV2Routes(app, fixture.routes.execution);
      await registerReviewEvidenceV2Routes(app, fixture.routes.evidence);
      await registerReviewSnapshotReadV2Routes(app, fixture.routes.snapshot);
      await registerReviewPublicationRequestV2Routes(
        app,
        fixture.routes.publication,
      );
      await registerReviewRunGatewayCheckoutRoute(
        app,
        fixture.routes.accountGatewayCheckout!,
      );
      await registerReviewRunGatewayRelayRoutes(
        app,
        fixture.routes.accountGatewayRelay!,
      );
      app.get("/__oidc", async () => ({
        value: await fixture!.createOidcToken(),
      }));
      app.all("/__github/*", async (request, reply) => {
        const url = `https://api.github.com/${request.url.slice("/__github/".length)}`;
        const headers = new Headers();
        for (const [name, value] of Object.entries(request.headers))
          if (value !== undefined)
            headers.set(name, Array.isArray(value) ? value.join(",") : value);
        const response = await fixture!.fakeGitHub.fetch(url, {
          method: request.method,
          headers,
          ...(request.body === undefined
            ? {}
            : { body: JSON.stringify(request.body) }),
        });
        return reply
          .status(response.status)
          .type("application/json")
          .send(await response.text());
      });
      app.addHook("onSend", async (request, reply, payload) => {
        if (reply.statusCode >= 400)
          errors.push({
            path: request.url,
            status: reply.statusCode,
            body: typeof payload === "string" ? payload : null,
          });
      });
      await app.listen({ host: "127.0.0.1", port: 0 });
      const origin = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      const preload = path.join(root, "preload.cjs");
      await writeFile(
        preload,
        preloadSource({
          artifact,
          artifactDigest,
          origin,
          binaries: [
            { from: approved.binarySha256, to: binaryDigest },
            ...(mixed
              ? [{ from: approvedOcr.binarySha256, to: ocrDigest }]
              : []),
          ],
        }),
      );
      const event = path.join(root, "event.json");
      await writeFile(
        event,
        JSON.stringify({
          action: "opened",
          number: 42,
          repository: {
            id: 987654321,
            name: "disposable-review-v2",
            full_name: "reviewrouter-e2e/disposable-review-v2",
            owner: { login: "reviewrouter-e2e" },
          },
          pull_request: {
            number: 42,
            head: {
              sha: repository.headSha,
              repo: { full_name: "reviewrouter-e2e/disposable-review-v2" },
            },
            base: {
              sha: repository.baseSha,
              repo: { full_name: "reviewrouter-e2e/disposable-review-v2" },
            },
          },
        }),
      );
      const home = path.join(root, "home"),
        runnerTemp = path.join(root, "runner");
      await mkdir(home);
      await mkdir(runnerTemp);
      // The public Action waits for the App publication receipt. Run the real
      // worker concurrently, as the deployed API/worker topology does.
      workerTimer = setInterval(() => {
        if (workerRunning) return;
        workerRunning = true;
        workerPass = fixture!
          .runWorkerUntilSettled()
          .catch((error: unknown) => {
            workerError ??= error;
          })
          .finally(() => {
            workerRunning = false;
          });
      }, 200);
      let output: { stdout: string; stderr: string };
      let expectedCoverageFailure = false;
      try {
        const originalDeadline = String(Date.now() + 300_000);
        const coldRepository = path.join(root, "cold-repository");
        const actionFixture = fixture;
        const runAction = (cold = false) =>
          exec(process.execPath, [artifact], {
            cwd: cold ? coldRepository : repository.directory,
            timeout: 90000,
            maxBuffer: 4 * 1024 * 1024,
            env: {
              PATH: `${bin}:/usr/bin:/bin`,
              HOME: cold ? path.join(root, "cold-home") : home,
              NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require=${preload}`]
                .filter(Boolean)
                .join(" "),
              ...(mixed ? { REVIEWROUTER_OCR_BINARY: ocr } : {}),
              ...(acceptedRecovery
                ? { REVIEWROUTER_EXECUTION_DEADLINE_EPOCH_MS: originalDeadline }
                : {}),
              CI: "true",
              GITHUB_ACTIONS: "true",
              GITHUB_EVENT_NAME: "pull_request",
              GITHUB_EVENT_PATH: event,
              GITHUB_REPOSITORY: "reviewrouter-e2e/disposable-review-v2",
              GITHUB_WORKSPACE: cold ? coldRepository : repository.directory,
              GITHUB_OUTPUT: path.join(root, cold ? "cold-output" : "output"),
              RUNNER_TEMP: cold ? path.join(root, "cold-runner") : runnerTemp,
              TMPDIR: cold ? path.join(root, "cold-runner") : runnerTemp,
              REVIEWROUTER_ACTION_V2_MODE: "t0",
              REVIEWROUTER_ACTION_VERSION: "a".repeat(40),
              REVIEW_ROUTER_MODE: "account-gateway",
              INPUT_MODE: "account-gateway",
              INPUT_API_URL: "https://multi-paired.reviewrouter.invalid",
              INPUT_CONTROL_PLANE_URL:
                "https://multi-paired.reviewrouter.invalid",
              REVIEWROUTER_API_URL: "https://multi-paired.reviewrouter.invalid",
              REVIEWROUTER_CONTROL_PLANE_URL:
                "https://multi-paired.reviewrouter.invalid",
              REVIEWROUTER_OIDC_AUDIENCE:
                actionFixture.env.REVIEW_ROUTER_ACTION_OIDC_AUDIENCE!,
              INPUT_OIDC_AUDIENCE:
                actionFixture.env.REVIEW_ROUTER_ACTION_OIDC_AUDIENCE!,
              INPUT_PROVIDER_INSTANCE_ID: "codex-rotating:987654321",
              INPUT_WORKFLOW_SCHEMA_VERSION: "2",
              ACTIONS_ID_TOKEN_REQUEST_URL:
                "https://token.actions.githubusercontent.com/token",
              ACTIONS_ID_TOKEN_REQUEST_TOKEN: "disposable-request-token",
            },
          });
        let result: Awaited<ReturnType<typeof runAction>>;
        if (acceptedRecovery) {
          const first = runAction();
          // Observe settlement immediately; the intentionally killed child
          // must never create an unhandled rejection or escape cleanup.
          const firstOutcome = first.then(
            () => ({ stopped: false as const, signal: null }),
            (error: unknown) => ({
              stopped: true as const,
              signal:
                error instanceof Error ? Reflect.get(error, "signal") : null,
            }),
          );
          let timeout: ReturnType<typeof setTimeout> | undefined;
          try {
            await Promise.race([
              sourceReleaseApplied,
              firstOutcome.then(() => {
                throw new Error(
                  "accepted_recovery_runner_exited_before_release",
                );
              }),
              new Promise<never>((_, reject) => {
                timeout = setTimeout(
                  () => reject(new Error("accepted_recovery_release_timeout")),
                  45000,
                );
              }),
            ]);
            clearTimeout(timeout);
            expect(committedResults).toBe(models.length);
            expect(releasedSources).toBe(1);
            expect(freshnessFailures).toBeGreaterThan(0);
            expect(native.closes).toEqual([]);
            const original = await prisma.reviewExecutionV2.findFirstOrThrow({
              where: { workspaceId },
            });
            expect(original.state).toBe("running");
            const authoritySelection = {
              authorizationId: true,
              producerReleaseId: true,
              state: true,
              expiresAt: true,
              maxExpiresAt: true,
              mutationEpoch: true,
              reviewRevisionHash: true,
              runtimeSnapshotCanonicalJson: true,
            } as const;
            const originalAuthority =
              await prisma.reviewRunAuthorization.findUniqueOrThrow({
                where: { authorizationId: original.authorizationId },
                select: authoritySelection,
              });
            expect(originalAuthority.state).toBe("active");
            expect(originalAuthority.expiresAt.getTime()).toBeGreaterThan(
              Date.now(),
            );
            expect(
              originalAuthority.maxExpiresAt.getTime(),
            ).toBeGreaterThanOrEqual(originalAuthority.expiresAt.getTime());
            const originalBindings =
              await prisma.reviewRunGatewayAllocationExecution.findMany({
                where: { authorizationId: original.authorizationId },
                orderBy: { allocationId: "asc" },
                select: {
                  allocationId: true,
                  gatewayExecutionCanonicalJson: true,
                },
              });
            expect(originalBindings).toHaveLength(models.length);
            const originalSlots =
              await prisma.reviewExecutionWorkSlotV2.findMany({
                where: {
                  executionId: original.executionId,
                  taskKind: "finding_discovery",
                },
              });
            expect(originalSlots).toHaveLength(models.length);
            const unattachedSlots = originalSlots.filter(
              (slot) => slot.state === "exhausted",
            );
            expect(unattachedSlots).toHaveLength(1);
            expect(unattachedSlots[0]).toMatchObject({
              attemptBudget: 1,
              nextAttemptOrdinal: 2,
              activeLeaseId: null,
              acceptedObservationRefId: null,
            });
            expect(
              originalSlots.filter((slot) => slot.state === "satisfied"),
            ).toHaveLength(1);
            const originals = await prisma.reviewEvidenceObservation.findMany({
              where: { sourceExecutionId: original.executionId },
              orderBy: { observationId: "asc" },
            });
            expect(originals).toHaveLength(models.length);
            const originalLeases =
              await prisma.reviewInvocationLeaseV2.findMany({
                where: {
                  executionId: original.executionId,
                  purpose: "provider_execution",
                },
                orderBy: { leaseId: "asc" },
              });
            expect(originalLeases).toHaveLength(models.length);
            for (const lease of originalLeases)
              expect(lease.state).toBe("released");
            const originalSource = originals.find(
              (observation) =>
                observation.sourceWorkSlotId === unattachedSlots[0]!.workSlotId,
            );
            expect(originalSource).toBeDefined();
            const originalSourceLease = originalLeases.find(
              (lease) => lease.leaseId === originalSource!.sourceLeaseId,
            );
            expect(originalSourceLease).toMatchObject({
              workSlotId: unattachedSlots[0]!.workSlotId,
              authorizationId: original.authorizationId,
              attemptOrdinal: 1,
              fencingToken: originalSource!.sourceFencingToken,
            });
            expect(
              originalSourceLease!.resultReportUntil.getTime(),
            ).toBeGreaterThan(Date.now());
            const admissionCalls = native.calls.filter((call) =>
              /\/internal\/v1\/run-access|\/dispatch\b/.test(call),
            );
            const originalRequests = [...native.requests.keys()];
            const originalModelReads = structuredClone(native.modelReads);
            expect(
              originalModelReads.map((read) => read.accountRef).sort(),
            ).toEqual(["multi-account-0", "multi-account-1"]);
            expect(first.child.kill("SIGKILL")).toBe(true);
            expect(await firstOutcome).toEqual({
              stopped: true,
              signal: "SIGKILL",
            });
            failPostCommitFreshness = false;
            releaseAcknowledgements();
            await mkdir(path.join(root, "cold-home"));
            await mkdir(path.join(root, "cold-runner"));
            await exec("/usr/bin/git", [
              "clone",
              "--no-local",
              "--no-hardlinks",
              repository.directory,
              coldRepository,
            ]);
            // No source IDs, manifests, local artifacts or restored execution
            // are supplied to this fresh public Action process. Its separate
            // checkout contains only the original committed Git data.
            result = await runAction(true);
            const firstModelReads = native.modelReads.slice(
              0,
              originalModelReads.length,
            );
            expect(firstModelReads).toEqual(originalModelReads);
            for (const originalRead of originalModelReads) {
              expect(
                native.modelReads.filter(
                  (read) => read.accountRef === originalRead.accountRef,
                ),
              ).toEqual([originalRead, originalRead]);
            }
            expect(
              native.calls.filter((call) =>
                /\/internal\/v1\/run-access|\/dispatch\b/.test(call),
              ),
            ).toEqual(admissionCalls);
            expect([...native.requests.keys()]).toEqual(originalRequests);
            expect(
              await prisma.reviewInvocationLeaseV2.findMany({
                where: {
                  executionId: original.executionId,
                  purpose: "provider_execution",
                },
                orderBy: { leaseId: "asc" },
              }),
            ).toEqual(originalLeases);
            expect(
              await prisma.reviewEvidenceObservation.findMany({
                where: { sourceExecutionId: original.executionId },
                orderBy: { observationId: "asc" },
              }),
            ).toEqual(originals);
            expect(
              await prisma.reviewRunAuthorization.findUniqueOrThrow({
                where: { authorizationId: original.authorizationId },
                select: authoritySelection,
              }),
            ).toEqual(originalAuthority);
            expect(
              await prisma.reviewExecutionV2.findUniqueOrThrow({
                where: { executionId: original.executionId },
              }),
            ).toMatchObject({
              generation: original.generation,
              planHash: original.planHash,
              admissionDeadlineAt: original.admissionDeadlineAt,
              executionDeadlineAt: original.executionDeadlineAt,
            });
            expect(
              await prisma.reviewRunGatewayAllocationExecution.findMany({
                where: { authorizationId: original.authorizationId },
                orderBy: { allocationId: "asc" },
                select: {
                  allocationId: true,
                  gatewayExecutionCanonicalJson: true,
                },
              }),
            ).toEqual(originalBindings);
            const adoptionLeases =
              await prisma.reviewInvocationLeaseV2.findMany({
                where: {
                  executionId: original.executionId,
                  purpose: "observation_adoption",
                },
              });
            expect(adoptionLeases).toHaveLength(1);
            expect(adoptionLeases[0]).toMatchObject({
              authorizationId: original.authorizationId,
              workSlotId: unattachedSlots[0]!.workSlotId,
              sourceObservationId: originalSource!.observationId,
            });
            const observationRefs =
              await prisma.reviewExecutionObservationRefV2.findMany({
                where: { executionId: original.executionId },
              });
            expect(observationRefs).toHaveLength(models.length);
            const restoredSlots =
              await prisma.reviewExecutionWorkSlotV2.findMany({
                where: {
                  executionId: original.executionId,
                  taskKind: "finding_discovery",
                },
              });
            for (const slot of restoredSlots) {
              expect(slot.state).toBe("satisfied");
              expect(slot.nextAttemptOrdinal).toBe(2);
              const observation = originals.find(
                (source) => source.sourceWorkSlotId === slot.workSlotId,
              );
              expect(observation).toBeDefined();
              const observationRef = observationRefs.find(
                (ref) => ref.workSlotId === slot.workSlotId,
              );
              expect(observationRef).toMatchObject({
                observationId: observation!.observationId,
                payloadHash: observation!.payloadHash,
                sourceExecutionId: original.executionId,
                sourceLeaseId: observation!.sourceLeaseId,
                sourceFencingToken: observation!.sourceFencingToken,
              });
              expect(slot.acceptedObservationRefId).toBe(
                observationRef!.observationRefId,
              );
            }
          } finally {
            clearTimeout(timeout);
            if (
              first.child.exitCode === null &&
              first.child.signalCode === null
            )
              first.child.kill("SIGKILL");
            await firstOutcome;
            releaseAcknowledgements();
          }
        } else {
          result = await runAction();
        }
        output = {
          stdout: redact(result.stdout),
          stderr: redact(result.stderr),
        };
      } catch (error) {
        const processError = error as Error & {
          code?: number;
          stdout?: string;
          stderr?: string;
        };
        // Preserve the real subprocess cause, but strip its captured Actions
        // masking lines before Vitest can serialize that cause on a failure.
        processError.message = redact(processError.message);
        if (processError.stack) processError.stack = redact(processError.stack);
        if (processError.stdout)
          processError.stdout = redact(processError.stdout);
        if (processError.stderr)
          processError.stderr = redact(processError.stderr);
        if (
          processError.code === 1 &&
          ((scenario === "unavailable-primary" &&
            // Runtime 1.0.240 and older name a stopped reviewer's work
            // admission_limited; later releases name the provider failure.
            /::error::required_(?:admission_limited|work_exhausted)\b/.test(
              processError.stdout ?? "",
            )) ||
            (phaseIncomplete &&
              /::error::required_review_coverage_incomplete\b/.test(
                processError.stdout ?? "",
              )))
        ) {
          expectedCoverageFailure = phaseIncomplete;
          output = {
            stdout: redact(processError.stdout ?? ""),
            stderr: redact(processError.stderr ?? ""),
          };
        } else {
          const executionStates = await prisma.reviewExecutionV2.findMany({
            where: { workspaceId },
            select: { state: true },
          });
          const children = await readFile(childLog, "utf8").catch(() => "");
          throw new Error(
            `compiled_multi_review_failed:${JSON.stringify({ message: redact(processError.message), stdout: redact(processError.stdout ?? ""), stderr: redact(processError.stderr ?? ""), errors, routes: [...new Set(routes)], executionStates, native: native.calls, children })}`,
            { cause: error },
          );
        }
      }
      if (phaseIncomplete) {
        expect(expectedCoverageFailure).toBe(true);
        expect(output.stdout).toMatch(
          /::error::required_review_coverage_incomplete\b/,
        );
      }
      const authorizations = await prisma.reviewRunAuthorization.findMany({
        where: { workspaceId },
      });
      expect(authorizations).toHaveLength(1);
      const snapshot = parseReviewRunRuntimeSnapshot(
        authorizations[0]!.runtimeSnapshotCanonicalJson,
      );
      expect(snapshot?.snapshotVersion).toBe(4);
      if (snapshot?.snapshotVersion !== 4)
        throw new Error("captured_reviewer_snapshot_required");
      expect(snapshot).not.toHaveProperty("modelDispatchCapability");
      if (mixed)
        expect(snapshot.reviewers).toMatchObject([
          {
            providerIndex: 0,
            agenticContext: false,
            agentProfile: {
              agentKind: "codex",
              profileRef: approved.profileRef,
            },
          },
          {
            providerIndex: 1,
            agenticContext: true,
            agentProfile: {
              agentKind: "ocr",
              profileRef: approvedOcr.profileRef,
            },
          },
        ]);
      const executions = await prisma.reviewExecutionV2.findMany({
        where: { workspaceId },
      });
      expect(executions, output.stdout).toHaveLength(1);
      const failed = scenario === "unavailable-primary";
      expect(executions[0]?.state, output.stdout).toBe(
        failed ? "partial" : "completed",
      );
      expect(executions[0]?.finalizedArtifactId).not.toBeNull();
      const slots = await prisma.reviewExecutionWorkSlotV2.findMany({
        where: {
          executionId: executions[0]!.executionId,
          taskKind: "finding_discovery",
        },
      });
      expect(slots).toHaveLength(2);
      expect(
        new Set(slots.map((slot) => slot.providerVoteIdentityHash)).size,
      ).toBe(2);
      if (mixed)
        expect(
          [...new Set(slots.map((slot) => slot.providerKind))].sort(),
        ).toEqual(["codex", "ocr"]);
      expect(
        slots.filter((slot) => slot.acceptedObservationRefId !== null),
      ).toHaveLength(failed ? 1 : 2);
      expect(native.requestModels.sort()).toEqual(
        failed ? [models[1]] : [...models].sort(),
      );
      expect(
        native.requestSettings.sort((a, b) => a.model.localeCompare(b.model)),
      ).toEqual(
        models.flatMap((model, index) =>
          failed && index === 0
            ? []
            : [{ model, effort: index === 0 ? "high" : "medium" }],
        ),
      );
      expect(native.modelReads.map((read) => read.accountRef).sort()).toEqual(
        failed
          ? ["multi-account-1"]
          : sharedAllocation
            ? ["multi-account-0", "multi-account-0"]
            : acceptedRecovery
              ? [
                  "multi-account-0",
                  "multi-account-0",
                  "multi-account-1",
                  "multi-account-1",
                ]
              : ["multi-account-0", "multi-account-1"],
      );
      expect(native.preparations).toHaveLength(
        scenario === "independent" || acceptedRecovery ? 2 : 1,
      );
      expect(native.maxActive).toBe(
        scenario === "independent" || mixed ? 2 : 1,
      );
      expect(new Set(native.closes).size).toBe(native.preparations.length);
      expect(native.closes).toHaveLength(native.preparations.length);
      for (const request of native.requests.values()) {
        const reviewer = snapshot.reviewers.find(
          (row) => row.requestedModel === request.model,
        );
        expect(reviewer).toBeDefined();
        const allocation = snapshot.allocations.find(
          (row) => row.allocationId === reviewer?.transport.allocationId,
        );
        expect(allocation).toBeDefined();
        expect(
          native.executions.get(request.executionRef)?.intent.operationId,
        ).toBe(allocation?.operationId);
        expect(request.admission).toMatchObject({
          accountRef: allocation?.permittedAccountRef,
          invocationRef: allocation?.invocationId,
          attemptRef: allocation?.attemptId,
        });
        expect(request.requestRef).toMatch(
          new RegExp(
            `^rr-request-${sha256(reviewer!.reviewerId).slice(0, 24)}-`,
          ),
        );
      }
      expect(native.requests.size).toBe(failed ? 1 : 2);
      const children = (await readFile(childLog, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .filter((child) => child.event === "completed");
      expect(new Set(children.map((child) => child.home)).size).toBe(
        failed ? 1 : 2,
      );
      expect(new Set(children.map((child) => child.capabilityHash)).size).toBe(
        failed ? 1 : 2,
      );
      await fixture.runWorkerUntilSettled();
      expect(fixture.fakeGitHub.comments).toHaveLength(1);
      expect(issuedAppTokens.size).toBeGreaterThan(0);
      expect(appMutations).toBeGreaterThan(0);
      expect(fixture.fakeGitHub.comments[0]?.user.login).toBe(
        "reviewrouter-e2e[bot]",
      );
      if (phaseIncomplete || filterPreserved) {
        const observation =
          await prisma.reviewEvidenceObservation.findFirstOrThrow({
            where: {
              sourceExecutionId: executions[0]!.executionId,
              providerKind: "ocr",
            },
          });
        expect(observation.qualityFlagsJson).toEqual(
          phaseIncomplete
            ? [
                "context_inspection_incomplete",
                "provider_warning",
                "review_phase_incomplete",
              ]
            : ["provider_warning"],
        );
        const artifact =
          await prisma.finalizedReviewProjectionArtifactV2.findUniqueOrThrow({
            where: { executionId: executions[0]!.executionId },
          });
        const projection = JSON.parse(artifact.projectionEnvelopeCanonicalJson);
        expect(artifact.coverageState).toBe("completed");
        expect(projection.coverage).toMatchObject({
          state: phaseIncomplete ? "partial" : "complete",
          reviewedFiles: 1,
          unreviewedFiles: 0,
        });
        const summary = fixture.fakeGitHub.comments[0]!.body;
        expect(summary).toContain(
          phaseIncomplete
            ? "<!-- reviewrouter:review-status:incomplete -->"
            : "<!-- reviewrouter:review-status:complete -->",
        );
        if (phaseIncomplete) {
          expect(observation.findingCount).toBe(1);
          expect(summary).toContain("A review phase could not be completed.");
          expect(summary).toContain("Tax percentage is added as currency.");
        } else {
          expect(summary).not.toContain(
            "A review phase could not be completed.",
          );
        }
        expect(summary).not.toContain("review_phase_incomplete");
        expect(summary).not.toContain("private_phase_reason_923");
        expect(
          await prisma.reviewSnapshot.count({
            where: { sourceExecutionId: executions[0]!.executionId },
          }),
        ).toBe(phaseIncomplete ? 0 : 1);
      }
      expect(
        acceptedRecovery
          ? errors.filter(
              (error) =>
                !(
                  typeof error === "object" &&
                  error !== null &&
                  Reflect.get(error, "status") === 503 &&
                  Reflect.get(error, "path") ===
                    "/__github/repos/reviewrouter-e2e/disposable-review-v2/pulls/42" &&
                  Reflect.get(error, "body") ===
                    JSON.stringify({
                      message: "disposable_post_commit_github_outage",
                    })
                ),
            )
          : errors,
      ).toEqual([]);
      expect(workerError).toBeUndefined();
      await mkdir(path.resolve("tmp/multi-reviewer-e2e"), { recursive: true });
      await writeFile(
        path.resolve(`tmp/multi-reviewer-e2e/${scenario}.json`),
        JSON.stringify(
          {
            artifactDigest,
            nodeVersion: process.version,
            scenario,
            executions: executions.length,
            reviewers: slots.length,
            accepted: slots.filter((slot) => slot.acceptedObservationRefId)
              .length,
            preparations: native.preparations.length,
            maxActive: native.maxActive,
            publications: fixture.fakeGitHub.comments.length,
          },
          null,
          2,
        ),
      );
    } finally {
      releaseAcknowledgements();
      clearInterval(workerTimer);
      await workerPass;
      await app.close();
      await fixture?.close();
      await native.close();
      vi.restoreAllMocks();
      await rm(root, { recursive: true, force: true });
    }
  },
  120000,
);

const nativeRetryEnabled =
  process.env.REVIEW_ROUTER_NATIVE_RETRY_JOINED_E2E === "1";
if (
  nativeRetryEnabled &&
  (!databaseUrl ||
    !actionSourceDir ||
    !process.env.REVIEW_ROUTER_NATIVE_RETRY_NATIVE_SOURCE ||
    !process.env.REVIEW_ROUTER_NATIVE_RETRY_GATEWAY_SOURCE)
)
  throw new Error("paired_native_retry_sources_and_database_required");

// The producer's existing Go fixture owns the real PostgreSQL conflict, native
// provider entry and held physical-close acknowledgement. This broker joins the
// existing compiled public Action/API fixture to those exact producer phases.
(nativeRetryEnabled ? it : it.skip).each(["private", "public"] as const)(
  "joins the compiled Action with real native attested retry through %s ingress",
  async (mode) => {
    const root = await mkdtemp(path.join(tmpdir(), "rr-native-retry-paired-"));
    const app = Fastify({ logger: false });
    const broker = Fastify({ logger: false, bodyLimit: 16_384 });
    const brokerToken = randomBytes(32).toString("hex");
    const priorPaid = deferred();
    const currentAllowed = deferred();
    const currentPaid = deferred();
    const finishAllowed = deferred();
    let fixture:
      | Awaited<ReturnType<typeof createReviewActionV2E2EHarness>>
      | undefined;
    let ingress: ReturnType<typeof createServer> | undefined;
    let workerTimer: ReturnType<typeof setInterval> | undefined;
    let workerPass = Promise.resolve();
    let workerRunning = false;
    let workerError: unknown;
    let action: ReturnType<typeof exec> | undefined;
    let brokerFailure: unknown;
    let actionOutcome:
      | Promise<{ stdout: string; stderr: string } | { error: unknown }>
      | undefined;
    let startAction: (() => void) | undefined;
    const logicalAuthorityHorizonMs = 190 * 60_000;
    const observationWindowMs = 120_000;
    let originalDeadline = "";
    let observationDeadline = "";
    let originalAuthorization: string | undefined;
    let originalExecution: string | undefined;
    let originalBinding: string | null | undefined;
    let originalCutoff: Date | undefined;
    let firstDispatch: unknown;
    let originalExecutionFacts: unknown;
    const executionSelection = {
      generation: true,
      planHash: true,
      admissionDeadlineAt: true,
      executionDeadlineAt: true,
    } as const;
    const issuedAppTokens = new Set<string>();
    let appMutations = 0;
    let verified = false;
    let publicRequests = 0;
    let runAccessRequests = 0;
    const originalFetch = globalThis.fetch;
    const artifact = path.join(actionSourceDir!, "dist/index.js");
    const artifactDigest = sha256(await readFile(artifact));
    const nativeSource = process.env.REVIEW_ROUTER_NATIVE_RETRY_NATIVE_SOURCE!;
    const gatewaySource =
      process.env.REVIEW_ROUTER_NATIVE_RETRY_GATEWAY_SOURCE!;
    const joinedRunner = path.join(
      gatewaySource,
      "services/account-gateway/test/native-non-entry-joined.ts",
    );
    const runnerDigest = sha256(await readFile(joinedRunner));
    expect(runnerDigest).toBe(
      "5f32434b9fb57c478b1e42acf9801a83300b05db7197767699bdedd272980396",
    );
    const authority = z.strictObject({
      gatewayOrigin: z.url(),
      nativePublicOrigin: z.url(),
      mode: z.enum(["private", "public"]),
      runControlBearer: z.string().regex(/^[A-Za-z0-9._~-]{16,1024}$/),
      accountRef: gateway.reference,
      profileId: gateway.reference,
      model: z.string().min(1),
      deadline: z.iso.datetime(),
      observationDeadline: z.iso.datetime(),
    });
    const waitForPhase = async (phase: Promise<void>) => {
      if (!actionOutcome) throw new Error("native_retry_action_not_started");
      await Promise.race([
        phase,
        actionOutcome.then((outcome) => {
          throw new Error(
            "native_retry_action_exited_before_phase:" +
              redact(
                "error" in outcome
                  ? String(outcome.error)
                  : outcome.stdout + outcome.stderr,
              ),
          );
        }),
      ]);
    };
    const rows = () =>
      fixture!.prisma.reviewRunCompanionDispatchV1.findMany({
        where: { authorizationId: originalAuthorization! },
        orderBy: { requestOrdinal: "asc" },
      });
    try {
      await resetReviewActionV2E2EDatabase(databaseUrl!);
      await writeFile(
        path.join(root, "package.json"),
        '{"private":true,"type":"commonjs"}',
      );
      const repository = await makeRepository(root);
      const profiles = JSON.parse(
        await readFile(
          path.join(
            actionSourceDir!,
            "src/control-plane/review-agent-profiles.json",
          ),
          "utf8",
        ),
      ) as ReviewAgentProfile[];
      const approved = profiles.find(
        (profile) => profile.profileRef === "ocr-managed-v5",
      )!;
      expect(approved).toBeDefined();
      const bin = path.join(root, "bin");
      await mkdir(bin);
      const ocr = path.join(bin, "synthetic-ocr");
      const childLog = path.join(root, "children.jsonl");
      broker.addHook("onRequest", async (request, reply) => {
        if (request.headers.authorization !== "Bearer " + brokerToken)
          await reply.code(403).send({ error: "fixture_broker_denied" });
      });
      broker.addHook("onError", async (_request, _reply, error) => {
        brokerFailure ??= error;
      });
      broker.post("/child/prior", async () => {
        priorPaid.resolve();
        await currentAllowed.promise;
        return { phase: "current-allowed" };
      });
      broker.post("/child/current", async () => {
        currentPaid.resolve();
        await finishAllowed.promise;
        return { phase: "finish-allowed" };
      });
      broker.post("/prepare", async (request) => {
        if (fixture) throw new Error("native_retry_prepare_once");
        const input = authority.parse(request.body);
        expect(input.mode).toBe(mode);
        expect(input.profileId).toBe("openai-responses-apikey-v1");
        expect(input.model).toBe("synthetic-model");
        originalDeadline = input.deadline;
        observationDeadline = input.observationDeadline;
        expect(Date.parse(observationDeadline) - Date.now()).toBeGreaterThan(0);
        expect(
          Date.parse(observationDeadline) - Date.now(),
        ).toBeLessThanOrEqual(observationWindowMs);
        expect(
          Date.parse(originalDeadline) - Date.parse(observationDeadline),
        ).toBe(logicalAuthorityHorizonMs - observationWindowMs);
        expect(Date.parse(originalDeadline) - Date.now()).toBeGreaterThan(
          60_000,
        );
        await writeFile(
          ocr,
          syntheticOcr(childLog, approved.packageVersion, "complete", {
            origin: brokerOrigin,
            token: brokerToken,
            deadline: observationDeadline,
          }),
          { mode: 0o700 },
        );
        for (const value of [input.gatewayOrigin, input.nativePublicOrigin]) {
          const url = new URL(value);
          expect(url.protocol).toBe("http:");
          expect(url.hostname).toBe("127.0.0.1");
          expect(url.pathname).toBe("/");
        }
        let origin = input.gatewayOrigin;
        if (mode === "public") {
          // Same split as deployed ingress: opaque data goes to Native's real
          // public handler; run-access goes to Gateway. No response is invented.
          ingress = createServer((incoming, outgoing) => {
            const data =
              incoming.method === "POST" &&
              /^\/v1\/executions\/[^/]+\/requests$/.test(incoming.url ?? "");
            if (data) publicRequests++;
            if (incoming.url === "/internal/v1/run-access") runAccessRequests++;
            const target = new URL(
              incoming.url!,
              data ? input.nativePublicOrigin : input.gatewayOrigin,
            );
            const upstream = httpRequest(
              target,
              {
                method: incoming.method,
                headers: incoming.headers,
              },
              (response) => {
                outgoing.writeHead(
                  response.statusCode ?? 502,
                  response.headers,
                );
                response.on("error", () => outgoing.destroy());
                response.pipe(outgoing);
              },
            );
            upstream.on("error", () => outgoing.destroy());
            outgoing.on("close", () => upstream.destroy());
            incoming.pipe(upstream);
          });
          await new Promise<void>((resolve) =>
            ingress!.listen(0, "127.0.0.1", resolve),
          );
          origin =
            "http://127.0.0.1:" + (ingress.address() as AddressInfo).port;
        }
        const limits = {
          requests: 3,
          concurrency: 1,
          requestBytes: 4096,
          outputBytes: 4096,
          tokens: 100,
        };
        fixture = await createReviewActionV2E2EHarness(databaseUrl!, {
          modelTransport: "account_gateway",
          repositoryProviderSelection: "none",
          agentProfiles: [
            { ...approved, binarySha256: sha256(await readFile(ocr)) },
          ],
          modelDispatchProfile: {
            extensionId: reviewModelDispatchContract.extensionId,
            descriptorDigest: reviewModelDispatchNativeRetryDescriptorDigest,
            policyVersion: reviewModelDispatchNativeRetryContract.policyVersion,
            transports: ["account_gateway"],
            wireProtocols: ["openai-responses"],
            defaultAgentProfileRefs: { account_gateway: approved.profileRef },
            limits: {
              maxRequests: 3,
              maxConcurrentRequests: 1,
              maxRequestBytes: 4096,
              maxResponseBytes: 4096,
              maxOutputTokens: 100,
            },
          },
          gatewayFixtureOrigin: input.gatewayOrigin,
          environmentOverrides: {
            [reviewActionV2ProviderVoteLanesEnv]: JSON.stringify([
              {
                providerKind: "ocr",
                providerVoteIdentityHash: sha256("paired-native-retry-ocr"),
              },
            ]),
            // Native's original logical cutoff bounds authority; the separate
            // observation deadline bounds every process and fixture handshake.
            // Prepare and prior are each bounded to 15s by the producer broker.
            // RR captures an earlier whole-second cutoff once and retains it.
            REVIEW_ROUTER_REVIEW_V2_MAX_AUTHORIZATION_LIFETIME_MS: String(
              Math.floor(Date.parse(originalDeadline) - Date.now() - 35_000),
            ),
            REVIEW_ROUTER_ACCOUNT_GATEWAY_POLICY: JSON.stringify({
              profiles: [{ profileRef: input.profileId, limits }],
            }),
            REVIEW_ROUTER_ACCOUNT_GATEWAY_RELAY_ENABLED: "1",
            REVIEW_ROUTER_ACCOUNT_GATEWAY_ORIGIN: origin,
            REVIEW_ROUTER_ACCOUNT_GATEWAY_CONTROL_ORIGIN: input.gatewayOrigin,
            REVIEW_ROUTER_ACCOUNT_GATEWAY_RUN_CONTROL_BEARER:
              input.runControlBearer,
            REVIEW_ROUTER_ACCOUNT_GATEWAY_RELAY_POLICY: JSON.stringify({
              profiles: [
                {
                  profile: {
                    profileId: input.profileId,
                    protocol: "openai-responses",
                    modelIds: [input.model],
                    authKinds: ["api_key"],
                  },
                  outputTokens: 100,
                },
              ],
              ingressBytes: 4096,
              requestTimeoutMs: 15_000,
              waitBudgetMs: 0,
              maxWaits: 0,
              maxSessions: 1,
              maxInFlight: 1,
            }),
          },
        });
        const fixtureFetch = globalThis.fetch;
        globalThis.fetch = (resource, init) => {
          const target = new URL(
            resource instanceof Request ? resource.url : String(resource),
          );
          return target.origin === origin
            ? originalFetch(resource, init)
            : fixtureFetch(resource, init);
        };
        fixture.fakeGitHub.revision = repository;
        const connection =
          await fixture.prisma.providerAccountConnection.create({
            data: {
              ownerWorkspaceId: fixture.workspaceId,
              gatewayAccountRef: input.accountRef,
              profileRef: input.profileId,
              displayName: "Disposable native retry",
              state: "active",
            },
          });
        const binding = await new PrismaProviderAccountRepository(
          fixture.prisma,
        ).compareAndSetBinding({
          workspaceId: fixture.workspaceId,
          connectionId: connection.id,
          expectedRevision: 0,
          state: "active",
        });
        const configuration = parseReviewConfigurationStrict({
          ...workspacePolicyFixture,
          providers: [
            {
              kind: "codex",
              authMode: "codex_account_gateway",
              model: input.model,
              agentProfileRef: approved.profileRef,
              reasoningEffort: "low",
              agenticContext: true,
              fastMode: false,
              requiredHealthy: true,
              gatewayBindingId: binding.id,
              gatewayProfileRef: input.profileId,
            },
          ],
          execution: {
            providerLimit: 1,
            providerMaxParallel: 1,
            inlineMinAgreement: 1,
          },
        });
        const target = {
          scope: "workspace" as const,
          workspaceId: fixture.workspaceId,
        };
        await new PrismaReviewConfigurationRepository(
          fixture.prisma,
          undefined,
          false,
          undefined,
        ).saveNextVersion({
          target,
          expectedVersion: 1,
          ...systemPolicyWriteFixture(configuration, target),
        });
        const fakeFetch = fixture.fakeGitHub.fetch;
        vi.spyOn(fixture.fakeGitHub, "fetch").mockImplementation(
          async (resource, init) => {
            const read =
              resource instanceof Request
                ? resource
                : new Request(String(resource), init);
            const url = new URL(read.url);
            const graphql =
              read.method === "POST" && url.pathname === "/graphql"
                ? ((await read.clone().json()) as { query?: string })
                : undefined;
            const mutation =
              ["POST", "PATCH", "PUT", "DELETE"].includes(read.method) &&
              !url.pathname.endsWith("/access_tokens") &&
              (url.pathname !== "/graphql" ||
                /\bmutation\b/u.test(graphql?.query ?? ""));
            if (mutation) {
              const token = read.headers
                .get("authorization")
                ?.match(/^(?:Bearer|token) (.+)$/iu)?.[1];
              if (!token || !issuedAppTokens.has(token))
                return Response.json(
                  { message: "fixture_app_installation_token_required" },
                  { status: 403 },
                );
              appMutations++;
            }
            if (
              read.method === "GET" &&
              url.pathname.endsWith("/pulls/42/files")
            )
              return Response.json([
                {
                  filename: "tax.js",
                  status: "modified",
                  additions: 1,
                  deletions: 1,
                  changes: 2,
                  patch: repository.patch,
                },
              ]);
            if (
              read.method === "POST" &&
              url.pathname === "/graphql" &&
              String(await read.clone().text()).includes(
                "ReviewRouterThreadInventory",
              )
            )
              return Response.json({
                data: {
                  repository: {
                    pullRequest: {
                      headRefOid: repository.headSha,
                      reviewThreads: {
                        pageInfo: { hasNextPage: false, endCursor: null },
                        nodes: [],
                      },
                    },
                  },
                },
              });
            if (
              read.method === "POST" &&
              url.pathname.endsWith("/access_tokens")
            ) {
              const payload = await read.clone().text();
              const body = (
                payload.trim().length === 0 ? {} : JSON.parse(payload)
              ) as {
                permissions?: Record<string, string>;
              };
              if (
                body.permissions?.contents === "read" &&
                !body.permissions.checks &&
                !body.permissions.issues
              )
                return Response.json(
                  {
                    token: "disposable-checkout-read",
                    expires_at: new Date(Date.now() + 120_000).toISOString(),
                    permissions: body.permissions,
                    repository_selection: "selected",
                  },
                  { status: 201 },
                );
              const response = await fakeFetch(resource, init);
              const issued = (await response.clone().json()) as {
                token?: string;
              };
              if (response.ok && issued.token)
                issuedAppTokens.add(issued.token);
              return response;
            }
            return fakeFetch(resource, init);
          },
        );
        registerReviewActionV2ProtocolInfoRoute(app);
        await registerReviewRunControlV2Routes(app, fixture.routes.runControl);
        await registerReviewRunSkillsRoute(app, fixture.routes.reviewSkills!);
        await registerReviewExecutionV2Routes(app, fixture.routes.execution);
        await registerReviewEvidenceV2Routes(app, fixture.routes.evidence);
        await registerReviewSnapshotReadV2Routes(app, fixture.routes.snapshot);
        await registerReviewPublicationRequestV2Routes(
          app,
          fixture.routes.publication,
        );
        await registerReviewRunGatewayCheckoutRoute(
          app,
          fixture.routes.accountGatewayCheckout!,
        );
        await registerReviewRunGatewayRelayRoutes(
          app,
          fixture.routes.accountGatewayRelay!,
        );
        // Use the production composition, including its retained-session gate.
        await registerReviewModelDispatchRoutes(
          app,
          fixture.routes.modelDispatch!,
        );
        app.get("/__oidc", async () => ({
          value: await fixture!.createOidcToken(),
        }));
        app.all("/__github/*", async (request, reply) => {
          const headers = new Headers();
          for (const [name, value] of Object.entries(request.headers))
            if (value !== undefined)
              headers.set(name, Array.isArray(value) ? value.join(",") : value);
          const response = await fixture!.fakeGitHub.fetch(
            "https://api.github.com/" + request.url.slice("/__github/".length),
            {
              method: request.method,
              headers,
              ...(request.body === undefined
                ? {}
                : { body: JSON.stringify(request.body) }),
            },
          );
          return reply
            .status(response.status)
            .type("application/json")
            .send(await response.text());
        });
        await app.listen({ host: "127.0.0.1", port: 0 });
        const apiOrigin =
          "http://127.0.0.1:" + (app.server.address() as AddressInfo).port;
        const preload = path.join(root, "preload.cjs");
        await writeFile(
          preload,
          preloadSource({
            artifact,
            artifactDigest,
            origin: apiOrigin,
            binaries: [
              { from: approved.binarySha256, to: sha256(await readFile(ocr)) },
            ],
          }),
        );
        const event = path.join(root, "event.json");
        await writeFile(
          event,
          JSON.stringify({
            action: "opened",
            number: 42,
            repository: {
              id: 987654321,
              name: "disposable-review-v2",
              full_name: "reviewrouter-e2e/disposable-review-v2",
              owner: { login: "reviewrouter-e2e" },
            },
            pull_request: {
              number: 42,
              head: {
                sha: repository.headSha,
                repo: { full_name: "reviewrouter-e2e/disposable-review-v2" },
              },
              base: {
                sha: repository.baseSha,
                repo: { full_name: "reviewrouter-e2e/disposable-review-v2" },
              },
            },
          }),
        );
        const home = path.join(root, "home"),
          runner = path.join(root, "runner");
        await mkdir(home);
        await mkdir(runner);
        workerTimer = setInterval(() => {
          if (workerRunning) return;
          workerRunning = true;
          workerPass = fixture!
            .runWorkerUntilSettled()
            .catch((error: unknown) => {
              workerError ??= error;
            })
            .finally(() => {
              workerRunning = false;
            });
        }, 200);
        startAction = () => {
          action = exec(process.execPath, [artifact], {
            cwd: repository.directory,
            timeout: Math.max(1, Date.parse(observationDeadline) - Date.now()),
            maxBuffer: 4 * 1024 * 1024,
            env: {
              PATH: bin + ":/usr/bin:/bin",
              HOME: home,
              NODE_OPTIONS: [process.env.NODE_OPTIONS, "--require=" + preload]
                .filter(Boolean)
                .join(" "),
              REVIEWROUTER_OCR_BINARY: ocr,
              CI: "true",
              GITHUB_ACTIONS: "true",
              GITHUB_EVENT_NAME: "pull_request",
              GITHUB_EVENT_PATH: event,
              GITHUB_REPOSITORY: "reviewrouter-e2e/disposable-review-v2",
              GITHUB_WORKSPACE: repository.directory,
              GITHUB_OUTPUT: path.join(root, "output"),
              RUNNER_TEMP: runner,
              TMPDIR: runner,
              REVIEWROUTER_EXECUTION_DEADLINE_EPOCH_MS: String(
                Date.parse(originalDeadline),
              ),
              REVIEWROUTER_ACTION_V2_MODE: "t0",
              REVIEWROUTER_ACTION_VERSION: "a".repeat(40),
              REVIEW_ROUTER_MODE: "account-gateway",
              INPUT_MODE: "account-gateway",
              INPUT_API_URL: "https://multi-paired.reviewrouter.invalid",
              INPUT_CONTROL_PLANE_URL:
                "https://multi-paired.reviewrouter.invalid",
              REVIEWROUTER_API_URL: "https://multi-paired.reviewrouter.invalid",
              REVIEWROUTER_CONTROL_PLANE_URL:
                "https://multi-paired.reviewrouter.invalid",
              REVIEWROUTER_OIDC_AUDIENCE:
                fixture!.env.REVIEW_ROUTER_ACTION_OIDC_AUDIENCE!,
              INPUT_OIDC_AUDIENCE:
                fixture!.env.REVIEW_ROUTER_ACTION_OIDC_AUDIENCE!,
              INPUT_PROVIDER_INSTANCE_ID: "codex-rotating:987654321",
              INPUT_WORKFLOW_SCHEMA_VERSION: "2",
              ACTIONS_ID_TOKEN_REQUEST_URL:
                "https://token.actions.githubusercontent.com/token",
              ACTIONS_ID_TOKEN_REQUEST_TOKEN: "disposable-request-token",
            },
          });
          actionOutcome = action.then(
            (result) => ({
              stdout: String(result.stdout),
              stderr: String(result.stderr),
            }),
            (error: unknown) => ({ error }),
          );
        };
        return { phase: "prepared" };
      });
      broker.post("/prior", async () => {
        if (!startAction || action)
          throw new Error("native_retry_original_action_required");
        startAction();
        await waitForPhase(priorPaid.promise);
        const authorizations =
          await fixture!.prisma.reviewRunAuthorization.findMany({
            where: { workspaceId: fixture!.workspaceId },
          });
        expect(authorizations).toHaveLength(1);
        originalAuthorization = authorizations[0]!.authorizationId;
        originalBinding = authorizations[0]!.gatewayExecutionCanonicalJson;
        originalCutoff = authorizations[0]!.maxExpiresAt;
        expect(originalCutoff.getTime()).toBeLessThanOrEqual(
          Date.parse(originalDeadline),
        );
        const snapshot = parseReviewRunRuntimeSnapshot(
          authorizations[0]!.runtimeSnapshotCanonicalJson,
        );
        expect(snapshot?.snapshotVersion).toBe(3);
        expect(snapshot?.modelDispatchCapability).toMatchObject({
          retryPolicy: "native-rejection-once.v1",
        });
        expect(snapshot?.deadline).toBe(originalCutoff.toISOString());
        await vi.waitFor(
          async () =>
            expect((await rows()).map((row) => row.state)).toEqual([
              "completed",
            ]),
          { timeout: 5000 },
        );
        const first = (await rows())[0]!;
        firstDispatch = first;
        originalExecution = first.executionId;
        originalExecutionFacts =
          await fixture!.prisma.reviewExecutionV2.findUniqueOrThrow({
            where: { executionId: originalExecution },
            select: executionSelection,
          });
        return { phase: "prior-paid-completed" };
      });
      broker.post("/current", async () => {
        currentAllowed.resolve();
        await waitForPhase(currentPaid.promise);
        await vi.waitFor(
          async () =>
            expect((await rows()).map((row) => row.state)).toEqual([
              "completed",
              "not_dispatched",
              "completed",
            ]),
          { timeout: 5000 },
        );
        return { phase: "current-paid-completed" };
      });
      broker.post("/held", async () => {
        const held = await rows();
        expect(held).toHaveLength(2);
        expect(held[0]).toEqual(firstDispatch);
        expect(held[1]).toMatchObject({
          requestOrdinal: 2,
          state: "dispatch_may_have_started",
          nativeEffectState: null,
          nativeRetryProofJson: null,
          retryOfDispatchId: null,
        });
        expect(held[1]!.forwardedAt).not.toBeNull();
        return { phase: "held-without-retry" };
      });
      broker.post("/verify", async () => {
        const final = await rows();
        expect(final).toHaveLength(3);
        expect(final[0]).toEqual(firstDispatch);
        const rejected = final[1]!,
          successor = final[2]!;
        expect(rejected).toMatchObject({
          requestOrdinal: 2,
          state: "not_dispatched",
          nativeEffectState: "not_dispatched",
          retryOfDispatchId: null,
          nativeRetryProofJson: {
            kind: "request-retry-proof/v1",
            nonEntryReason: "admission_storage_conflict",
            transportClosed: true,
            requestRef: rejected.nativeRequestRef,
          },
        });
        expect(successor).toMatchObject({
          requestOrdinal: 3,
          state: "completed",
          nativeEffectState: "completed",
          nativeRetryProofJson: null,
          retryOfDispatchId: rejected.dispatchId,
        });
        for (const key of [
          "executionId",
          "workSlotId",
          "attemptOrdinal",
          "leaseId",
          "fencingToken",
          "preparedManifestKey",
          "providerRequestEnvelopeHash",
          "routeIdentityHash",
          "requestBytes",
          "maxOutputTokens",
        ] as const)
          expect(successor[key]).toEqual(rejected[key]);
        expect(new Set(final.map((row) => row.nativeRequestRef)).size).toBe(3);
        expect(new Set(final.map((row) => row.dispatchId)).size).toBe(3);
        expect(rejected.providerRequestEnvelopeHash).not.toBe(
          final[0]!.providerRequestEnvelopeHash,
        );
        const authorization =
          await fixture!.prisma.reviewRunAuthorization.findUniqueOrThrow({
            where: { authorizationId: originalAuthorization! },
          });
        expect(authorization.gatewayExecutionCanonicalJson).toBe(
          originalBinding,
        );
        expect(authorization.maxExpiresAt).toEqual(originalCutoff);
        expect(
          await fixture!.prisma.reviewExecutionV2.findUniqueOrThrow({
            where: { executionId: originalExecution! },
            select: executionSelection,
          }),
        ).toEqual(originalExecutionFacts);
        expect(
          await fixture!.prisma.reviewRunAuthorization.count({
            where: { workspaceId: fixture!.workspaceId },
          }),
        ).toBe(1);
        expect(
          await fixture!.prisma.reviewExecutionV2.count({
            where: { authorizationId: originalAuthorization! },
          }),
        ).toBe(1);
        expect(
          await fixture!.prisma.reviewInvocationLeaseV2.count({
            where: {
              executionId: originalExecution!,
              purpose: "provider_execution",
            },
          }),
        ).toBe(1);
        if (mode === "public") {
          expect(publicRequests).toBe(3);
          expect(runAccessRequests).toBe(1);
        }
        finishAllowed.resolve();
        const output = await actionOutcome!;
        if ("error" in output) throw output.error;
        expect(workerError).toBeUndefined();
        expect(fixture!.fakeGitHub.comments).toHaveLength(1);
        expect(issuedAppTokens.size).toBeGreaterThan(0);
        expect(appMutations).toBeGreaterThan(0);
        expect(fixture!.fakeGitHub.comments[0]!.user.login).toBe(
          "reviewrouter-e2e[bot]",
        );
        expect(fixture!.fakeGitHub.comments[0]!.body).toContain(
          "<!-- reviewrouter:review-status:complete -->",
        );
        expect(await rows()).toEqual(final);
        await writeFile(
          path.resolve("tmp/native-retry-paired/" + mode + "-action.log"),
          redact(output.stdout + output.stderr),
        );
        verified = true;
        return { phase: "verified" };
      });
      await broker.listen({ host: "127.0.0.1", port: 0 });
      const brokerOrigin =
        "http://127.0.0.1:" + (broker.server.address() as AddressInfo).port;
      await writeFile(path.join(bin, "git"), localGit(repository.directory), {
        mode: 0o700,
      });
      await mkdir(path.resolve("tmp/native-retry-paired"), { recursive: true });
      const nativeDsn = new URL(databaseUrl!);
      const databasePassword = decodeURIComponent(nativeDsn.password);
      nativeDsn.password = "";
      nativeDsn.pathname = "/native_non_entry_rr_" + mode + "_ci";
      nativeDsn.search = "?sslmode=disable";
      const gatewayDsn = new URL(nativeDsn);
      gatewayDsn.pathname =
        "/ag_kernel_test_non_entry_rr_retry_" + mode + "_ci";
      gatewayDsn.search = "";
      const native = await exec(
        "go",
        [
          "test",
          "-mod=readonly",
          "-p",
          "2",
          "-tags",
          "gatewaycustody",
          "./internal/repository",
          "-run",
          "^TestGatewayNativeNonEntryJoinedConsumerRetry$",
          "-count=1",
          "-v",
          "-timeout",
          "180s",
        ],
        {
          cwd: path.join(nativeSource, "backend"),
          timeout: 240_000,
          maxBuffer: 4 * 1024 * 1024,
          env: {
            ...process.env,
            GOTOOLCHAIN: "local",
            PGPASSWORD: databasePassword || process.env.PGPASSWORD,
            GATEWAY_NATIVE_NON_ENTRY_JOINED_NODE: process.execPath,
            GATEWAY_NATIVE_NON_ENTRY_JOINED_RUNNER: joinedRunner,
            GATEWAY_NATIVE_NON_ENTRY_JOINED_RUNNER_SHA256: runnerDigest,
            GATEWAY_NATIVE_NON_ENTRY_JOINED_MODE: mode,
            GATEWAY_NATIVE_NON_ENTRY_JOINED_NATIVE_DSN: nativeDsn.href,
            AG_NATIVE_NON_ENTRY_JOINED_DSN: gatewayDsn.href,
            AG_NATIVE_NON_ENTRY_JOINED_ALLOW: "disposable_pg17_10",
            RR_NATIVE_NON_ENTRY_CONSUMER_ORIGIN: brokerOrigin,
            RR_NATIVE_NON_ENTRY_CONSUMER_TOKEN: brokerToken,
          },
        },
      ).catch((error: unknown) => {
        // Preserve the original RR/broker assertion instead of only the
        // producer's resulting HTTP-500 assertion.
        throw brokerFailure ?? error;
      });
      await writeFile(
        path.resolve("tmp/native-retry-paired/" + mode + "-native.log"),
        redact(native.stdout + native.stderr),
      );
      expect(
        native.stdout.match(
          /^--- PASS: TestGatewayNativeNonEntryJoinedConsumerRetry /gm,
        ),
      ).toHaveLength(1);
      expect(native.stdout).not.toContain("--- SKIP:");
      expect(verified).toBe(true);
      expect(Date.now()).toBeLessThanOrEqual(Date.parse(observationDeadline));
      await writeFile(
        path.resolve("tmp/native-retry-paired/" + mode + ".json"),
        JSON.stringify(
          {
            contract: "native-non-entry-consumer/v1",
            mode,
            nodeVersion: process.version,
            artifactDigest,
            runnerDigest,
            spentDispatches: 3,
            completedProviderTurns: 2,
            originalGatewayGrants: 1,
            originalPaidTurnPreserved: true,
            heldAckDeniedSuccessor: true,
            oneIdenticalSuccessor: true,
            publications: fixture!.fakeGitHub.comments.length,
            originalDeadline,
            observationDeadline,
            serverDeadline: originalCutoff!.toISOString(),
          },
          null,
          2,
        ),
      );
    } finally {
      currentAllowed.resolve();
      finishAllowed.resolve();
      if (action && action.child.exitCode === null)
        action.child.kill("SIGKILL");
      await actionOutcome;
      clearInterval(workerTimer);
      await workerPass;
      await broker.close();
      await app.close();
      await fixture?.close();
      ingress?.closeAllConnections();
      if (ingress)
        await new Promise<void>((resolve, reject) =>
          ingress!.close((error) => (error ? reject(error) : resolve())),
        );
      globalThis.fetch = originalFetch;
      vi.restoreAllMocks();
      await rm(root, { recursive: true, force: true });
    }
  },
  300_000,
);

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function makeRepository(root: string) {
  const directory = path.join(root, "repository");
  await mkdir(directory);
  const git = async (...args: string[]) =>
    (await exec("/usr/bin/git", ["-C", directory, ...args])).stdout.trim();
  await git("init", "-b", "main");
  await writeFile(
    path.join(directory, "tax.js"),
    "export const total = price;\n",
  );
  const commit = async () => {
    await git("add", ".");
    await git(
      "-c",
      "user.name=fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "commit",
      "-m",
      "disposable fixture",
    );
  };
  await commit();
  const baseSha = await git("rev-parse", "HEAD");
  await writeFile(
    path.join(directory, "tax.js"),
    "export const total = price + taxRatePercent;\n",
  );
  await commit();
  const headSha = await git("rev-parse", "HEAD");
  return {
    directory,
    baseSha,
    mergeBaseSha: baseSha,
    headSha,
    headTreeSha: await git("rev-parse", "HEAD^{tree}"),
    patch: await git("diff", baseSha, headSha, "--", "tax.js"),
  };
}

async function nativeGateway() {
  const accounts = new Map<string, gateway.Account>();
  const operations = new Map<string, gateway.Operation>();
  const executions = new Map<
    string,
    {
      intent: gateway.Prepare;
      admission: gateway.Admission;
      bearer: string;
      closed: boolean;
      active: number;
      dispatched: number;
    }
  >();
  const requests = new Map<
    string,
    {
      executionRef: string;
      requestRef: string;
      model: string;
      admission: gateway.Admission;
      completed: boolean;
    }
  >();
  const preparations: gateway.Prepare[] = [],
    requestModels: string[] = [],
    closes: string[] = [],
    calls: string[] = [];
  const requestSettings: { model: string; effort: string | undefined }[] = [];
  const modelReads: gateway.AccountModelsRequest[] = [];
  let active = 0,
    maxActive = 0;
  const server = createServer(async (request, response) => {
    try {
      calls.push(`${request.method} ${request.url}`);
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const raw = Buffer.concat(chunks).toString();
      const body = raw ? JSON.parse(raw) : undefined;
      const json = (status: number, value: unknown) =>
        response
          .writeHead(status, { "content-type": "application/json" })
          .end(JSON.stringify(value));
      const deny = (status: number, code: string) =>
        json(status, {
          code,
          traceRef: "synthetic-gateway-denial",
          effect: "not_dispatched",
          retry: { kind: "never" },
        });
      const control =
        request.headers.authorization === "Bearer disposable-multi-control";
      const account = /^\/v1\/accounts\/([^/]+)$/.exec(request.url ?? "");
      if (account) {
        if (!control) return deny(401, "unauthenticated");
        json(200, accounts.get(decodeURIComponent(account[1]!)));
        return;
      }
      if (
        request.method === "POST" &&
        request.url === "/v1/account-models/read"
      ) {
        if (!control) return deny(401, "unauthenticated");
        const parsed = gateway.accountModelsRequest.safeParse(body);
        if (!parsed.success) return deny(400, "invalid_request");
        const selection = parsed.data;
        const selected = accounts.get(selection.accountRef);
        if (
          !selected ||
          selected.state !== "active" ||
          selected.accountRef !== selection.accountRef ||
          selected.ownerRef !== selection.ownerRef ||
          selected.profileId !== profileId ||
          selection.profileId !== profileId ||
          selected.authorizationEpoch !== selection.expectedAuthorizationEpoch
        )
          return deny(403, "forbidden");
        modelReads.push(selection);
        const fetchedAt = Date.now();
        json(
          200,
          gateway.accountModels.parse({
            status: "snapshot",
            source: "openrouter",
            physicalGeneration: `multi-generation-${selected.accountRef}`,
            principalVersion: `multi-principal-${selected.accountRef}`,
            fetchedAt: new Date(fetchedAt).toISOString(),
            expiresAt: new Date(fetchedAt + 300000).toISOString(),
            models: models.map((modelId) => ({
              modelId,
              reasoning: { allowed: ["medium", "high"], default: "medium" },
              fast: null,
              tools: { allowed: ["function"], default: "function" },
            })),
          }),
        );
        return;
      }
      const operation = /^\/v1\/operations\/([^/]+)$/.exec(request.url ?? "");
      if (operation) {
        if (!control) return deny(401, "unauthenticated");
        const result = operations.get(decodeURIComponent(operation[1]!));
        json(
          result ? 200 : 404,
          result ?? {
            code: "not_found",
            traceRef: "synthetic-absent-operation",
            effect: "not_dispatched",
            retry: { kind: "never" },
          },
        );
        return;
      }
      if (request.url === "/internal/v1/run-access") {
        if (!control) return deny(401, "unauthenticated");
        const intent = gateway.prepare.parse(body);
        if (
          intent.accountRefs.length !== 1 ||
          accounts.get(intent.accountRefs[0]!)?.state !== "active"
        )
          return deny(403, "forbidden");
        let prepared = operations.get(intent.operationId);
        if (!prepared) {
          preparations.push(intent);
          prepared = {
            operationRef: intent.operationId,
            state: "applied",
            result: {
              kind: "execution",
              executionRef: `multi-execution-${preparations.length}`,
              accountRef: intent.accountRefs[0]!,
              authorizationEpoch: 7,
              deadline: intent.deadline,
              state: "active",
            },
          };
          operations.set(intent.operationId, prepared);
        }
        if (
          prepared.state !== "applied" ||
          prepared.result?.kind !== "execution"
        )
          throw new Error("synthetic_preparation_result_invalid");
        const executionRef = prepared.result.executionRef;
        const admission = gateway.admission.parse({
          invocationRef: intent.invocationRef,
          attemptRef: intent.attemptRef,
          accountRef: intent.accountRefs[0],
          authorizationEpoch: 7,
          subjectRef: intent.subjectRef,
          policyRevision: intent.policyRevision,
          bindingRevision: intent.bindingRevision,
          profileId: intent.profileId,
          limits: intent.limits,
          expiresAt: intent.deadline,
        });
        const existing = executions.get(executionRef);
        if (existing && !isDeepStrictEqual(existing.intent, intent))
          return deny(409, "conflict");
        const selected = existing ?? {
          intent,
          admission,
          bearer: `synthetic-execution-capability-${preparations.length}`,
          closed: false,
          active: 0,
          dispatched: 0,
        };
        executions.set(executionRef, selected);
        json(200, {
          operation: prepared,
          bearer: selected.bearer,
          admission: selected.admission,
        });
        return;
      }
      const execution = /^\/v1\/executions\/([^/]+)\/(requests|close)$/.exec(
        request.url ?? "",
      );
      const selected = execution ? executions.get(execution[1]!) : undefined;
      if (execution && !selected) return deny(404, "not_found");
      if (
        selected &&
        request.headers.authorization !== `Bearer ${selected.bearer}`
      )
        return deny(401, "unauthenticated");
      if (execution?.[2] === "close") {
        selected!.closed = true;
        closes.push(execution[1]!);
        json(200, { operationRef: body.operationId, state: "applied" });
        return;
      }
      if (execution?.[2] === "requests") {
        const admission = gateway.admission.parse(
          JSON.parse(String(request.headers["x-gateway-admission"])),
        );
        if (
          selected!.closed ||
          !isDeepStrictEqual(admission, selected!.admission)
        )
          return deny(403, "forbidden");
        if (
          selected!.active >= selected!.intent.limits.concurrency ||
          selected!.dispatched >= selected!.intent.limits.requests
        )
          return deny(429, "admission_limited");
        const requestRef = gateway.reference.parse(
          request.headers["x-gateway-request-id"],
        );
        if (requests.has(requestRef)) return deny(409, "conflict");
        const observed = {
          executionRef: execution[1]!,
          requestRef,
          model: String(body.model),
          admission,
          completed: false,
        };
        requests.set(requestRef, observed);
        selected!.active++;
        selected!.dispatched++;
        requestModels.push(body.model);
        requestSettings.push({
          model: body.model,
          effort: body.reasoning?.effort,
        });
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise<void>((resolve) => setTimeout(resolve, 250));
        active--;
        selected!.active--;
        observed.completed = true;
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "x-gateway-request-ref": String(
            request.headers["x-gateway-request-id"],
          ),
        });
        response.end(
          `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: { id: `response-${requestModels.length}`, status: "completed", model: body.model, output: [], usage: { input_tokens: 11, output_tokens: 7, total_tokens: 18 } } })}\n\n`,
        );
        return;
      }
      const status = /^\/v1\/executions\/([^/]+)\/requests\/([^/]+)$/.exec(
        request.url ?? "",
      );
      if (request.method === "GET" && status) {
        const execution = executions.get(status[1]!);
        if (!execution) return deny(404, "not_found");
        if (request.headers.authorization !== `Bearer ${execution.bearer}`)
          return deny(401, "unauthenticated");
        const observed = requests.get(status[2]!);
        if (!observed || observed.executionRef !== status[1])
          return deny(404, "not_found");
        json(200, {
          requestRef: observed.requestRef,
          status: observed.completed ? "completed" : "pending",
          effect: observed.completed ? "completed" : "dispatch_started",
        });
        return;
      }
      json(404, { error: "synthetic_route_missing" });
    } catch (error) {
      response.writeHead(500).end(String(error));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    accounts,
    executions,
    requests,
    preparations,
    requestModels,
    requestSettings,
    modelReads,
    closes,
    calls,
    get maxActive() {
      return maxActive;
    },
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

function syntheticCodex(log: string, version: string) {
  return `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('codex-cli ${version}'); process.exit(0); }
(async () => {
 const config = fs.readFileSync(require('node:path').join(process.env.CODEX_HOME, 'config.toml'), 'utf8') + '\\n' + args.join('\\n');
 const base = config.match(/base_url\\s*=\\s*"([^"]+)"/)[1];
 const modelIndex = args.includes('--model') ? args.indexOf('--model') : args.indexOf('-m');
 const model = modelIndex < 0 ? undefined : args[modelIndex + 1];
 if (!model) throw new Error('synthetic_model_missing');
 const effort=config.match(/model_reasoning_effort\\s*=\\s*"([^"]+)"/)?.[1];
 const capabilityHash=require('node:crypto').createHash('sha256').update(process.env.REVIEWROUTER_LOCAL_MODEL_TOKEN).digest('hex');
 fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({event:'started',model,home:process.env.HOME,codexHome:process.env.CODEX_HOME})+'\\n');
 const response = await fetch(base.replace(/\\/$/, '') + '/responses', {method:'POST', headers:{'content-type':'application/json', authorization:process.env.REVIEWROUTER_LOCAL_MODEL_TOKEN}, body:JSON.stringify({model,input:'Review the supplied change',stream:true,...(effort?{reasoning:{effort}}:{})})});
 const text = await response.text();
 if (!response.ok || !text.includes('response.completed')) throw new Error('synthetic_native_response_failed:'+response.status+':'+text);
 fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({event:'completed',model,effort,capabilityHash,home:process.env.HOME,codexHome:process.env.CODEX_HOME})+'\\n');
 const output = args[args.indexOf('--output-last-message')+1];
 if (!output) throw new Error('synthetic_output_path_missing');
 fs.writeFileSync(output, JSON.stringify({findings:[],revalidations:[]}));
 console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:11,output_tokens:7}}));
})().catch(error=>{fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({event:'failed',message:error.message})+'\\n');console.error(error.message);process.exitCode=1;});
`;
}
function syntheticNpm(codex: string, version: string) {
  return `#!${process.execPath}
const fs=require('node:fs'),path=require('node:path'),args=process.argv.slice(2);
const prefix=args[args.indexOf('--prefix')+1];
if(!prefix || args.at(-1)!==${JSON.stringify(`@openai/codex@${version}`)}) process.exit(96);
const target=path.join(prefix,'node_modules/@openai/codex/vendor/x86_64-unknown-linux-musl/bin/codex');
fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(${JSON.stringify(codex)},target);fs.chmodSync(target,0o700);
`;
}
function syntheticOcr(
  log: string,
  version: string,
  outcome: "complete" | "phase_incomplete" | "filter_preserved",
  retryBroker?: Readonly<{ origin: string; token: string; deadline: string }>,
) {
  const comments =
    outcome === "phase_incomplete"
      ? [
          {
            path: "tax.js",
            content: "Tax percentage is added as currency.",
            severity: "high",
            category: "correctness",
            existing_code: null,
            suggestion_code: null,
            start_line: null,
            end_line: null,
          },
        ]
      : [];
  const phases = {
    plan:
      outcome === "phase_incomplete"
        ? { state: "failed", reason: "private_phase_reason_923" }
        : { state: "not_applicable", reason: "threshold" },
    compression: { state: "not_applicable", reason: "no_zone" },
    relocation: { state: "not_applicable", reason: "no_candidates" },
    filter:
      outcome === "filter_preserved"
        ? { state: "failed", reason: "invalid_arguments" }
        : { state: "not_applicable", reason: "no_candidates" },
  };
  return `#!${process.execPath}
const fs=require('node:fs'),path=require('node:path'),args=process.argv.slice(2);
if(args.includes('--version')) { console.log('opencodereview ${version} linux/amd64'); process.exit(0); }
const arg=(name)=>args[args.indexOf(name)+1];
(async()=>{
 const output=arg('--output');
 if(args.includes('--preview')) {
  fs.writeFileSync(output,JSON.stringify({files:[{path:'tax.js',status:'modified',will_review:true}]})); return;
 }
 const provider=JSON.parse(fs.readFileSync(path.join(process.env.HOME,'.opencodereview/config.json'),'utf8')).custom_providers.reviewrouter;
 const model=arg('--model');
 const capabilityHash=require('node:crypto').createHash('sha256').update('Bearer '+provider.api_key).digest('hex');
 fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({event:'started',model,home:process.env.HOME,engine:'ocr'})+'\\n');
 const call=async(input)=>{
  const response=await fetch(provider.url+'/responses',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+provider.api_key},body:JSON.stringify({...provider.extra_body,model,input,stream:true})});
  const text=await response.text();
  if(!response.ok || !text.includes('response.completed'))throw Error('synthetic_native_response_failed:'+response.status+':'+text);
  return text;
 };
 const broker=${JSON.stringify(retryBroker ?? null)};
 if(broker){
  const phase=async(name)=>{
   const response=await fetch(broker.origin+'/child/'+name,{method:'POST',headers:{authorization:'Bearer '+broker.token,'content-type':'application/json'},body:'{}',signal:AbortSignal.timeout(Math.max(1,Date.parse(broker.deadline)-Date.now()))});
   if(!response.ok)throw Error('synthetic_retry_phase_failed');await response.text();
  };
  if(!(await call('prior-turn')).includes('prior-paid-result'))throw Error('synthetic_prior_result_missing');
  await phase('prior');
  if(!(await call('current-turn')).includes('current-paid-result'))throw Error('synthetic_current_result_missing');
  await phase('current');
 }else await call('Review the supplied change');
 fs.writeFileSync(output,JSON.stringify({
  status:'complete',llm:{provider:'reviewrouter',model},summary:{input_tokens:11,output_tokens:7,total_tokens:18},comments:${JSON.stringify(comments)},
  manifest:{schema_version:'ocr.run-manifest/v1',operation:'review',terminal_state:'complete',input:{mode:'range',resolved_base:arg('--from'),resolved_head:arg('--to')}},
  reviewrouter_outcome:{schema_version:'reviewrouter.ocr-outcome/v1',run_stop_cause:null,grouping:{state:'completed',reason:null},groups:[{
   paths:['tax.js'],main_completed:true,stop_cause:null,rounds:{configured:2,started:1,completed:1},
   phases:${JSON.stringify(phases)},filter_decision_valid:${outcome === "filter_preserved" ? "false" : "null"},
  }]},
 }));
 fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({event:'completed',model,capabilityHash,home:process.env.HOME,engine:'ocr'})+'\\n');
})().catch(error=>{fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({event:'failed',message:error.message})+'\\n');console.error(error.message);process.exitCode=1;});
`;
}
function localGit(repository: string) {
  return `#!${process.execPath}
const cp=require('node:child_process'),args=process.argv.slice(2);
// Substitute only the external SCM transport; all Git object/checkout validation stays real.
let actual=args;
if(args.includes('fetch')) { const i=args.indexOf('fetch'); actual=['-c','protocol.file.allow=always',...args.slice(i).map(value=>value==='origin'?${JSON.stringify(repository)}:value)]; }
const result=cp.spawnSync('/usr/bin/git',actual,{stdio:'inherit',env:process.env});process.exit(result.status??1);
`;
}
function preloadSource(input: {
  artifact: string;
  artifactDigest: string;
  origin: string;
  binaries: readonly { from: string; to: string }[];
}) {
  return `
const fs=require('node:fs'),crypto=require('node:crypto'),Module=require('node:module');
const artifact=${JSON.stringify(input.artifact)},original=Module.prototype._compile;
if(crypto.createHash('sha256').update(fs.readFileSync(artifact)).digest('hex')!==${JSON.stringify(input.artifactDigest)})throw Error('artifact_changed');
Module.prototype._compile=function(source,filename){if(fs.realpathSync(filename)===fs.realpathSync(artifact)){for(const binary of ${JSON.stringify(input.binaries)}){if(!source.includes(binary.from))throw Error('approved_profile_missing');source=source.replaceAll(binary.from,binary.to);}}return original.call(this,source,filename);};
const networkFetch=globalThis.fetch;
function pairedTarget(url){
 if(url.origin==='https://multi-paired.reviewrouter.invalid')return ${JSON.stringify(input.origin)}+url.pathname+url.search;
 if(url.hostname==='token.actions.githubusercontent.com'&&url.pathname==='/token')return ${JSON.stringify(input.origin + "/__oidc")};
 if(url.hostname==='api.github.com')return ${JSON.stringify(input.origin + "/__github")}+url.pathname+url.search;
 if(url.hostname==='127.0.0.1')return url.href;
 throw Error('paired_external_network_forbidden:'+url.origin);
}
// The Gateway adapter deliberately uses bounded Node HTTP streams instead of
// fetch. Replace only this fixture's external hostname at the socket boundary.
require('node:https').request=(resource,options,callback)=>require('node:http').request(pairedTarget(new URL(resource)),options,callback);
globalThis.fetch=async(resource,init)=>{
 const request=resource instanceof Request?resource:new Request(String(resource),init),url=new URL(request.url);
 const target=pairedTarget(url);
 return networkFetch(target,{method:request.method,headers:request.headers,...(['GET','HEAD'].includes(request.method)?{}:{body:await request.text()}),signal:request.signal});
};
`;
}
