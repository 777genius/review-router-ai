import { describe, expect, it, vi } from "vitest";
import { GitLabMergeRequestGateway } from "./gitlab-merge-request-gateway";
import { JoseGitLabCiIdTokenVerifier } from "../oidc/jose-gitlab-ci-id-token-verifier";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

describe("GitLab CI job identity for MR access", () => {
  it.skipIf(process.env.RUN_GITLAB_PROTECTED_JOB_IDENTITY !== "1")(
    "checks the real GitLab job name and signed pipeline before MR access",
    async () => {
      const env = process.env;
      if (
        !env.REVIEWROUTER_TEST_ID_TOKEN ||
        !env.CI_JOB_TOKEN ||
        !env.CI_PROJECT_ID ||
        !env.CI_JOB_NAME ||
        !env.RR_TEST_MR_IID
      )
        throw new Error("gitlab_protected_job_fixture_missing");
      const claims = await new JoseGitLabCiIdTokenVerifier().verify({
        token: env.REVIEWROUTER_TEST_ID_TOKEN,
        audience: "reviewrouter-fixture",
      });
      const mr = await new GitLabMergeRequestGateway({
        instance: gitLabDotCom(),
      }).getMergeRequest({
        projectId: env.CI_PROJECT_ID,
        mergeRequestIid: env.RR_TEST_MR_IID,
        jobToken: env.CI_JOB_TOKEN,
        jobId: claims.job_id,
        expectedJob: { name: env.CI_JOB_NAME, pipelineId: claims.pipeline_id },
      });
      expect(mr.mergeRequestIid).toBe(env.RR_TEST_MR_IID);
    },
  );
  it("verifies the protected job name and pipeline before reading the MR", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          id: 2002,
          name: "reviewrouter:protected-review",
          status: "running",
          pipeline: { id: 1001 },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          project_id: 42,
          iid: 5,
          sha: "a".repeat(40),
          source_project_id: 42,
          target_project_id: 42,
          state: "opened",
        }),
      );
    const result = await new GitLabMergeRequestGateway({
      instance: gitLabDotCom(fetchImpl),
    }).getMergeRequest({
      projectId: "42",
      mergeRequestIid: "5",
      jobId: "2002",
      jobToken: "test-token",
      expectedJob: {
        name: "reviewrouter:protected-review",
        pipelineId: "1001",
      },
    });
    expect(result.mergeRequestIid).toBe("5");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it.each([
    { name: "other-job" },
    { status: "canceled" },
    { pipeline: { id: 1002 } },
    { pipeline: null },
    { id: 2003 },
  ])(
    "refuses a different, stopped or malformed protected job: %j",
    async (change) => {
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
          id: 2002,
          name: "reviewrouter:protected-review",
          status: "running",
          pipeline: { id: 1001 },
          ...change,
        }),
      );
      await expect(
        new GitLabMergeRequestGateway({
          instance: gitLabDotCom(fetchImpl),
        }).getMergeRequest({
          projectId: "42",
          mergeRequestIid: "5",
          jobId: "2002",
          jobToken: "test-token",
          expectedJob: {
            name: "reviewrouter:protected-review",
            pipelineId: "1001",
          },
        }),
      ).rejects.toThrow("gitlab_job_identity_invalid");
      expect(fetchImpl).toHaveBeenCalledOnce();
    },
  );
  it.skipIf(process.env.RUN_GITLAB_MR_BINDING_INTEGRATION !== "1")(
    "reads the current MR pipeline and branch with a real signed GitLab job identity",
    async () => {
      const env = process.env;
      if (
        !env.REVIEWROUTER_TEST_ID_TOKEN ||
        !env.CI_JOB_TOKEN ||
        !env.CI_PROJECT_ID ||
        !env.CI_MERGE_REQUEST_IID
      )
        throw new Error("gitlab_binding_fixture_missing");
      const claims = await new JoseGitLabCiIdTokenVerifier().verify({
        token: env.REVIEWROUTER_TEST_ID_TOKEN,
        audience: "reviewrouter-fixture",
      });
      const mr = await new GitLabMergeRequestGateway({
        instance: gitLabDotCom(),
      }).getMergeRequest({
        projectId: env.CI_PROJECT_ID,
        mergeRequestIid: env.CI_MERGE_REQUEST_IID,
        jobToken: env.CI_JOB_TOKEN,
        jobId: claims.job_id,
      });
      expect(mr.headPipelineId).toBe(claims.pipeline_id);
      expect(mr.sourceBranch).toBe(claims.ref);
    },
  );
  it("uses the job token only after matching the signed job id", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ id: 2002 }))
      .mockResolvedValueOnce(
        Response.json({
          project_id: 42,
          iid: 5,
          sha: "a".repeat(40),
          source_project_id: 42,
          target_project_id: 42,
          source_branch: "feature",
          target_branch: "main",
          head_pipeline: { id: 1001 },
          state: "opened",
        }),
      );
    const gateway = new GitLabMergeRequestGateway({
      instance: gitLabDotCom(fetchImpl),
    });
    const result = await gateway.getMergeRequest({
      projectId: "42",
      mergeRequestIid: "5",
      jobId: "2002",
      jobToken: "test-token",
    });
    expect(result).toMatchObject({
      projectId: "42",
      mergeRequestIid: "5",
      sourceBranch: "feature",
      targetBranch: "main",
      headPipelineId: "1001",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe("https://gitlab.com/api/v4/job");
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({
      redirect: "error",
      headers: { "JOB-TOKEN": "test-token" },
    });
  });
  it("rejects a job token from a different job before reading an MR", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ id: 2003 }));
    const gateway = new GitLabMergeRequestGateway({
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(
      gateway.getMergeRequest({
        projectId: "42",
        mergeRequestIid: "5",
        jobId: "2002",
        jobToken: "test-token",
      }),
    ).rejects.toThrow("gitlab_job_identity_invalid");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it.each([
    { status: 502, requests: 3 },
    { status: 404, requests: 1 },
  ])(
    "asks GitLab $requests time(s) when it keeps answering $status",
    async ({ status, requests }) => {
      const fetchImpl = vi.fn<typeof fetch>(
        async () => new Response("", { status }),
      );
      const gateway = new GitLabMergeRequestGateway({
        instance: gitLabDotCom(fetchImpl),
        token: "test-token",
      });
      await expect(
        gateway.getMergeRequest({ projectId: "42", mergeRequestIid: "5" }),
      ).rejects.toThrow(`gitlab_api_error_${status}`);
      expect(fetchImpl).toHaveBeenCalledTimes(requests);
    },
  );
  it("refuses unverified tokens and redirects", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const gateway = new GitLabMergeRequestGateway({
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(
      gateway.getMergeRequest({
        projectId: "42",
        mergeRequestIid: "5",
        jobToken: "test-token",
      }),
    ).rejects.toThrow("gitlab_job_identity_invalid");
    await expect(
      gateway.getMergeRequest({ projectId: "42", mergeRequestIid: "5" }),
    ).rejects.toThrow("gitlab_job_token_required");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
