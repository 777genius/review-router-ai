import { describe, expect, it, vi } from "vitest";
import { runGitLabReviewCli } from "./reviewrouter-gitlab-review";
import {
  authorizeGitLabReviewRun,
  fetchGitLabReviewRuntimeConfig,
} from "./gitlab-review-run-authorization";

vi.mock("./gitlab-review-run-authorization", () => ({
  authorizeGitLabReviewRun: vi.fn(),
  fetchGitLabReviewRuntimeConfig: vi.fn(),
  renewGitLabReviewRun: vi.fn(),
}));
const env = {
  REVIEWROUTER_API_URL: "https://reviewrouter.example",
  REVIEWROUTER_ID_TOKEN: "job-oidc-secret",
  CI_JOB_TOKEN: "job-secret",
  REVIEWROUTER_ID_TOKEN_AUDIENCE: "reviewrouter",
  REVIEWROUTER_REQUEST_ID: `review-request-${"d".repeat(64)}`,
  REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID: "5",
  REVIEWROUTER_HEAD_SHA: "a".repeat(40),
  REVIEWROUTER_TARGET_BRANCH_B64: Buffer.from("main").toString("base64url"),
  REVIEWROUTER_TARGET_SHA: "b".repeat(40),
  REVIEWROUTER_MERGE_BASE_SHA: "c".repeat(40),
  CI_PIPELINE_ID: "100",
  CI_JOB_ID: "200",
  CI_BUILDS_DIR: "/builds",
  CI_PROJECT_PATH: "group/project",
};
const session = () =>
  Response.json({
    protocolVersion: 1,
    sessionToken: "session",
    expiresAt: "2099-01-01T00:00:00Z",
    repository: "group/project",
    publisherAccountId: "57",
    runnerEnvironment: "gitlab-hosted",
  });

describe("protected GitLab managed review CLI", () => {
  it("refuses to start without a server-verified hosted runner", async () => {
    const runManaged = vi.fn();
    await expect(
      runGitLabReviewCli({
        env,
        fetchImpl: vi.fn().mockResolvedValue(
          Response.json({
            protocolVersion: 1,
            sessionToken: "session",
            expiresAt: "2099-01-01T00:00:00Z",
            repository: "group/project",
            publisherAccountId: "57",
          }),
        ),
        runManaged,
        stdout: { write: () => undefined },
      }),
    ).rejects.toThrow("gitlab_review_hosted_runner_required");
    expect(runManaged).not.toHaveBeenCalled();
  });
  it("refuses a self-managed runner when the session is for GitLab.com", async () => {
    const runManaged = vi.fn();
    await expect(
      runGitLabReviewCli({
        env,
        fetchImpl: vi.fn().mockResolvedValue(
          Response.json({
            protocolVersion: 1,
            sessionToken: "session",
            expiresAt: "2099-01-01T00:00:00Z",
            repository: "group/project",
            sourceBaseUrl: "https://gitlab.com",
            runnerEnvironment: "self-hosted",
          }),
        ),
        runManaged,
        stdout: { write: () => undefined },
      }),
    ).rejects.toThrow("gitlab_control_plane_session_exchange_invalid");
    expect(runManaged).not.toHaveBeenCalled();
  });
  it("uses the admitted account gateway and does not ask users for model or GitLab tokens", async () => {
    vi.mocked(authorizeGitLabReviewRun).mockResolvedValueOnce({
      status: "authorized",
      authorizationToken: "scoped-run",
    } as never);
    vi.mocked(fetchGitLabReviewRuntimeConfig).mockResolvedValueOnce({
      protocolVersion: 1,
      configVersion: 1,
      runtimeEnv: {},
    });
    const runManaged = vi.fn().mockResolvedValue({ outcome: "completed" });
    const stdout = vi.fn();
    await runGitLabReviewCli({
      env,
      cwd: "/tmp/review",
      fetchImpl: vi.fn().mockResolvedValue(session()),
      runManaged,
      stdout: { write: stdout },
    });
    expect(authorizeGitLabReviewRun).toHaveBeenCalledWith(
      expect.objectContaining({
        pipelineId: "100",
        jobId: "200",
        revision: {
          mergeRequestIid: "5",
          headSha: env.REVIEWROUTER_HEAD_SHA,
          targetBranch: "main",
          targetSha: env.REVIEWROUTER_TARGET_SHA,
          mergeBaseSha: env.REVIEWROUTER_MERGE_BASE_SHA,
        },
      }),
    );
    expect(runManaged).toHaveBeenCalledWith(
      expect.objectContaining({
        repository: "group/project",
        authorization: expect.objectContaining({
          authorizationToken: "scoped-run",
        }),
      }),
    );
    expect(JSON.parse(stdout.mock.calls[0]![0])).toEqual({
      protocolVersion: 1,
      status: "completed",
      provider: "gitlab",
    });
    expect(JSON.stringify(stdout.mock.calls)).not.toContain(env.CI_JOB_TOKEN);
    expect(JSON.stringify(stdout.mock.calls)).not.toContain(
      env.REVIEWROUTER_ID_TOKEN,
    );
  });
  it("fails the job when the managed review does not complete", async () => {
    vi.mocked(authorizeGitLabReviewRun).mockResolvedValueOnce({
      status: "authorized",
      authorizationToken: "scoped-run",
    } as never);
    vi.mocked(fetchGitLabReviewRuntimeConfig).mockResolvedValueOnce({
      protocolVersion: 1,
      configVersion: 1,
      runtimeEnv: {},
    });
    await expect(
      runGitLabReviewCli({
        env,
        fetchImpl: vi.fn().mockResolvedValue(session()),
        runManaged: vi
          .fn()
          .mockResolvedValue({ outcome: "publication_unavailable" }),
        stdout: { write: () => undefined },
      }),
    ).rejects.toThrow("gitlab_review_managed_publication_unavailable");
  });
  it.each([
    "OPENAI_API_KEY",
    "CODEX_AUTH_JSON",
    "CODEX_CONFIG_TOML",
    "REVIEWROUTER_CODEX_COMMAND",
  ])(
    "keeps managed reviews on the account gateway when %s exists in project variables",
    async (key) => {
      vi.mocked(authorizeGitLabReviewRun).mockResolvedValueOnce({
        status: "authorized",
        authorizationToken: "scoped-run",
      } as never);
      vi.mocked(fetchGitLabReviewRuntimeConfig).mockResolvedValueOnce({
        protocolVersion: 1,
        configVersion: 1,
        runtimeEnv: {},
      });
      const runManaged = vi.fn().mockResolvedValue({ outcome: "completed" });
      const runCommand = vi.fn();
      await runGitLabReviewCli({
        env: { ...env, [key]: "synthetic-unrelated-project-variable" },
        fetchImpl: vi.fn().mockResolvedValue(session()),
        runManaged,
        runCommand,
        stdout: { write: () => undefined },
      });
      expect(runManaged).toHaveBeenCalledOnce();
      expect(runCommand).not.toHaveBeenCalled();
      expect(JSON.stringify(runManaged.mock.calls)).not.toContain(
        "synthetic-unrelated-project-variable",
      );
    },
  );
  it("does not start a legacy review when a managed request lacks its control plane", async () => {
    const runCommand = vi.fn();
    await expect(
      runGitLabReviewCli({
        env: {
          REVIEWROUTER_REQUEST_ID: env.REVIEWROUTER_REQUEST_ID,
          OPENAI_API_KEY: "synthetic-project-key",
        },
        runCommand,
        stdout: { write: () => undefined },
      }),
    ).rejects.toThrow("gitlab_control_plane_session_incomplete");
    expect(runCommand).not.toHaveBeenCalled();
  });
});
