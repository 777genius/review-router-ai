import { describe, expect, it, vi } from "vitest";
import type { OutboxEvent } from "@reviewrouter/features-outbox";
import {
  gitLabReviewRequestIngressEventType,
  gitLabReviewRequestIngressEventVersion,
} from "@reviewrouter/features-gitlab-integration";
import { createGitLabReviewRequestIngressHandler } from "./gitlab-review-request-ingress-handler";

const hash = "d".repeat(64);
const occurredAt = new Date("2026-01-01T00:00:00Z");
const event = {
  type: gitLabReviewRequestIngressEventType,
  version: gitLabReviewRequestIngressEventVersion,
  workspaceId: "workspace",
  repositoryId: "repo",
  aggregateId: "gitlab-project:42",
  idempotencyKey: `gitlab-review-request:${hash}`,
  occurredAt,
  payload: {
    protocolVersion: 1,
    deliveryIdentityHash: hash,
    scmRepositoryIdentityId: "identity",
    hint: {
      command: "request",
      projectId: "42",
      mergeRequestIid: 7,
      trigger: "opened",
      expectedHeadSha: "a".repeat(40),
      draftAtIngress: false,
    },
  },
} as OutboxEvent;

describe("GitLab review ingress outbox handler", () => {
  it("passes the authenticated envelope and durable event time to ingress", async () => {
    const execute = vi.fn().mockResolvedValue(undefined);
    await createGitLabReviewRequestIngressHandler({ execute }).handle(event);
    expect(execute).toHaveBeenCalledWith({
      hint: event.payload && (event.payload as { hint: unknown }).hint,
      deliveryIdentityHash: hash,
      occurredAt,
      aggregateId: "gitlab-project:42",
      expectedScope: {
        workspaceId: "workspace",
        repositoryConnectionId: "repo",
        scmRepositoryIdentityId: "identity",
      },
    });
  });
  it.each([
    { workspaceId: null },
    { repositoryId: null },
    { aggregateId: "gitlab-project:99" },
    { idempotencyKey: "other" },
  ])("refuses an inconsistent envelope", async (override) => {
    const execute = vi.fn();
    await expect(
      createGitLabReviewRequestIngressHandler({ execute }).handle({
        ...event,
        ...override,
      }),
    ).rejects.toThrow(
      "GitLab review ingress envelope does not match its payload",
    );
    expect(execute).not.toHaveBeenCalled();
  });
  it("retries missing review authority with a safe diagnostic", async () => {
    const execute = vi
      .fn()
      .mockRejectedValue(new Error("review_request_authority_unavailable"));
    await expect(
      createGitLabReviewRequestIngressHandler({ execute }).handle(event),
    ).rejects.toMatchObject({
      code: "review_request_authority_unavailable",
      retryable: true,
    });
  });
});
