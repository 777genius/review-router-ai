import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ReviewRequestAdmissionState,
  ReviewRequestedIntentState,
  ReviewRequestedTransitionStatus,
  type ReviewRequestedIntentCommandPort,
} from "@reviewrouter/features-review-executions";
import { gitLabDotCom } from "@reviewrouter/shared/scm";
import { GitLabReviewSizeAdmission } from "./gitlab-review-size-admission";

const mocked = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock("./gitlab-review-run-facts", () => ({
  resolveGitLabReviewRunFacts: mocked.resolve,
}));
const headSha = "a".repeat(40);
const baseSha = "b".repeat(40);
const mergeBaseSha = "c".repeat(40);
const facts = {
  workspaceId: "w",
  repositoryConnectionId: "r",
  scmRepositoryIdentityId: "s",
  pullRequestNumber: 5,
  sourceRunId: "100",
  sourceRunAttempt: "200",
  requestId: "request",
  headSha,
  baseSha,
  mergeBaseSha,
  reviewRevisionHash: "d".repeat(64),
  workflowIdentityHash: "e".repeat(64),
  bindingVersion: 2,
  projectId: "123",
  publisherAccountId: "57",
  runtimeImage: `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"f".repeat(64)}`,
  targetBranch: "main",
  expiresAt: new Date("2026-12-14T13:00:00Z"),
};
const input = {
  idToken: "id-token",
  jobToken: "job-token",
  audience: "audience",
  requestId: "request",
  mergeRequestIid: "5",
  headSha,
  targetBranch: "main",
  targetSha: baseSha,
  mergeBaseSha,
};
function fixture(maxChangedLines = 10) {
  const intent = {
    ...facts,
    version: 3n,
    state: ReviewRequestedIntentState.AwaitingAuthorization,
    authorizationId: null,
    executionId: null,
    supersededByRequestId: null,
    revision: {
      headSha,
      baseSha,
      mergeBaseSha,
      reviewRevisionHash: facts.reviewRevisionHash,
    },
    admission: {
      state: ReviewRequestAdmissionState.NotEvaluated,
      changedLines: null,
      maxChangedLines: null,
      policySnapshotId: null,
      decisionHash: null,
      checkedAt: null,
    },
  };
  const commands = {
    recordAdmissionDecision: vi.fn(
      async (
        value: Parameters<
          ReviewRequestedIntentCommandPort["recordAdmissionDecision"]
        >[0],
      ) => ({
        status: ReviewRequestedTransitionStatus.Applied,
        intent: {
          ...intent,
          admission: {
            state: value.verdict,
            changedLines: value.changedLines,
            maxChangedLines: value.maxChangedLines,
            policySnapshotId: value.policySnapshotId,
            decisionHash: value.decisionHash,
            checkedAt: new Date(),
          },
        },
      }),
    ),
  };
  const fetchImpl = vi.fn(async (url: string | URL | Request) => {
    const path = String(url);
    if (path.includes("/repository/branches/"))
      return Response.json({ name: "main", commit: { id: baseSha } });
    if (path.includes("/versions?"))
      return Response.json([
        {
          id: 1,
          state: "collected",
          head_commit_sha: headSha,
          base_commit_sha: mergeBaseSha,
        },
      ]);
    if (path.includes("/diffs?"))
      return Response.json([
        {
          old_path: "a",
          new_path: "a",
          collapsed: false,
          too_large: false,
          diff: "@@ -1 +1,2 @@\n-old\n+new\n+second\n",
        },
      ]);
    return Response.json({
      project_id: 123,
      iid: 5,
      source_project_id: 123,
      target_project_id: 123,
      target_branch: "main",
      state: "opened",
      sha: headSha,
      changes_count: "1",
    });
  });
  const dependencies = {
    intents: {
      findByRepositorySourceRunIdentity: vi.fn().mockResolvedValue(intent),
    },
    commands,
    credentials: { read: vi.fn().mockResolvedValue("synthetic-bot-token") },
    maxChangedLines,
    instances: { instance: () => gitLabDotCom(fetchImpl) },
    clock: { now: () => new Date("2026-12-14T12:00:00Z") },
  };
  return {
    intent,
    dependencies,
    gate: new GitLabReviewSizeAdmission(
      dependencies as unknown as ConstructorParameters<
        typeof GitLabReviewSizeAdmission
      >[0],
    ),
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  mocked.resolve.mockResolvedValue(facts);
});
describe("GitLab review size admission", () => {
  it("records the existing size policy after an exact provider diff check", async () => {
    const f = fixture();
    await expect(f.gate.evaluate(input)).resolves.toMatchObject({
      status: "admitted",
    });
    expect(
      f.dependencies.commands.recordAdmissionDecision,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: "request",
        changedLines: 3,
        maxChangedLines: 10,
        verdict: ReviewRequestAdmissionState.Admitted,
      }),
    );
    expect(mocked.resolve).toHaveBeenCalledTimes(2);
  });
  it("persists the same size refusal used for GitHub", async () => {
    const f = fixture(2);
    await expect(f.gate.evaluate(input)).resolves.toMatchObject({
      status: "skipped",
      reason: "max_changed_lines_exceeded",
      changedLines: 3,
    });
    expect(
      f.dependencies.commands.recordAdmissionDecision,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        verdict: ReviewRequestAdmissionState.Rejected,
      }),
    );
  });
  it("does not record an admission after the protected run changes", async () => {
    const f = fixture();
    mocked.resolve
      .mockResolvedValueOnce(facts)
      .mockResolvedValueOnce({ ...facts, runtimeImage: "other" });
    await expect(f.gate.evaluate(input)).rejects.toThrow(
      "gitlab_review_admission_changed",
    );
    expect(
      f.dependencies.commands.recordAdmissionDecision,
    ).not.toHaveBeenCalled();
  });
  it("rejects an intent bound to another revision without reading a bot credential", async () => {
    const f = fixture();
    f.dependencies.intents.findByRepositorySourceRunIdentity.mockResolvedValue({
      ...f.intent,
      revision: { ...f.intent.revision, baseSha: "f".repeat(40) },
    });
    await expect(f.gate.evaluate(input)).rejects.toThrow(
      "gitlab_review_admission_unavailable",
    );
    expect(f.dependencies.credentials.read).not.toHaveBeenCalled();
  });
  it("restores an admitted dispatched run without repeating the provider diff", async () => {
    const f = fixture();
    f.dependencies.intents.findByRepositorySourceRunIdentity.mockResolvedValue({
      ...f.intent,
      state: ReviewRequestedIntentState.Dispatched,
      authorizationId: "run",
      admission: {
        state: ReviewRequestAdmissionState.Admitted,
        changedLines: 3,
        maxChangedLines: 10,
        policySnapshotId: "policy",
        decisionHash: "e".repeat(64),
        checkedAt: new Date(),
      },
    });
    await expect(f.gate.evaluate(input)).resolves.toEqual({
      status: "admitted",
      decisionHash: "e".repeat(64),
    });
    expect(f.dependencies.credentials.read).not.toHaveBeenCalled();
    expect(
      f.dependencies.commands.recordAdmissionDecision,
    ).not.toHaveBeenCalled();
  });
});
