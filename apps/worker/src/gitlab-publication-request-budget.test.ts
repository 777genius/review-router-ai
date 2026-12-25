import { dotComInstances } from "./test-support/gitlab-instances";
import { createHash } from "node:crypto";
import { encryptGitLabPublisherCredential } from "@reviewrouter/features-auth";
import {
  canonicalReviewPublicationJson,
  CurrentPublicationLifecycleStatus,
  ExecuteReviewV2PublicationOperation,
  LiveReviewPublicationLifecycleStatus,
  ReviewPublicationCapability,
  ReviewPublicationEffectStrategy,
  ReviewPublicationKind,
  ReviewPublicationOperationRole,
  ReviewPublicationRunControlStatus,
  ReviewV2PublicationCompensationDecision,
  ReviewV2PublicationEffectGateDecision,
  ReviewV2PublicationPayloadKind,
  ReviewV2ScmCredentialPurpose,
  ReviewV2ScmProvider,
  type ReviewPublicationOperationPlan,
  type ReviewPublicationPermitIdentity,
  type ReviewV2PublicationPayload,
} from "@reviewrouter/features-review-publishing/v2";
import {
  createReviewPublicationV2Application,
  GitLabReviewPublicationLifecycleAdapter,
} from "@reviewrouter/features-review-publishing/v2/composition";
import {
  allowingReviewPublicationDecisionPorts,
  InMemoryReviewPublicationRepository,
  MutableReviewPublicationClock,
} from "@reviewrouter/features-review-publishing/v2/testing";
import { describe, expect, it } from "vitest";
import { GitLabPublicationCredentialProvider } from "./gitlab-publication-credential-provider";
import { GitLabPublicationLifecycleAuthority } from "./gitlab-publication-lifecycle-authority";
import { GitLabPublicationLiveRevision } from "./gitlab-publication-live-revision";
import { ReviewV2ContextReusePublicationStatus } from "./review-v2-context-reuse-publication-guard";
import { ProductionReviewV2Freshness } from "./review-v2-production-runtime";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

/** GitLab.com free plan: burst_traffic_per_user_free_plan, per user and minute. */
const FREE_PLAN_BURST_LIMIT = 100;
const FULL_LIVE_CHECK = ["branch", "discussions", "mr", "versions"];

const headSha = "a".repeat(40);
const mergeBaseSha = "b".repeat(40);
const targetSha = "c".repeat(40);
const now = new Date("2030-01-01T00:00:00.000Z");
const later = new Date("2030-01-01T01:00:00.000Z");
const digest = (value: string) =>
  createHash("sha256").update(value, "utf8").digest("hex");

const scope = {
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
  pullRequestNumber: 5,
};

describe("GitLab publication request budget", () => {
  it("publishes a summary and four inline comments well under the free plan limit", async () => {
    const f = await createFixture(4);
    for (const operation of f.operations)
      await expect(f.execute(operation)).resolves.toMatchObject({
        status: expect.stringMatching(/^(completed|terminalized)$/u),
      });

    expect(f.gitlab.writes).toHaveLength(5);
    const perOperation = 14;
    const claim = 2;
    expect(f.gitlab.count("owner")).toBe(
      claim + perOperation * f.operations.length,
    );
    expect(f.gitlab.count("owner")).toBeLessThan(FREE_PLAN_BURST_LIMIT * 0.75);
    expect(f.gitlab.count("bot")).toBeLessThan(FREE_PLAN_BURST_LIMIT * 0.5);
    // Every write directly follows a complete live check, with no other
    // GitLab request in between.
    for (const check of f.gitlab.writes)
      expect([...new Set(check)].sort()).toEqual(FULL_LIVE_CHECK);
  });

  it.each([
    ReviewPublicationKind.Summary,
    ReviewPublicationKind.SubmittedReview,
  ])(
    "supersedes a %s without writing when the target moves after the operation began",
    async (kind) => {
      const f = await createFixture(1);
      f.onBegun = () => {
        f.gitlab.targetSha = "d".repeat(40);
      };
      await expect(
        f.execute(
          f.operations.find((entry) => entry.publicationKind === kind)!,
        ),
      ).resolves.toMatchObject({
        terminalOutcome: "superseded_no_effect",
      });
      expect(f.gitlab.writes).toHaveLength(0);
    },
  );
});

describe("GitLab publication after the review run was revoked", () => {
  /** GitLab stored both comments, but the worker never saw the answers. */
  async function withUnconfirmedComments() {
    const f = await createFixture(2);
    const [summary, ...comments] = f.operations;
    f.gitlab.loseWriteResponses = true;
    f.gitlab.hideDiscussions = true;
    for (const operation of comments)
      await expect(f.execute(operation)).resolves.toMatchObject({
        status: "retryable",
      });
    f.gitlab.loseWriteResponses = false;
    f.gitlab.hideDiscussions = false;
    f.run.revoked = true;
    expect(f.gitlab.writes).toHaveLength(2);
    return { f, summary: summary!, comments };
  }

  it("confirms the comments already in GitLab and writes nothing more", async () => {
    const { f, summary, comments } = await withUnconfirmedComments();
    for (const operation of comments)
      await expect(f.execute(operation)).resolves.toMatchObject({
        status: "completed",
        receiptStatus: "succeeded",
      });
    // The summary was never sent and stays unsent.
    await expect(f.execute(summary)).resolves.not.toMatchObject({
      status: "completed",
    });
    expect(f.gitlab.writes).toHaveLength(2);
  });

  it("keeps a comment unconfirmed while GitLab does not show it", async () => {
    const { f, comments } = await withUnconfirmedComments();
    f.gitlab.hideDiscussions = true;
    await expect(f.execute(comments[0]!)).resolves.toMatchObject({
      status: "retryable",
      safeReason: "gitlab_discussion_write_outcome_unknown",
    });
    expect(f.gitlab.writes).toHaveLength(2);
  });

  it("does not report success when the merge request also moved on", async () => {
    const { f, comments } = await withUnconfirmedComments();
    f.gitlab.targetSha = "d".repeat(40);
    await expect(f.execute(comments[0]!)).resolves.toMatchObject({
      status: "retryable",
      safeReason: "publication_live_facts_changed",
    });
    expect(f.gitlab.writes).toHaveLength(2);
  });
});

async function createFixture(inlineComments: number) {
  const run = { revoked: false };
  const gitlab = createGitLab();
  const authority = new GitLabPublicationLifecycleAuthority(
    {
      repositoryConnection: {
        findFirst: async () => ({ externalRepositoryId: "123" }),
      },
      $queryRaw: async () => [{ accountId: "57" }],
    } as never,
    {
      read: async () =>
        ({
          ...scope,
          projectId: "123",
          fullName: "group/project",
          archived: false,
          userId: "user",
          authorizationId: "auth",
          authorizationRevision: 4,
          externalUserId: "88",
          bindingVersion: 1,
        }) as never,
    },
    {
      acquireProject: async () =>
        ({
          userId: "user",
          authorizationId: "auth",
          revision: 4,
          externalUserId: "88",
          instance: gitLabDotCom(gitlab.fetch),
          accessToken: "owner-token",
          assertCurrent: async () => {},
        }) as never,
    },
  );
  const lifecycle = new GitLabReviewPublicationLifecycleAdapter({
    resolveTarget: (input) => authority.open(input),
    resolveCurrentHead: async (input) =>
      (await authority.open(input)).readCurrentHead(),
    instance: gitLabDotCom(gitlab.fetch),
  });
  const revision = new GitLabPublicationLiveRevision(authority);
  const live = await revision.readLiveRevision({
    ...scope,
  } as ReviewPublicationPermitIdentity);
  const permit: ReviewPublicationPermitIdentity = {
    ...scope,
    executionId: "execution",
    generation: 1n,
    authorizationId: "authorization",
    producerReleaseId: "release",
    reviewedHeadSha: headSha,
    reviewRevisionHash: live.reviewRevisionHash,
    projectionHash: digest("projection"),
    lifecycleStateHash: digest("lifecycle"),
    commandLedgerWatermark: 0n,
    permitEpoch: 1n,
    publicationSafetyDecisionHash: digest("safety"),
    publicationNotAfter: new Date("2030-01-01T00:30:00.000Z"),
  };
  const decisions = allowingReviewPublicationDecisionPorts(permit, {
    runControl: {
      async resolve(identity) {
        return {
          status: run.revoked
            ? ReviewPublicationRunControlStatus.AuthorizationRevoked
            : ReviewPublicationRunControlStatus.Allowed,
          ...identity,
        };
      },
    },
    lifecycle: {
      async resolve() {
        const current = await lifecycle.resolve(scope);
        return current.status ===
          LiveReviewPublicationLifecycleStatus.Available &&
          current.reviewedHeadSha === headSha
          ? {
              status: CurrentPublicationLifecycleStatus.Current,
              lifecycleStateHash: permit.lifecycleStateHash,
              commandLedgerWatermark: permit.commandLedgerWatermark,
            }
          : ({
              status: CurrentPublicationLifecycleStatus.Unavailable,
              lifecycleStateHash: null,
              commandLedgerWatermark: null,
            } as never);
      },
    },
  });
  const freshness = new ProductionReviewV2Freshness(decisions, [revision], {
    async resolve() {
      return { status: ReviewV2ContextReusePublicationStatus.Current };
    },
  });

  const payloads = new Map<string, ReviewV2PublicationPayload>();
  const operations = Array.from(
    { length: inlineComments + 1 },
    (_, index): ReviewPublicationOperationPlan => {
      const id = `operation-${index}`;
      const marker = `<!-- marker-${index} -->`;
      const body = `Finding ${index}\n${marker}`;
      const summary = index === 0;
      const bodyHash = summary
        ? digest(body)
        : digest(
            canonicalReviewPublicationJson({
              body,
              commitId: headSha,
              line: index,
              path: "app.py",
              startLine: null,
            }),
          );
      payloads.set(id, {
        kind: summary
          ? ReviewV2PublicationPayloadKind.Summary
          : ReviewV2PublicationPayloadKind.SubmittedReview,
        marker,
        markerHash: digest(marker),
        body,
        bodyHash,
        bodyByteCount: Buffer.byteLength(body),
        ...(summary
          ? {}
          : {
              commitId: headSha,
              comments: [
                { path: "app.py", line: index, startLine: null, body },
              ],
            }),
      } as never);
      return {
        publicationOperationId: id,
        publicationKind: summary
          ? ReviewPublicationKind.Summary
          : ReviewPublicationKind.SubmittedReview,
        chunkIndex: index,
        effectStrategy: summary
          ? ReviewPublicationEffectStrategy.MutableSingleton
          : ReviewPublicationEffectStrategy.AppendOnlyCanonicalReceipt,
        role: ReviewPublicationOperationRole.Standalone,
        markerHash: digest(marker),
        bodyHash,
        renderPolicyVersion: 1,
        targetCommitId: headSha,
        reviewRevisionHash: permit.reviewRevisionHash,
        required: true,
        dependsOnOperationId: null,
        reconcileUntil: later,
      };
    },
  );

  const clock = new MutableReviewPublicationClock(now);
  const repository = new InMemoryReviewPublicationRepository();
  const application = createReviewPublicationV2Application({
    clock,
    decisions,
    attempts: repository,
    idempotency: repository,
    adjudicationEvidence: {} as never,
    commands: {
      requests: repository,
      claims: repository,
      claimRenewals: repository,
      operationBegins: repository,
      effects: repository,
      completions: repository,
      terminalizations: repository,
      adjudications: repository,
    },
    enabledCapabilities: new Set([
      ReviewPublicationCapability.Request,
      ReviewPublicationCapability.Claim,
      ReviewPublicationCapability.ClaimReconciliation,
      ReviewPublicationCapability.BeginOperation,
    ]),
  });
  await application.request({
    publicationAttemptId: "publication",
    requestIdHash: digest("request-id"),
    requestHash: digest("request"),
    permit,
    operations,
    createdAt: now,
    retainUntil: new Date("2030-02-01T00:00:00.000Z"),
  });

  const env = {
    REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY: "synthetic-test-key-".repeat(3),
  };
  const credential = {
    provisioningId: "147f7ae7-4166-4244-9dcc-3306d1e77f76",
    projectId: "123",
    accountId: "57",
    tokenId: "88",
    expiresAt: new Date("2031-01-01T00:00:00.000Z"),
  };
  const row = {
    ...credential,
    ciphertext: encryptGitLabPublisherCredential(credential, "bot-token", env),
  };
  const provider = new GitLabPublicationCredentialProvider(
    {
      // Same rule as the database routine: a revoked run is read-only.
      $queryRaw: async (_sql: unknown, ...values: unknown[]) =>
        run.revoked &&
        values.at(-1) !== ReviewV2ScmCredentialPurpose.ReconcileOnly
          ? []
          : [row],
    } as never,
    {
      resolve: async ({ operation }) =>
        payloads.get(operation.publicationOperationId) ?? null,
    },
    freshness,
    env,
    dotComInstances({ fetch: gitlab.fetch }),
  );
  const fixture = {
    gitlab,
    run,
    operations,
    onBegun: () => {},
    execute: (operation: ReviewPublicationOperationPlan) =>
      executor.execute({
        publicationAttemptId: "publication",
        publicationOperationId: operation.publicationOperationId,
        provider: ReviewV2ScmProvider.GitLab,
        ownerIdHash: digest("owner"),
      }),
  };
  const executor = new ExecuteReviewV2PublicationOperation(
    {
      digestUtf8: digest,
      attempts: repository,
      application,
      freshness,
      compensation: {
        decide: async () => ReviewV2PublicationCompensationDecision.ManualOnly,
      },
      operationCapabilities: {
        async issue({ capability }) {
          fixture.onBegun();
          return {
            token: "signed",
            capabilityId: capability.capabilityId,
            signingKeyId: capability.capabilitySigningKeyId,
            expiresAt: capability.effectReportUntil,
          };
        },
      },
      credentials: {
        async acquire(input) {
          const { client, close } = await provider.acquireClient(
            input as never,
          );
          return { purpose: input.purpose, gateway: client, close } as never;
        },
      },
      capabilityIdentity: { activeSigningKeyId: async () => "signing-key" },
      effectGate: {
        authorize: async () => ReviewV2PublicationEffectGateDecision.Allowed,
      },
      clock,
    },
    {
      claimDurationMs: 60_000,
      minimumMutationLeaseMs: 500,
      maxMarkerPages: 10,
    },
  );
  gitlab.reset();
  return fixture;
}

/** Minimal GitLab that stores discussions and records who asked for what. */
function createGitLab() {
  const requests: Array<{ user: "owner" | "bot"; name: string }> = [];
  const discussions: Array<{ id: string; notes: unknown[] }> = [];
  const writes: string[][] = [];
  const state = {
    targetSha,
    writes,
    loseWriteResponses: false,
    hideDiscussions: false,
    count: (user: "owner" | "bot") =>
      requests.filter((entry) => entry.user === user).length,
    reset: () => {
      requests.length = 0;
    },
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      const owner = Object.values(headers).includes("Bearer owner-token");
      if (!owner) expect(headers["PRIVATE-TOKEN"]).toBe("bot-token");
      const path = String(url);
      const name = path.endsWith("/user")
        ? "user"
        : path.includes("/versions?")
          ? "versions"
          : path.includes("/repository/branches/")
            ? "branch"
            : path.includes("/discussions")
              ? "discussions"
              : path.includes("/diffs?")
                ? "diffs"
                : "mr";
      if (init?.method === "POST") {
        const lastBot = requests.map(({ user }) => user).lastIndexOf("bot");
        writes.push(requests.slice(lastBot + 1).map((entry) => entry.name));
        requests.push({ user: "bot", name: "write" });
        const input = JSON.parse(String(init.body));
        const created = {
          id: digest(`discussion-${discussions.length}`).slice(0, 40),
          notes: [
            {
              id: 100 + discussions.length,
              author: { id: 57, username: "reviewbot" },
              body: input.body,
              created_at: now.toISOString(),
              updated_at: now.toISOString(),
              system: false,
              resolvable: true,
              resolved: false,
              ...(input.position ? { position: input.position } : {}),
            },
          ],
        };
        discussions.push(created);
        if (state.loseWriteResponses) throw new Error("connection_lost");
        return Response.json(created);
      }
      requests.push({ user: owner ? "owner" : "bot", name });
      switch (name) {
        case "user":
          return Response.json({ id: owner ? 88 : 57 });
        case "versions":
          return Response.json([
            {
              state: "collected",
              head_commit_sha: headSha,
              base_commit_sha: mergeBaseSha,
              start_commit_sha: mergeBaseSha,
            },
          ]);
        case "branch":
          return Response.json({
            name: "main",
            commit: { id: state.targetSha },
          });
        case "discussions":
          return Response.json(state.hideDiscussions ? [] : discussions);
        case "diffs":
          return Response.json([
            {
              old_path: "app.py",
              new_path: "app.py",
              new_file: true,
              diff: "@@ -0,0 +1,9 @@\n" + "+line\n".repeat(9),
            },
          ]);
        default:
          return Response.json({
            project_id: 123,
            iid: 5,
            source_project_id: 123,
            target_project_id: 123,
            state: "opened",
            sha: headSha,
            target_branch: "main",
          });
      }
    }) as typeof fetch,
  };
  return state;
}
