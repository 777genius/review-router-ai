import {
  constants,
  createHash,
  generateKeyPairSync,
  privateDecrypt,
  randomBytes,
} from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { GitLabReviewV2PublicationClient } from "../infrastructure/gitlab/gitlab-review-publication-client";
import {
  canonicalReviewPublicationJson,
  ReviewV2PublicationPayloadKind,
  type ReviewPublicationOperation,
  type ReviewPublicationPermitIdentity,
} from "../index";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const enabled = process.env.RR_GITLAB_RENAME_LIVE === "1";
if (
  enabled &&
  (process.env.CI !== "true" ||
    process.env.CI_PROJECT_ID !== "90292267" ||
    !process.env.CI_COMMIT_REF_NAME?.startsWith("gitlab-live-rename-bot-"))
)
  throw new Error("disposable_gitlab_rename_required");
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

describe.skipIf(!enabled)("live GitLab renamed-file review", () => {
  it("publishes and reconciles a bot-authored multiline discussion", async () => {
    const jobToken = process.env.CI_JOB_TOKEN;
    const branch = process.env.CI_COMMIT_REF_NAME;
    if (!jobToken || !branch)
      throw new Error("disposable_gitlab_rename_required");
    const keys = generateKeyPairSync("rsa", {
      modulusLength: 4096,
      publicKeyEncoding: { type: "spki", format: "der" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    process.stdout.write(
      `GITLAB_RENAME_BOT_READY ${JSON.stringify({ publicKey: keys.publicKey.toString("base64") })}\n`,
    );
    const url = `https://gitlab.com/api/v4/projects/90292267/repository/files/${encodeURIComponent("rr-rename-bot.enc")}/raw?ref=${encodeURIComponent(branch)}`;
    let encrypted: string | undefined;
    const deadline = Date.now() + 360_000;
    while (Date.now() < deadline) {
      const response = await fetch(url, {
        headers: { "JOB-TOKEN": jobToken },
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) {
        encrypted = await response.text();
        break;
      }
      if (response.status !== 404)
        throw new Error("disposable_gitlab_rename_delivery_failed");
      await delay(1500);
    }
    if (!encrypted)
      throw new Error("disposable_gitlab_rename_credential_missing");
    const data = JSON.parse(
      privateDecrypt(
        {
          key: keys.privateKey,
          padding: constants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: "sha256",
        },
        Buffer.from(encrypted.trim(), "base64"),
      ).toString("utf8"),
    ) as {
      token: string;
      projectId: string;
      botUserId: string;
      mrIid: number;
      head: string;
    };
    if (
      typeof data.token !== "string" ||
      !data.token ||
      data.token.length > 16384 ||
      data.token !== data.token.trim() ||
      /[\r\n]/.test(data.token) ||
      !/^[1-9][0-9]*$/.test(data.projectId) ||
      !/^[1-9][0-9]*$/.test(data.botUserId) ||
      !Number.isSafeInteger(data.mrIid) ||
      data.mrIid < 1 ||
      !/^[a-f0-9]{40}$/.test(data.head)
    )
      throw new Error("disposable_gitlab_rename_credential_invalid");
    const root = `https://gitlab.com/api/v4/projects/${data.projectId}`;
    const providerHeaders = { "PRIVATE-TOKEN": data.token };
    const projectResponse = await fetch(root, {
      headers: providerHeaders,
      redirect: "error",
    });
    const project = (await projectResponse.json()) as {
      path_with_namespace?: string;
    };
    if (
      !projectResponse.ok ||
      !/^quantjumppro\/rr-bot-rename-[0-9]+$/.test(
        project.path_with_namespace ?? "",
      )
    )
      throw new Error("disposable_gitlab_rename_project_invalid");
    const marker = `reviewrouter:finding:v2:${randomBytes(16).toString("hex")}`;
    const body = `Temporary renamed-file review\n\n<!-- ${marker} -->`;
    const canonical = canonicalReviewPublicationJson({
      body,
      commitId: data.head,
      line: 6,
      path: "renamed.txt",
      startLine: 5,
    });
    const payload = {
      kind: ReviewV2PublicationPayloadKind.SubmittedReview as const,
      marker,
      markerHash: hash(marker),
      bodyHash: hash(canonical),
      bodyByteCount: Buffer.byteLength(canonical),
      body,
      comments: [{ path: "renamed.txt", line: 6, startLine: 5, body }],
    };
    const operation = {
      markerHash: payload.markerHash,
      bodyHash: payload.bodyHash,
      targetCommitId: data.head,
    } as ReviewPublicationOperation;
    const client = new GitLabReviewV2PublicationClient({
      projectId: data.projectId,
      botUserId: data.botUserId,
      token: data.token,
      permit: {
        reviewedHeadSha: data.head,
        pullRequestNumber: data.mrIid,
      } as ReviewPublicationPermitIdentity,
      payloads: { resolve: async () => payload },
      assertCurrent: async () => {},
      assertRevision: async () => {},
      instance: gitLabDotCom(),
    });
    const result = await client.applyOperation({
      operation,
      capability: {} as never,
    });
    const observed = await client.findAllByMarker({ operation, cursor: null });
    expect(observed.objects).toHaveLength(1);
    expect(observed.objects[0]?.externalObjectId).toBe(result.externalObjectId);
    expect(observed.objects[0]?.bodyHash).toBe(payload.bodyHash);
    const [, threadId, noteId] = result.externalObjectId.split(":");
    if (!threadId || !noteId)
      throw new Error("disposable_gitlab_rename_note_invalid");
    const noteResponse = await fetch(
      `${root}/merge_requests/${data.mrIid}/discussions/${threadId}`,
      { headers: providerHeaders, redirect: "error" },
    );
    const thread = (await noteResponse.json()) as {
      notes?: Array<{
        author?: { id?: number };
        position?: {
          old_path?: string;
          new_path?: string;
          line_range?: {
            start?: { new_line?: number };
            end?: { new_line?: number };
          };
        };
      }>;
    };
    const note = thread.notes?.[0];
    expect(String(note?.author?.id)).toBe(data.botUserId);
    expect(note?.position).toMatchObject({
      old_path: "original.txt",
      new_path: "renamed.txt",
      line_range: { start: { new_line: 5 }, end: { new_line: 6 } },
    });
    const removed = await fetch(
      `${root}/merge_requests/${data.mrIid}/discussions/${threadId}/notes/${noteId}`,
      { method: "DELETE", headers: providerHeaders, redirect: "error" },
    );
    if (!removed.ok) throw new Error("disposable_gitlab_rename_cleanup_failed");
  }, 480_000);
});
