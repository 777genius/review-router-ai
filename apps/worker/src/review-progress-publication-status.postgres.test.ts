import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formatGithubProgressComment } from "../../../packages/features/review-progress/src/formatters/github-progress-comment";
import { createMigratedTestDatabase } from "../../../packages/platform/db/src/postgres-test-fixture";
import {
  createReviewActionV2E2EHarness,
  type ReviewActionV2E2EHarness,
} from "../../../scripts/review-action-v2-production-e2e/support/review-action-v2-e2e-harness";
import { parseSnapshot } from "./review-progress-snapshot-policy";

const admin = process.env.RELIABILITY_TEST_POSTGRES_ADMIN_URL;

describe.skipIf(!admin)("partial progress status against PostgreSQL", () => {
  let database: Awaited<ReturnType<typeof createMigratedTestDatabase>>;
  let fixture: ReviewActionV2E2EHarness;
  beforeAll(async () => {
    database = await createMigratedTestDatabase(admin!);
    fixture = await createReviewActionV2E2EHarness(database.databaseUrl);
  }, 120_000);
  afterAll(async () => {
    await fixture?.close();
    await database?.cleanup();
  });

  it("schedules a nonterminal fixed status once and promotes after confirmed settlement", async () => {
    const flow = await fixture.createCommittedFlow({ attachSlotCount: 0 });
    await fixture.releaseProviderLease(flow);
    await fixture.terminalizeProgressSlot(flow.executionId, 0);
    await fixture.finalize(flow, { allowPartial: true });
    await fixture.processFinalizedOutbox();
    await fixture.runWorkerUntilSettled();
    const attempt =
      await fixture.prisma.reviewPublicationAttemptV2.findFirstOrThrow({
        where: { executionId: flow.executionId },
      });
    const operation =
      await fixture.prisma.reviewPublicationOperationV2.findFirstOrThrow({
        where: {
          publicationAttemptId: attempt.publicationAttemptId,
          required: true,
        },
      });
    expect(attempt).toMatchObject({
      state: "terminal",
      terminalOutcome: "succeeded",
    });
    // Reproduce an uncertain effect in this disposable database only.
    await fixture.prisma.reviewPublicationAttemptV2.update({
      where: { publicationAttemptId: attempt.publicationAttemptId },
      data: { state: "publishing", terminalOutcome: null },
    });
    await fixture.prisma.reviewPublicationOperationV2.update({
      where: { publicationOperationId: operation.publicationOperationId },
      data: { state: "in_flight" },
    });
    const before =
      await fixture.prisma.reviewExecutionProgressV1.findUniqueOrThrow({
        where: { executionId: flow.executionId },
      });
    expect(before.terminalOutcome).toBeNull();
    expect(await fixture.promoteProgress(flow.executionId)).toBe(1);
    const pending =
      await fixture.prisma.reviewExecutionProgressV1.findUniqueOrThrow({
        where: { executionId: flow.executionId },
      });
    expect(pending).toMatchObject({
      phase: "assembling",
      terminalOutcome: null,
      desiredVersion: before.desiredVersion + 1n,
      snapshotJson: { publicationChecking: true },
    });
    expect(
      formatGithubProgressComment(parseSnapshot(pending.snapshotJson)),
    ).toContain(
      "**Review incomplete.** Publication status is not yet confirmed.",
    );
    expect(await fixture.promoteProgress(flow.executionId)).toBe(0);
    expect(
      (
        await fixture.prisma.reviewPublicationOperationV2.findUniqueOrThrow({
          where: { publicationOperationId: operation.publicationOperationId },
        })
      ).state,
    ).toBe("in_flight");
    await fixture.prisma.reviewPublicationOperationV2.update({
      where: { publicationOperationId: operation.publicationOperationId },
      data: { state: "completed" },
    });
    await fixture.prisma.reviewPublicationAttemptV2.update({
      where: { publicationAttemptId: attempt.publicationAttemptId },
      data: { state: "terminal", terminalOutcome: "succeeded" },
    });
    expect(await fixture.promoteProgress(flow.executionId)).toBe(1);
    const terminal =
      await fixture.prisma.reviewExecutionProgressV1.findUniqueOrThrow({
        where: { executionId: flow.executionId },
      });
    expect(terminal).toMatchObject({
      phase: "terminal",
      terminalOutcome: "complete_with_gaps",
      desiredVersion: pending.desiredVersion + 1n,
    });
    expect(terminal.snapshotJson).not.toHaveProperty("publicationChecking");
  }, 60_000);
});
