import { describe, expect, it, vi } from "vitest";
import { GitLabMergeRequestGateway } from "./gitlab-merge-request-gateway";

describe("GitLab CI job identity for MR access", () => {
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
          state: "opened",
        }),
      );
    const gateway = new GitLabMergeRequestGateway({ fetchImpl });
    const result = await gateway.getMergeRequest({
      projectId: "42",
      mergeRequestIid: "5",
      jobId: "2002",
      jobToken: "test-token",
    });
    expect(result).toMatchObject({ projectId: "42", mergeRequestIid: "5" });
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
    const gateway = new GitLabMergeRequestGateway({ fetchImpl });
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
  it("refuses unverified tokens and redirects", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const gateway = new GitLabMergeRequestGateway({ fetchImpl });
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
