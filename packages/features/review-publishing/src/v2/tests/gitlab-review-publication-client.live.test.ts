import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GitLabReviewV2PublicationClient } from "../infrastructure/gitlab/gitlab-review-publication-client";
import {
  canonicalReviewPublicationJson,
  ReviewV2PublicationPayloadKind,
  type ReviewPublicationOperation,
  type ReviewPublicationPermitIdentity,
} from "../index";

// Opt-in only: disposable project, bot and MR supplied by a remote test runner.
const token = process.env.RR_GITLAB_LIVE_BOT_TOKEN;
const projectId = process.env.RR_GITLAB_LIVE_PROJECT_ID;
const botUserId = process.env.RR_GITLAB_LIVE_BOT_ID;
const mrIid = process.env.RR_GITLAB_LIVE_MR_IID;
const head = process.env.RR_GITLAB_LIVE_HEAD_SHA;
const ready = !!(token && projectId && botUserId && mrIid && head);
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

describe.skipIf(!ready)("GitLab V2 live publication", () => {
  it("creates and reconciles a real bot-authored multiline discussion", async () => {
    const marker = `reviewrouter:finding:v2:${randomBytes(16).toString("hex")}`;
    const body = `Temporary ReviewRouter integration test\n\n<!-- ${marker} -->`;
    const canonical = canonicalReviewPublicationJson({
      body,
      commitId: head!,
      line: 2,
      path: "rr-diff-test.txt",
      startLine: 1,
    });
    const payload = {
      kind: ReviewV2PublicationPayloadKind.SubmittedReview as const,
      marker,
      markerHash: hash(marker),
      bodyHash: hash(canonical),
      bodyByteCount: Buffer.byteLength(canonical),
      body,
      comments: [{ path: "rr-diff-test.txt", line: 2, startLine: 1, body }],
    };
    const permit = {
      reviewedHeadSha: head!,
      pullRequestNumber: Number(mrIid),
    } as ReviewPublicationPermitIdentity;
    const operation = {
      markerHash: payload.markerHash,
      bodyHash: payload.bodyHash,
      targetCommitId: head!,
    } as ReviewPublicationOperation;
    const client = new GitLabReviewV2PublicationClient({
      projectId: projectId!,
      botUserId: botUserId!,
      token: token!,
      permit,
      payloads: {
        async resolve() {
          return payload;
        },
      },
      assertCurrent: async () => {},
      assertRevision: async () => {},
    });
    try {
      const published = await client.applyOperation({
        operation,
        capability: {} as never,
      });
      expect(published.bodyHash).toBe(payload.bodyHash);
      const objects = (
        await client.findAllByMarker({ operation, cursor: null })
      ).objects;
      expect(objects).toHaveLength(1);
      expect(objects[0]?.externalObjectId).toBe(published.externalObjectId);
      expect(objects[0]?.bodyHash).toBe(payload.bodyHash);
    } finally {
      const root = `https://gitlab.com/api/v4/projects/${projectId}/merge_requests/${mrIid}/discussions`;
      const response = await fetch(`${root}?per_page=100`, {
        headers: { "PRIVATE-TOKEN": token! },
      });
      if (!response.ok) throw new Error("live_cleanup_inventory_failed");
      const threads = (await response.json()) as Array<{
        id: string;
        notes: Array<{ id: number; body: string; author: { id: number } }>;
      }>;
      for (const thread of threads)
        for (const note of thread.notes)
          if (
            String(note.author?.id) === botUserId &&
            note.body.includes(marker)
          ) {
            const removed = await fetch(
              `${root}/${thread.id}/notes/${note.id}`,
              { method: "DELETE", headers: { "PRIVATE-TOKEN": token! } },
            );
            if (!removed.ok) throw new Error("live_cleanup_delete_failed");
          }
    }
  }, 60_000);
});
