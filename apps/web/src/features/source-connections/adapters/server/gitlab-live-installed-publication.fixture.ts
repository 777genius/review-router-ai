import { createHash, randomBytes } from "node:crypto";
import { GitLabReviewV2PublicationClient } from "../../../../../../../packages/features/review-publishing/src/v2/infrastructure/gitlab/gitlab-review-publication-client";
import {
  canonicalReviewPublicationJson,
  ReviewV2PublicationPayloadKind,
  type ReviewPublicationOperation,
  type ReviewPublicationPermitIdentity,
  type ReviewV2PublicationPayload,
} from "../../../../../../../packages/features/review-publishing/src/v2";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

/** Publish synthetic review data with the bot created by the real installer. */
export async function qualifyInstalledGitLabPublication(input: {
  projectId: string;
  botUserId: string;
  botToken: string;
  oauthToken: string;
  assertCurrent: () => Promise<void>;
}): Promise<void> {
  if (
    process.env.CI !== "true" ||
    process.env.CI_PROJECT_ID !== "90292267" ||
    input.projectId !== process.env.GITLAB_LIVE_INSTALL_PROJECT_ID ||
    !/^quantjumppro\/rr-live-installer-[0-9]+$/u.test(
      process.env.GITLAB_LIVE_INSTALL_PROJECT_PATH ?? "",
    )
  )
    throw new Error("disposable_gitlab_live_publication_required");
  const root = `https://gitlab.com/api/v4/projects/${input.projectId}`;
  const headers = {
    Authorization: `Bearer ${input.oauthToken}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  async function request(path: string, init?: RequestInit): Promise<unknown> {
    await input.assertCurrent();
    const response = await fetch(`${root}${path}`, {
      ...init,
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    await input.assertCurrent();
    if (!response.ok)
      throw new Error(`disposable_gitlab_publication_api_${response.status}`);
    return response.json();
  }
  const branch = `rr-review-fixture-${randomBytes(8).toString("hex")}`;
  await request("/repository/branches", {
    method: "POST",
    body: JSON.stringify({ branch, ref: "main" }),
  });
  const commit = (await request("/repository/commits", {
    method: "POST",
    body: JSON.stringify({
      branch,
      commit_message: "[ci skip] Add synthetic review fixture",
      actions: [
        {
          action: "create",
          file_path: "rr-diff-test.txt",
          content: "synthetic first line\nsynthetic second line\n",
        },
      ],
    }),
  })) as { id?: string };
  if (!commit.id || !/^[a-f0-9]{40}$/u.test(commit.id))
    throw new Error("disposable_gitlab_publication_commit_invalid");
  const mr = (await request("/merge_requests", {
    method: "POST",
    body: JSON.stringify({
      source_branch: branch,
      target_branch: "main",
      title: "Synthetic ReviewRouter publication fixture",
    }),
  })) as { iid?: number };
  if (!Number.isSafeInteger(mr.iid) || !mr.iid || mr.iid < 1)
    throw new Error("disposable_gitlab_publication_mr_invalid");
  const mrPath = `/merge_requests/${mr.iid}`;
  let ready = false;
  for (let attempt = 0; attempt < 30; attempt++) {
    const versions = (await request(`${mrPath}/versions?per_page=1`)) as Array<{
      head_commit_sha?: string;
    }>;
    if (Array.isArray(versions) && versions[0]?.head_commit_sha === commit.id) {
      ready = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  if (!ready) throw new Error("disposable_gitlab_publication_diff_unavailable");
  const hash = (value: string) =>
    createHash("sha256").update(value).digest("hex");
  const summaryMarker = `reviewrouter:summary:v2:${randomBytes(16).toString("hex")}`;
  const summaryBody = `Synthetic review summary\n\n<!-- ${summaryMarker} -->`;
  const inlineMarker = `reviewrouter:finding:v2:${randomBytes(16).toString("hex")}`;
  const inlineBody = `Synthetic inline finding\n\n<!-- ${inlineMarker} -->`;
  const canonical = canonicalReviewPublicationJson({
    body: inlineBody,
    commitId: commit.id,
    line: 2,
    path: "rr-diff-test.txt",
    startLine: 1,
  });
  const summary = {
    kind: ReviewV2PublicationPayloadKind.Summary as const,
    marker: summaryMarker,
    markerHash: hash(summaryMarker),
    bodyHash: hash(summaryBody),
    bodyByteCount: Buffer.byteLength(summaryBody),
    body: summaryBody,
  };
  const inline = {
    kind: ReviewV2PublicationPayloadKind.SubmittedReview as const,
    marker: inlineMarker,
    markerHash: hash(inlineMarker),
    bodyHash: hash(canonical),
    bodyByteCount: Buffer.byteLength(canonical),
    body: inlineBody,
    comments: [
      { path: "rr-diff-test.txt", line: 2, startLine: 1, body: inlineBody },
    ],
  };
  let payload: ReviewV2PublicationPayload = summary;
  const permit = {
    reviewedHeadSha: commit.id,
    pullRequestNumber: mr.iid,
  } as ReviewPublicationPermitIdentity;
  const client = new GitLabReviewV2PublicationClient({
    projectId: input.projectId,
    botUserId: input.botUserId,
    token: input.botToken,
    permit,
    payloads: { resolve: async () => payload },
    assertCurrent: input.assertCurrent,
    assertRevision: async () => {
      const current = (await request(mrPath)) as {
        state?: string;
        sha?: string;
      };
      if (current.state !== "opened" || current.sha !== commit.id)
        throw new Error("disposable_gitlab_publication_revision_changed");
    },
    instance: gitLabDotCom(),
  });
  for (const next of [summary, inline]) {
    payload = next;
    const operation = {
      markerHash: next.markerHash,
      bodyHash: next.bodyHash,
      targetCommitId: commit.id,
    } as ReviewPublicationOperation;
    const before = await client.findAllByMarker({ operation, cursor: null });
    if (before.objects.length !== 0 || before.nextCursor !== null)
      throw new Error("disposable_gitlab_publication_duplicate");
    const published = await client.applyOperation({
      operation,
      capability: {} as never,
    });
    const after = await client.findAllByMarker({ operation, cursor: null });
    if (
      after.objects.length !== 1 ||
      after.nextCursor !== null ||
      after.objects[0]?.externalObjectId !== published.externalObjectId ||
      after.objects[0]?.bodyHash !== next.bodyHash
    )
      throw new Error("disposable_gitlab_publication_unconfirmed");
  }
}
