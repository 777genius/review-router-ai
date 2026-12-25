import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { GitLabReviewV2PublicationClient } from "../infrastructure/gitlab/gitlab-review-publication-client";
import {
  canonicalReviewPublicationJson,
  ReviewV2PublicationPayloadKind,
  type ReviewPublicationOperation,
  type ReviewPublicationPermitIdentity,
  type ReviewV2PublicationPayload,
} from "../index";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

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
    let currentPayload: ReviewV2PublicationPayload = payload;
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
          return currentPayload;
        },
      },
      assertCurrent: async () => {},
      assertRevision: async () => {},
      instance: gitLabDotCom(),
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
      const [, threadId, noteId] = published.externalObjectId.split(":");
      if (!threadId || !noteId) throw new Error("live_discussion_id_invalid");
      const targetId = `rrt_${hash(`${threadId}\n${noteId}\n${marker.slice("reviewrouter:finding:v2:".length)}`).slice(0, 16)}`;
      const replyMarker = "<!-- reviewrouter:live-verified -->";
      const replyBody = `Temporary verified reply\n\n${replyMarker}`;
      currentPayload = {
        kind: ReviewV2PublicationPayloadKind.ThreadReply,
        marker: replyMarker,
        markerHash: hash(replyMarker),
        bodyHash: hash(replyBody),
        bodyByteCount: Buffer.byteLength(replyBody),
        body: replyBody,
        threadId,
        targetId,
      };
      const replyOperation = {
        ...operation,
        markerHash: currentPayload.markerHash,
        bodyHash: currentPayload.bodyHash,
      };
      const reply = await client.applyOperation({
        operation: replyOperation,
        capability: {} as never,
      });
      expect(
        (
          await client.findAllByMarker({
            operation: replyOperation,
            cursor: null,
          })
        ).objects[0]?.externalObjectId,
      ).toBe(reply.externalObjectId);
      const stateMarker = `reviewrouter-lifecycle:${targetId}:resolved`;
      const stateBody = canonicalReviewPublicationJson({
        resolve: true,
        threadId,
      });
      currentPayload = {
        kind: ReviewV2PublicationPayloadKind.ThreadLifecycle,
        marker: stateMarker,
        markerHash: hash(stateMarker),
        bodyHash: hash(stateBody),
        bodyByteCount: Buffer.byteLength(stateBody),
        threadId,
        resolve: true,
      };
      const stateOperation = {
        ...operation,
        markerHash: currentPayload.markerHash,
        bodyHash: currentPayload.bodyHash,
      };
      const resolved = await client.applyOperation({
        operation: stateOperation,
        capability: {} as never,
      });
      expect(resolved.bodyHash).toBe(currentPayload.bodyHash);
      expect(
        (
          await client.findAllByMarker({
            operation: stateOperation,
            cursor: null,
          })
        ).objects,
      ).toHaveLength(1);
    } finally {
      const cleanup = async (): Promise<void> => {
        const root = `https://gitlab.com/api/v4/projects/${projectId}/merge_requests/${mrIid}/discussions`;
        const response = await fetch(`${root}?per_page=100`, {
          headers: { "PRIVATE-TOKEN": token! },
        });
        if (!response.ok) throw new Error("live_cleanup_inventory_failed");
        const threads = (await response.json()) as Array<{
          id: string;
          notes: Array<{
            id: number;
            body: string;
            author: { id: number };
            system?: boolean;
          }>;
        }>;
        for (const thread of threads)
          if (
            thread.notes.some(
              (note) =>
                String(note.author?.id) === botUserId &&
                note.body.includes(marker),
            )
          )
            for (const note of [...thread.notes].reverse()) {
              if (note.system || String(note.author?.id) !== botUserId)
                continue;
              const removed = await fetch(
                `${root}/${thread.id}/notes/${note.id}`,
                { method: "DELETE", headers: { "PRIVATE-TOKEN": token! } },
              );
              if (!removed.ok) throw new Error("live_cleanup_delete_failed");
            }
      };
      await cleanup();
    }
  }, 60_000);
});
