/** GitHub is the only provider fixture; responses pass through the shipped SDK. */
import type { createPrMonitorReader } from "../../apps/web/src/features/pr-monitor/adapters/server/monitor/pr-monitor-reader.root.ts";

type FixturePhase = "queued" | "passed" | "pushed";

export function createGitHubFixture(
  repository = { owner: "fixture", repo: "sample" },
) {
  let phase: FixturePhase = "queued";
  let rateLimited = false;
  let calls = 0;
  const fullName = `${repository.owner}/${repository.repo}`;
  const githubUrl = `https://github.com/${fullName}`;
  const current = () => ({
    queued: phase === "queued" || phase === "pushed",
    head: (phase === "pushed" ? "b" : "a").repeat(40),
  });
  const transport: Parameters<typeof createPrMonitorReader>[0] = async (
    request,
  ) => {
    calls++;
    const url = new URL(request.path, "https://api.github.com");
    if (!url.pathname.startsWith(`/repos/${fullName}/`))
      throw new Error("Wrong fixture repository");
    if (rateLimited)
      return {
        status: 429,
        headers: { "retry-after": "120" },
        body: { message: "API rate limit exceeded" },
      };
    const { queued, head } = current();
    const now = new Date().toISOString();
    const pull = {
      number: 3,
      title:
        'TEST pull request with a deliberately long title <img src=x onerror="alert(1)">',
      state: "open",
      draft: false,
      merged_at: null,
      user: { login: "contributor", token: "TEST_SECRET_PROVIDER_PAYLOAD" },
      head: {
        sha: head,
        ref: "feature/scoped-pr-monitor-and-long-workflow-name",
      },
      base: {
        ref: "main",
        repo: { owner: { login: repository.owner }, name: repository.repo },
      },
      created_at: "2026-11-28T12:00:00.000Z",
      updated_at: now,
      mergeable: true,
      mergeable_state: "clean",
    };
    const pushed = phase === "pushed";
    const run = {
      id: pushed ? 51 : 50,
      workflow_id: 6,
      run_attempt: pushed ? 1 : 2,
      name: "TEST verify (Linux / Node 26)",
      head_sha: head,
      status: queued ? "queued" : "completed",
      conclusion: queued ? null : "success",
      created_at: "2026-11-28T12:00:00.000Z",
      run_started_at: queued ? null : "2026-11-28T12:01:00.000Z",
      updated_at: now,
    };
    const endpoint = url.pathname;
    // Keep the provider boundary unknown; the packaged SDK validates its shape.
    let body: unknown;
    if (endpoint.endsWith("/pulls")) body = [pull];
    else if (endpoint.endsWith("/pulls/3")) body = pull;
    else if (endpoint.endsWith("/check-runs")) {
      if (!endpoint.endsWith(`/commits/${head}/check-runs`))
        throw new Error("Unexpected check-runs head: " + endpoint);
      body = {
        total_count: 1,
        check_runs: [
          {
            id: pushed ? 9 : 7,
            name: "Build",
            app: { id: 1 },
            head_sha: head,
            status: queued ? "queued" : "completed",
            conclusion: queued ? null : "success",
            started_at: queued ? null : "2026-11-28T12:01:00.000Z",
            completed_at: queued ? null : "2026-11-28T12:03:00.000Z",
            html_url: `${githubUrl}/actions/runs/${run.id}`,
            secret: "TEST_SECRET_PROVIDER_PAYLOAD",
          },
        ],
      };
    } else if (endpoint.endsWith(`/commits/${head}/statuses`)) body = [];
    else if (endpoint === `/repos/${fullName}/pulls/3/reviews`)
      body = [
        {
          id: 8,
          user: { login: "reviewer" },
          state: "APPROVED",
          commit_id: "c".repeat(40),
          submitted_at: "2026-11-28T12:05:00.000Z",
          html_url: `${githubUrl}/pull/3#review-8`,
        },
      ];
    else if (endpoint.endsWith("/actions/runs")) {
      const runs = pushed
        ? [
            run,
            {
              ...run,
              id: 50,
              run_attempt: 2,
              head_sha: "a".repeat(40),
              status: "completed",
              conclusion: "success",
              run_started_at: "2026-11-28T12:01:00.000Z",
            },
          ]
        : [run];
      const sha = url.searchParams.get("head_sha");
      const matching =
        sha === null ? runs : runs.filter((item) => item.head_sha === sha);
      body = { total_count: matching.length, workflow_runs: matching };
    } else if (endpoint.endsWith("/actions/runs/50/attempts/1"))
      body = {
        ...run,
        id: 50,
        head_sha: "a".repeat(40),
        run_attempt: 1,
        status: "completed",
        conclusion: "failure",
        run_started_at: "2026-11-28T12:00:20.000Z",
      };
    else if (
      endpoint.endsWith(
        `/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`,
      ) ||
      endpoint.endsWith("/actions/runs/50/attempts/1/jobs") ||
      endpoint.endsWith("/actions/runs/50/attempts/2/jobs")
    ) {
      const oldRun = endpoint.includes("/actions/runs/50/");
      const previous = oldRun && endpoint.endsWith("/attempts/1/jobs");
      const jobId = oldRun ? (previous ? 91 : 92) : 93;
      const jobQueued = queued && !(pushed && oldRun);
      body = {
        total_count: 1,
        jobs: [
          {
            id: jobId,
            name: "TEST matrix / Linux / Node 26",
            status: previous || !jobQueued ? "completed" : "queued",
            conclusion: previous ? "failure" : jobQueued ? null : "success",
            created_at: "2026-11-28T12:00:00.000Z",
            started_at:
              previous || !jobQueued ? "2026-11-28T12:00:20.000Z" : null,
            completed_at:
              previous || !jobQueued ? "2026-11-28T12:03:00.000Z" : null,
            html_url: `${githubUrl}/actions/runs/${oldRun ? 50 : run.id}/job/${jobId}`,
          },
        ],
      };
    } else throw new Error("Unexpected fixture endpoint: " + endpoint);
    return { status: 200, headers: {}, body };
  };
  return {
    transport,
    checkRunEvent(scope: { installationId: number; repositoryId: number }) {
      const { queued, head } = current();
      return {
        action: queued ? "created" : "completed",
        installation: { id: scope.installationId },
        repository: { id: scope.repositoryId, full_name: fullName },
        check_run: {
          id: phase === "pushed" ? 9 : 7,
          name: "Build",
          head_sha: head,
          status: queued ? "queued" : "completed",
          conclusion: queued ? null : "success",
          secret: "TEST_SECRET_PROVIDER_PAYLOAD",
        },
      };
    },
    setPhase(value: FixturePhase) {
      phase = value;
    },
    setRateLimited(value: boolean) {
      rateLimited = value;
    },
    calls: () => calls,
  };
}
