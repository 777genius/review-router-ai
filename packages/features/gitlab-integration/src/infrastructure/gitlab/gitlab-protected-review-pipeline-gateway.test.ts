import { describe, expect, it, vi } from "vitest";
import { GitLabProtectedReviewPipelineGateway } from "./gitlab-protected-review-pipeline-gateway";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const input = {
  projectId: "42",
  protectedBranch: "main",
  mergeRequestIid: "7",
  headSha: "a".repeat(40),
  targetBranch: "release/ветка",
  targetSha: "b".repeat(40),
  mergeBaseSha: "c".repeat(40),
  requestId: "147f7ae7-4166-4244-9dcc-3306d1e77f76",
};

describe("protected GitLab review pipeline dispatch", () => {
  it.skipIf(process.env.RUN_GITLAB_JOB_LOOKUP_INTEGRATION !== "1")(
    "finds the currently running protected job in a real pipeline",
    async () => {
      const {
        RR_REVISION_TEST_TOKEN,
        CI_PROJECT_ID,
        CI_PIPELINE_ID,
        CI_JOB_ID,
      } = process.env;
      if (
        !RR_REVISION_TEST_TOKEN ||
        !CI_PROJECT_ID ||
        !CI_PIPELINE_ID ||
        !CI_JOB_ID
      )
        throw new Error("gitlab_job_lookup_fixture_missing");
      await expect(
        new GitLabProtectedReviewPipelineGateway(
          RR_REVISION_TEST_TOKEN,
          gitLabDotCom(),
        ).findReviewJob({
          projectId: CI_PROJECT_ID,
          pipelineId: CI_PIPELINE_ID,
        }),
      ).resolves.toBe(CI_JOB_ID);
    },
  );
  it("finds the unique job from the exact pipeline and includes retries in the check", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json([
        {
          id: 200,
          name: "reviewrouter:protected-review",
          pipeline: { id: 100 },
        },
        { id: 201, name: "other", pipeline: { id: 100 } },
      ]),
    );
    const gateway = new GitLabProtectedReviewPipelineGateway(
      "oauth-secret",
      gitLabDotCom(fetchImpl),
    );
    await expect(
      gateway.findReviewJob({ projectId: "42", pipelineId: "100" }),
    ).resolves.toBe("200");
    expect(String(fetchImpl.mock.calls[0]![0])).toContain(
      "include_retried=true",
    );
    expect(fetchImpl.mock.calls[0]![1]?.redirect).toBe("error");
  });

  it("does not guess when jobs are absent, retried or belong to another pipeline", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(
        Response.json([
          {
            id: 200,
            name: "reviewrouter:protected-review",
            pipeline: { id: 100 },
          },
          {
            id: 201,
            name: "reviewrouter:protected-review",
            pipeline: { id: 100 },
          },
        ]),
      )
      .mockResolvedValueOnce(
        Response.json([
          {
            id: 200,
            name: "reviewrouter:protected-review",
            pipeline: { id: 101 },
          },
        ]),
      );
    const gateway = new GitLabProtectedReviewPipelineGateway(
      "oauth-secret",
      gitLabDotCom(fetchImpl),
    );
    const identity = { projectId: "42", pipelineId: "100" };
    await expect(gateway.findReviewJob(identity)).resolves.toBeNull();
    await expect(gateway.findReviewJob(identity)).rejects.toThrow(
      "gitlab_review_pipeline_job_ambiguous",
    );
    await expect(gateway.findReviewJob(identity)).rejects.toThrow(
      "gitlab_review_pipeline_job_unavailable",
    );
  });

  it.each([
    `review-request-${"d".repeat(64)}`,
    `review-request-${input.requestId}`,
  ])(
    "accepts the existing review ingress and retry request identity: %s",
    async (requestId) => {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
        Response.json({
          id: 100,
          project_id: 42,
          ref: "main",
          sha: "b".repeat(40),
          status: "pending",
        }),
      );
      await expect(
        new GitLabProtectedReviewPipelineGateway(
          "oauth-secret",
          gitLabDotCom(fetchImpl),
        ).start({ ...input, requestId }),
      ).resolves.toMatchObject({ pipelineId: "100" });
      expect(
        JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body)).inputs
          .reviewrouter_request_id,
      ).toBe(requestId);
    },
  );
  it.skipIf(process.env.RUN_GITLAB_PROTECTED_DISPATCH_INTEGRATION !== "1")(
    "starts a real protected pipeline using a disposable project service account",
    async () => {
      const { RR_PIPELINE_TEST_TOKEN, RR_PIPELINE_TEST_PROJECT_ID } =
        process.env;
      if (!RR_PIPELINE_TEST_TOKEN || !RR_PIPELINE_TEST_PROJECT_ID)
        throw new Error("gitlab_protected_pipeline_fixture_missing");
      const gateway = new GitLabProtectedReviewPipelineGateway(
        RR_PIPELINE_TEST_TOKEN,
        gitLabDotCom(),
      );
      const result = await gateway.start({
        ...input,
        projectId: RR_PIPELINE_TEST_PROJECT_ID,
      });
      expect(result.projectId).toBe(RR_PIPELINE_TEST_PROJECT_ID);
      expect(result.ref).toBe("main");
      expect(result.pipelineId).toMatch(/^[1-9][0-9]*$/u);
    },
  );
  it("uses typed inputs and returns the provider's actual pipeline identity", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json({
        id: 100,
        project_id: 42,
        ref: "main",
        sha: "b".repeat(40),
        status: "pending",
      }),
    );
    const gateway = new GitLabProtectedReviewPipelineGateway(
      "oauth-secret",
      gitLabDotCom(fetchImpl),
    );
    await expect(gateway.start(input)).resolves.toEqual({
      pipelineId: "100",
      projectId: "42",
      ref: "main",
      sha: "b".repeat(40),
      status: "pending",
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://gitlab.com/api/v4/projects/42/pipeline");
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init?.body))).toEqual({
      ref: "main",
      inputs: {
        reviewrouter_mr_iid: "7",
        reviewrouter_head_sha: "a".repeat(40),
        reviewrouter_target_branch_b64: Buffer.from(
          input.targetBranch,
        ).toString("base64url"),
        reviewrouter_target_sha: input.targetSha,
        reviewrouter_merge_base_sha: input.mergeBaseSha,
        reviewrouter_request_id: input.requestId,
      },
    });
  });

  it.each([
    { projectId: "1/other" },
    { mergeRequestIid: "0" },
    { protectedBranch: "main\nother" },
    { protectedBranch: "refs/../other" },
    { headSha: "wrong" },
    { targetBranch: "../bad" },
    { targetSha: "wrong" },
    { mergeBaseSha: "wrong" },
    { requestId: "not-a-uuid" },
    { requestId: `review-request-${"d".repeat(63)}` },
  ])("rejects invalid dispatch facts before provider I/O", async (bad) => {
    const fetchImpl = vi.fn<typeof fetch>();
    const gateway = new GitLabProtectedReviewPipelineGateway(
      "oauth-secret",
      gitLabDotCom(fetchImpl),
    );
    await expect(gateway.start({ ...input, ...bad })).rejects.toThrow(
      "gitlab_review_pipeline_input_invalid",
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    () => Promise.reject(new Error("oauth-secret")),
    () => Promise.resolve(new Response("private diagnostic", { status: 503 })),
    () =>
      Promise.resolve(
        Response.json({
          id: 1,
          project_id: 43,
          ref: "main",
          sha: "b".repeat(40),
          status: "pending",
        }),
      ),
    () => Promise.resolve(new Response("not json", { status: 200 })),
  ])(
    "does not retry an uncertain dispatch or expose provider details",
    async (reply) => {
      const fetchImpl = vi.fn<typeof fetch>().mockImplementation(reply);
      const gateway = new GitLabProtectedReviewPipelineGateway(
        "oauth-secret",
        gitLabDotCom(fetchImpl),
      );
      await expect(gateway.start(input)).rejects.toThrow(
        /^gitlab_review_pipeline_outcome_unknown$/,
      );
      expect(fetchImpl).toHaveBeenCalledOnce();
    },
  );
});
