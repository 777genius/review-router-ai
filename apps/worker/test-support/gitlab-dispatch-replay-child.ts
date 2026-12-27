// A separate process is essential here: no catch/finally or late promise may
// record the result after the simulated provider accepted the submission.
import { createHash, randomUUID } from "node:crypto";
import { createPrismaClient } from "@reviewrouter/platform-db";
import {
  DispatchDueReviewRequestedIntents,
  RecoverReviewRequestedDispatches,
} from "@reviewrouter/features-review-executions";
import { PrismaReviewRequestedIntentStore } from "@reviewrouter/features-review-executions/composition";
import { GitLabProtectedReviewConfigStore } from "../src/gitlab-protected-review-config-store";
import { GitLabReviewRequestedDispatchGateway } from "../src/gitlab-review-requested-dispatch-gateway";
import { ReviewRequestedProviderGateway } from "../src/review-requested-provider-gateway";

const databaseUrl = process.env.DISPATCH_REPLAY_TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("dispatch_replay_fixture_required");
const url = new URL(databaseUrl);
const phase = process.argv[2] ?? "";
if (
  !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
  !/^\/TEST_reliability_[a-f0-9]{32}$/.test(url.pathname) ||
  !["before-receipt", "after-receipt", "restart"].includes(phase)
)
  throw new Error("dispatch_replay_fixture_required");
const db = createPrismaClient({ databaseUrl, poolMax: 4 });
const store = new PrismaReviewRequestedIntentStore(db);
const revision = {
  headSha: "a".repeat(40),
  targetSha: "b".repeat(40),
  mergeBaseSha: "c".repeat(40),
  targetBranch: "main",
};
const image = `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"e".repeat(64)}`;
const reject = async (): Promise<never> => {
  throw new Error("unexpected_provider_operation");
};
const gitlab = new GitLabReviewRequestedDispatchGateway(
  {
    async open(intent) {
      return {
        projectId: "42",
        fullName: "group/project",
        assertCurrent: async () => {},
        installation: {
          prepareProtectedReviewSetup: async () => ({
            changed: false,
            protectedBranch: "main",
            configSha: revision.targetSha,
            configRefUri:
              "gitlab.com/group/project//.gitlab-ci.yml@refs/heads/main",
            prepared: { baseSha: revision.targetSha, files: [] },
          }),
        },
        revisions: { read: async () => revision, readDraft: reject },
        jobs: { inspect: reject, cancel: reject },
        pipelines: {
          async start(input) {
            // No uniqueness constraint: a second POST must be observable, even
            // if our local worker were to lose the second response as well.
            const [receipt] = await db.$queryRaw<
              { pipeline: string }[]
            >`INSERT INTO synthetic_pipeline(request_id) VALUES (${input.requestId}) RETURNING id::text AS pipeline`;
            if (phase === "before-receipt")
              process.kill(process.pid, "SIGKILL");
            return {
              projectId: input.projectId,
              pipelineId: receipt!.pipeline,
              ref: input.protectedBranch,
              sha: revision.targetSha,
              status: "pending",
            };
          },
          async findReviewJob(input) {
            if (phase === "after-receipt") process.kill(process.pid, "SIGKILL");
            const [job] = await db.$queryRaw<
              { job: string }[]
            >`SELECT (id+1000)::text AS job FROM synthetic_pipeline WHERE request_id=${intent.requestId} AND id::text=${input.pipelineId}`;
            return job?.job ?? null;
          },
        },
      };
    },
  },
  new GitLabProtectedReviewConfigStore(db),
  { current: image, supported: new Set([image]), selfManaged: new Set() },
);
const gateway = new ReviewRequestedProviderGateway(
  db,
  {
    prepare: reject,
    findByRequestIdentity: reject,
    inspectKnownRun: reject,
    inspectRunnerWait: reject,
    cancelKnownRun: reject,
    isFailedTerminalAttempt: reject,
  },
  gitlab,
);
const policy = {
  claimDurationMs: 30_000,
  dispatchResolutionDelayMs: 1,
  dispatchResolutionTimeoutMs: phase === "before-receipt" ? 10 : 60_000,
  authorizationResolutionDelayMs: 60_000,
  authorizationResolutionTimeoutMs: 300_000,
  retryDelayMs: 1,
  retentionMs: 86_400_000,
  maxDispatchAttempts: 3,
};
const clock = { now: () => new Date() };
const ids = { nextClaimId: randomUUID, nextRequestId: randomUUID };
const digest = {
  digestUtf8: async (text: string) =>
    createHash("sha256").update(text).digest("hex"),
};
const dispatcher = new DispatchDueReviewRequestedIntents(
  store,
  store,
  gateway,
  clock,
  ids,
  digest,
  policy,
);
const dispatch = () =>
  dispatcher.execute({
    ownerIdHash: createHash("sha256").update(randomUUID()).digest("hex"),
    limit: 10,
  });
try {
  const first = await dispatch();
  if (phase !== "restart" || first.scanned !== 0)
    throw new Error("unexpected_dispatch_pass:" + JSON.stringify(first));
  const recovery = new RecoverReviewRequestedDispatches(
    store,
    store,
    gateway,
    clock,
    { ids, digest },
    policy,
  );
  const result = await recovery.execute({ limit: 10 });
  if (
    result.recovered !== 1 ||
    result.failed ||
    (await dispatch()).scanned !== 0
  )
    throw new Error("recovery_failed:" + JSON.stringify(result));
} finally {
  await db.$disconnect();
}
