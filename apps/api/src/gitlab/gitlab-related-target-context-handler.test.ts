import { createHash } from "node:crypto";
import { lifecycleVerificationContract } from "@reviewrouter/shared";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { registerReviewExecutionV2Routes } from "@reviewrouter/features-action-control-plane/v2";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import { reviewActionV2GoldenFixtures } from "@reviewrouter/protocol-review-action-v2";
import { relatedTargetContextHashV1 } from "../review-action-v2-related-target-context";
import { createGitLabRelatedTargetContextHandler } from "./gitlab-related-target-context-handler";
import type { createGitLabRelatedTargetContextIssuer } from "./gitlab-related-target-context-issuer";

const request =
  reviewActionV2GoldenFixtures.review_related_target_context_issue_v1.request;
const context = canonicalJson({
  version: 1,
  reviewedHeadSha: "a".repeat(40),
  reviewRevisionHash: "b".repeat(64),
  lifecycleStateHash: "c".repeat(64),
  targets: [],
});
const issued = {
  version: 1 as const,
  executionId: request.executionId,
  workSlotId: request.workSlotId,
  reviewedHeadSha: "a".repeat(40),
  reviewRevisionHash: "b".repeat(64),
  assignmentHash: "d".repeat(64),
  canonicalContext: context,
  contextHash: relatedTargetContextHashV1(context),
  targets: [],
};

describe("GitLab related-target HTTP handler", () => {
  it.each([false, true])(
    "checks execution binding and does not disclose the bearer (mismatch=%s)",
    async (mismatch) => {
      const issue = vi.fn(async () => ({
        ...issued,
        executionId: mismatch ? "other_execution" : issued.executionId,
      }));
      const app = Fastify();
      await registerReviewExecutionV2Routes(app, {
        readServerTime: async () => new Date("2026-01-01T00:00:00.000Z"),
        createRequestId: () => "generated_request_id",
        issueRelatedTargetContext: createGitLabRelatedTargetContextHandler(
          issue as unknown as ReturnType<
            typeof createGitLabRelatedTargetContextIssuer
          >,
        ),
      });
      try {
        const response = await app.inject({
          method: "POST",
          url: "/api/action/v2/review-related-target-context/issue",
          payload: request,
        });
        expect(issue).toHaveBeenCalledOnce();
        expect(response.body).not.toContain(request.authorizationToken);
        if (mismatch) {
          expect(response.statusCode).toBeGreaterThanOrEqual(400);
          expect(response.json().result).toBeUndefined();
        } else {
          expect(response.statusCode).toBe(200);
          expect(response.json().result).toMatchObject({
            status: "issued",
            executionId: request.executionId,
            workSlotId: request.workSlotId,
            contextCanonicalJson: context,
            contextHash: issued.contextHash,
            targetsCanonicalJson: "[]",
          });
        }
      } finally {
        await app.close();
      }
    },
  );
});

describe("GitLab related-target response integrity", () => {
  it("accepts a matching claim and rejects changed model-facing text", async () => {
    const timestamp = "2026-01-01T00:00:00.000Z";
    const target = {
      targetId: "rrt_0123456789abcdef",
      path: "src/a.ts",
      line: 1,
      title: "Incorrect calculation",
      message: "Use the validated value.",
      fingerprint: "b".repeat(24),
      threadStateHash: "c".repeat(64),
      parentUpdatedAt: timestamp,
    };
    const claim = canonicalJson({
      title: target.title,
      message: target.message,
      diffHunk: null,
    });
    const claimHash = createHash("sha256")
      .update(
        lifecycleVerificationContract.executor + ":claim\0" + claim,
        "utf8",
      )
      .digest("hex");
    const witness = {
      targetId: target.targetId,
      threadId: "d".repeat(40),
      fingerprint: target.fingerprint,
      parentId: "101",
      parentCreatedAt: timestamp,
      parentUpdatedAt: timestamp,
      parentBodyHash: "e".repeat(64),
      claimHash,
      commentStateHash: target.threadStateHash,
      ledgerWatermark: "0",
      originalPath: target.path,
      currentPath: target.path,
      originalLine: 1,
      currentLine: null,
      severity: "major",
      resolutionHistory: {
        historyCut: timestamp,
        guardVersion: "1",
        state: "no_prior_since_creation",
      },
    };
    const boundContext = canonicalJson({
      version: 1,
      reviewedHeadSha: issued.reviewedHeadSha,
      reviewRevisionHash: issued.reviewRevisionHash,
      lifecycleStateHash: "f".repeat(64),
      targets: [witness],
    });
    const bound = {
      ...issued,
      canonicalContext: boundContext,
      contextHash: relatedTargetContextHashV1(boundContext),
      targets: [target],
    };
    const handler = (changed: boolean) => {
      const issue = async () => ({
        ...bound,
        targets: [
          { ...target, title: changed ? "Different issue" : target.title },
        ],
      });
      return createGitLabRelatedTargetContextHandler(
        issue as unknown as ReturnType<
          typeof createGitLabRelatedTargetContextIssuer
        >,
      );
    };
    await expect(handler(false).execute(request)).resolves.toMatchObject({
      statusCode: 200,
    });
    await expect(handler(true).execute(request)).rejects.toThrow(
      "gitlab_related_context_response_invalid",
    );
    const extra = async () => ({
      ...bound,
      targets: [{ ...target, extra: "must-not-leak" }],
    });
    const extraHandler = createGitLabRelatedTargetContextHandler(
      extra as unknown as ReturnType<
        typeof createGitLabRelatedTargetContextIssuer
      >,
    );
    await expect(extraHandler.execute(request)).rejects.toThrow(
      "gitlab_related_context_response_invalid",
    );
  });
});
