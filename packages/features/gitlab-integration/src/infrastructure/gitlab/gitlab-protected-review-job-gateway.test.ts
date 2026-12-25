import { describe, expect, it, vi } from "vitest";
import { GitLabProtectedReviewJobGateway } from "./gitlab-protected-review-job-gateway";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const input = { projectId: "42", pipelineId: "100", jobId: "200" };
const job = {
  id: 200,
  name: "reviewrouter:protected-review",
  pipeline: { id: 100, project_id: 42 },
  status: "pending",
  started_at: null,
  runner: null,
};
const gateway = (fetchImpl: typeof fetch) =>
  new GitLabProtectedReviewJobGateway(
    "fixture-secret",
    gitLabDotCom(fetchImpl),
  );
describe("protected GitLab job", () => {
  it.skipIf(process.env.RUN_GITLAB_JOB_INSPECTION_INTEGRATION !== "1")(
    "inspects the real running job with a disposable project credential",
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
        throw new Error("gitlab_job_fixture_missing");
      await expect(
        new GitLabProtectedReviewJobGateway(
          RR_REVISION_TEST_TOKEN,
          gitLabDotCom(),
        ).inspect({
          projectId: CI_PROJECT_ID,
          pipelineId: CI_PIPELINE_ID,
          jobId: CI_JOB_ID,
        }),
      ).resolves.toEqual({
        status: "running",
        terminal: false,
        neverStarted: false,
      });
    },
  );
  it("identifies a queued job without treating assigned runners as never started", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(job))
      .mockResolvedValueOnce(Response.json({ ...job, runner: { id: 3 } }));
    await expect(gateway(fetchImpl).inspect(input)).resolves.toEqual({
      status: "pending",
      terminal: false,
      neverStarted: true,
    });
    await expect(gateway(fetchImpl).inspect(input)).resolves.toMatchObject({
      neverStarted: false,
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://gitlab.com/api/v4/projects/42/jobs/200");
    expect(new Headers(init?.headers).get("authorization")).toBe(
      "Bearer fixture-secret",
    );
    expect(init?.redirect).toBe("error");
  });
  it.each([
    { ...job, id: 201 },
    { ...job, name: "other" },
    { ...job, pipeline: { id: 101, project_id: 42 } },
    { ...job, pipeline: { id: 100, project_id: 43 } },
    { ...job, status: "unknown" },
    { ...job, runner: undefined },
  ])("rejects mismatched or incomplete job facts", async (bad) => {
    await expect(
      gateway(
        vi.fn<typeof fetch>().mockResolvedValue(Response.json(bad)),
      ).inspect(input),
    ).rejects.toThrow("gitlab_review_job_identity_invalid");
  });
  it("cancels only the inspected job and never cancels its entire pipeline", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(job))
      .mockResolvedValueOnce(Response.json({ ...job, status: "canceled" }));
    await gateway(fetchImpl).cancel(input);
    expect(String(fetchImpl.mock.calls[1]![0])).toBe(
      "https://gitlab.com/api/v4/projects/42/jobs/200/cancel",
    );
    expect(fetchImpl.mock.calls[1]![1]?.method).toBe("POST");
  });
  it("does not cancel a terminal job or one with mismatched identity", async () => {
    const terminal = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ ...job, status: "success" }));
    await gateway(terminal).cancel(input);
    expect(terminal).toHaveBeenCalledOnce();
    const wrong = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ ...job, id: 201 }));
    await expect(gateway(wrong).cancel(input)).rejects.toThrow(
      "gitlab_review_job_identity_invalid",
    );
    expect(wrong).toHaveBeenCalledOnce();
  });
  it("does not cancel after workspace authority was revoked during inspection", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(job));
    await expect(
      gateway(fetchImpl).cancel({
        ...input,
        assertCurrent: async () => {
          throw new Error("revoked");
        },
      }),
    ).rejects.toThrow("revoked");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
  it("does not repeat an uncertain cancellation or disclose credentials", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(job))
      .mockRejectedValueOnce(new Error("fixture-secret"));
    await expect(gateway(fetchImpl).cancel(input)).rejects.toThrow(
      /^gitlab_review_job_cancel_outcome_unknown$/u,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
