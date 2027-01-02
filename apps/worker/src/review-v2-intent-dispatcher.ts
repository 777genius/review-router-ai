import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { App } from "@octokit/app";
import {
  isSafeGitHubBranchName,
  reviewRouterWorkflowPath,
} from "@reviewrouter/shared";
import type {
  ReviewRequestedDispatchGatewayPort,
  ReviewRequestedIntent,
  ReviewRequestedPreparedDispatchPort,
  ReviewRequestedRunnerWaitInspection,
} from "@reviewrouter/features-review-executions";
import {
  ReviewRequestedDispatchLookupStatus,
  ReviewRequestedDispatchRunStatus,
  ReviewRequestedDispatchSubmissionStatus,
  ReviewRequestedStaleRevisionError,
  reviewRequestedDispatchCleanupEvent,
} from "@reviewrouter/features-review-executions";
import type { createPrismaClient } from "@reviewrouter/platform-db";

type PrismaClient = ReturnType<typeof createPrismaClient>;
const failedRunConclusions = new Set([
  "failure",
  "cancelled",
  "timed_out",
  "action_required",
  "startup_failure",
]);

type OctokitRequester = {
  request(
    route: string,
    parameters?: Readonly<Record<string, unknown>>,
  ): Promise<{ readonly data: unknown }>;
};

export class GitHubActionsReviewRequestedDispatchGateway implements ReviewRequestedDispatchGatewayPort {
  private readonly installations: InstallationClientPort;

  constructor(
    private readonly prisma: PrismaClient,
    credentials: { readonly appId: string; readonly privateKey: string },
    private readonly workflowPath: string = reviewRouterWorkflowPath,
    installations?: InstallationClientPort,
  ) {
    const app = installations ? null : new App(credentials);
    this.installations =
      installations ??
      ({
        forInstallation: (installationId) =>
          app!.getInstallationOctokit(installationId),
      } satisfies InstallationClientPort);
  }

  async prepare(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }): Promise<ReviewRequestedPreparedDispatchPort> {
    const target = await this.resolveTarget(input.intent);
    input.signal?.throwIfAborted();
    const octokit = await this.installations.forInstallation(
      installationId(target.githubInstallationId),
    );
    input.signal?.throwIfAborted();
    const dispatchRef = await resolveDispatchRef(
      octokit,
      target,
      input.intent,
      input.signal,
    );
    return Object.freeze({
      submit: async (signal?: AbortSignal) => {
        try {
          const response = await octokit.request(
            "POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches",
            {
              owner: target.owner,
              repo: target.repo,
              workflow_id: this.workflowPath,
              ref: dispatchRef,
              inputs: {
                review_request_id: input.intent.requestId,
                pr_number: String(input.intent.pullRequestNumber),
                review_head_sha: input.intent.revision.headSha,
              },
              headers: { "X-GitHub-Api-Version": "2026-03-10" },
              ...(signal ? { request: { signal } } : {}),
            },
          );
          return {
            status: ReviewRequestedDispatchSubmissionStatus.Accepted as const,
            ...parseDispatchResponse(response.data),
          };
        } catch (error) {
          if (requestStatus(error) === 422) {
            return {
              status:
                ReviewRequestedDispatchSubmissionStatus.DefinitelyNoEffect as const,
            };
          }
          throw error;
        }
      },
    });
  }

  async findByRequestIdentity(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }): ReturnType<ReviewRequestedDispatchGatewayPort["findByRequestIdentity"]> {
    const { target, octokit } = await this.observationClient(input);
    return this.findExistingRun(octokit, target, input.intent, input.signal);
  }

  async inspectKnownRun(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }) {
    const { target, octokit } = await this.observationClient(input);
    const response = await octokit.request(
      "GET /repos/{owner}/{repo}/actions/runs/{run_id}",
      {
        owner: target.owner,
        repo: target.repo,
        run_id: requiredRunIdentity(
          input.intent.sourceRunId,
          "review_requested_inspection_run_missing",
        ),
        headers: { "X-GitHub-Api-Version": "2026-03-10" },
        ...(input.signal ? { request: { signal: input.signal } } : {}),
      },
    );
    input.signal?.throwIfAborted();
    const run = parseInspectionResponse(
      response.data,
      input.intent,
      this.workflowPath,
    );
    if (!run.completed) {
      return { status: ReviewRequestedDispatchRunStatus.Pending };
    }
    if (reviewRequestedDispatchCleanupEvent(input.intent) !== null) {
      return { status: ReviewRequestedDispatchRunStatus.TerminalStaleRevision };
    }
    // A completed run without a conclusion is not classifiable yet. Keep
    // waiting: the authorization deadline still bounds the request, and a
    // genuine failure must not be stopped as if an operator cancelled it.
    if (run.conclusion === null) {
      return { status: ReviewRequestedDispatchRunStatus.Pending };
    }
    if (!retryableRunConclusions.has(run.conclusion)) {
      return { status: ReviewRequestedDispatchRunStatus.TerminalNotRetryable };
    }
    const pullRequest = await octokit.request(
      "GET /repos/{owner}/{repo}/pulls/{pull_number}",
      {
        owner: target.owner,
        repo: target.repo,
        pull_number: input.intent.pullRequestNumber,
        headers: { "X-GitHub-Api-Version": "2026-03-10" },
        ...(input.signal ? { request: { signal: input.signal } } : {}),
      },
    );
    input.signal?.throwIfAborted();
    return parseRevisionInspection(pullRequest.data, input.intent);
  }

  /**
   * Whether any job of the exact run attempt was ever given a runner, and
   * whether the pull request still shows the requested revision: two reads,
   * the attempt's jobs and the pull request. Anything GitHub does not state
   * plainly throws, so callers treat it as "a runner may have started".
   */
  async inspectRunnerWait(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }): Promise<ReviewRequestedRunnerWaitInspection> {
    const { target, octokit } = await this.observationClient(input);
    const runId = requiredRunIdentity(
      input.intent.sourceRunId,
      "review_requested_inspection_run_missing",
    );
    const attempt = requiredRunIdentity(
      input.intent.sourceRunAttempt,
      "review_requested_inspection_attempt_missing",
    );
    const jobs = await octokit.request(
      "GET /repos/{owner}/{repo}/actions/runs/{run_id}/attempts/{attempt_number}/jobs",
      {
        owner: target.owner,
        repo: target.repo,
        run_id: runId,
        attempt_number: attempt,
        per_page: 100,
        headers: { "X-GitHub-Api-Version": "2026-03-10" },
        ...(input.signal ? { request: { signal: input.signal } } : {}),
      },
    );
    input.signal?.throwIfAborted();
    const jobFacts = parseRunnerJobs(jobs.data, runId, attempt);
    const pullRequest = await octokit.request(
      "GET /repos/{owner}/{repo}/pulls/{pull_number}",
      {
        owner: target.owner,
        repo: target.repo,
        pull_number: input.intent.pullRequestNumber,
        headers: { "X-GitHub-Api-Version": "2026-03-10" },
        ...(input.signal ? { request: { signal: input.signal } } : {}),
      },
    );
    input.signal?.throwIfAborted();
    return {
      // Every job still queued means the attempt has not completed either.
      waitingForRunner: jobFacts.neverStarted && jobFacts.allQueued,
      neverStarted: jobFacts.neverStarted,
      revisionCurrent: pullRequestShowsRevision(pullRequest.data, input.intent),
    };
  }

  /** Read only the exact attempt; success, missing or mismatched evidence fails closed. */
  async isFailedTerminalAttempt(input: {
    readonly intent: ReviewRequestedIntent;
  }) {
    const target = await this.resolveTarget(input.intent);
    const octokit = await this.installations.forInstallation(
      installationId(target.githubInstallationId),
    );
    const response = await octokit.request(
      "GET /repos/{owner}/{repo}/actions/runs/{run_id}/attempts/{attempt_number}",
      {
        owner: target.owner,
        repo: target.repo,
        run_id: requiredRunIdentity(
          input.intent.sourceRunId,
          "review_requested_inspection_run_missing",
        ),
        attempt_number: requiredRunIdentity(
          input.intent.sourceRunAttempt,
          "review_requested_inspection_attempt_missing",
        ),
        headers: { "X-GitHub-Api-Version": "2026-03-10" },
        request: { signal: AbortSignal.timeout(5_000) },
      },
    );
    if (
      !target.githubRepositoryId ||
      !isRecord(response.data) ||
      !isRecord(response.data.repository) ||
      String(response.data.repository.id) !== target.githubRepositoryId ||
      typeof response.data.repository.full_name !== "string" ||
      response.data.repository.full_name.toLowerCase() !==
        `${target.owner}/${target.repo}`.toLowerCase()
    )
      return false;
    const run = parseInspectionResponse(
      response.data,
      input.intent,
      this.workflowPath,
    );
    return (
      run.completed &&
      run.conclusion !== null &&
      failedRunConclusions.has(run.conclusion)
    );
  }

  async cancelKnownRun(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }): Promise<void> {
    const { target, octokit } = await this.observationClient(input);
    // Cancellation addresses a run, not an attempt. Read the CURRENT attempt
    // immediately before the effect and reject a rerun visible at this boundary.
    const current = await octokit.request(
      "GET /repos/{owner}/{repo}/actions/runs/{run_id}",
      {
        owner: target.owner,
        repo: target.repo,
        run_id: requiredRunIdentity(
          input.intent.sourceRunId,
          "review_requested_cancellation_run_missing",
        ),
        headers: { "X-GitHub-Api-Version": "2026-03-10" },
        ...(input.signal ? { request: { signal: input.signal } } : {}),
      },
    );
    input.signal?.throwIfAborted();
    const inspected = parseInspectionResponse(
      current.data,
      input.intent,
      this.workflowPath,
    );
    if (inspected.completed) return;
    await octokit.request(
      "POST /repos/{owner}/{repo}/actions/runs/{run_id}/cancel",
      {
        owner: target.owner,
        repo: target.repo,
        run_id: requiredRunIdentity(
          input.intent.sourceRunId,
          "review_requested_cancellation_run_missing",
        ),
        headers: { "X-GitHub-Api-Version": "2026-03-10" },
        ...(input.signal ? { request: { signal: input.signal } } : {}),
      },
    );
  }

  private async findExistingRun(
    octokit: OctokitRequester,
    target: DispatchTarget,
    intent: ReviewRequestedIntent,
    signal?: AbortSignal,
  ): ReturnType<ReviewRequestedDispatchGatewayPort["findByRequestIdentity"]> {
    const submissionStartedAt = intent.submissionStartedAt;
    if (submissionStartedAt === null) {
      throw new Error("review_requested_submission_time_missing");
    }
    // GitHub run timestamps have whole-second precision. Widen only to the
    // start of that second; the request-specific display title remains the
    // correlation identity.
    const searchLowerBound = new Date(
      Math.floor(submissionStartedAt.getTime() / 1_000) * 1_000,
    );
    const matches = new Map<
      string,
      { readonly sourceRunId: string; readonly sourceRunAttempt: string }
    >();
    for (let page = 1; page <= 5; page += 1) {
      signal?.throwIfAborted();
      const response = await octokit.request(
        "GET /repos/{owner}/{repo}/actions/workflows/{workflow_id}/runs",
        {
          owner: target.owner,
          repo: target.repo,
          workflow_id: this.workflowPath,
          event: "workflow_dispatch",
          created: `>=${searchLowerBound.toISOString()}`,
          per_page: 100,
          page,
          headers: { "X-GitHub-Api-Version": "2026-03-10" },
          ...(signal ? { request: { signal } } : {}),
        },
      );
      signal?.throwIfAborted();
      const parsed = parseWorkflowRunsPage(
        response.data,
        intent.requestId,
        searchLowerBound,
      );
      for (const match of parsed.matches) {
        matches.set(`${match.sourceRunId}:${match.sourceRunAttempt}`, match);
      }
      if (!parsed.hasNextPage) {
        if (matches.size === 0) {
          return { status: ReviewRequestedDispatchLookupStatus.Absent };
        }
        if (matches.size === 1) {
          const [match] = matches.values();
          return {
            status: ReviewRequestedDispatchLookupStatus.Found,
            ...match!,
          };
        }
        return { status: ReviewRequestedDispatchLookupStatus.Inconclusive };
      }
    }
    return { status: ReviewRequestedDispatchLookupStatus.Inconclusive };
  }

  private async observationClient(input: {
    readonly intent: ReviewRequestedIntent;
    readonly signal?: AbortSignal;
  }): Promise<{ target: DispatchTarget; octokit: OctokitRequester }> {
    input.signal?.throwIfAborted();
    const target = await this.resolveTarget(input.intent);
    input.signal?.throwIfAborted();
    const octokit = await this.installations.forInstallation(
      installationId(target.githubInstallationId),
    );
    // Credential acquisition may ignore cancellation; never continue a late read
    // into another request (especially a cancellation POST) after its budget.
    input.signal?.throwIfAborted();
    return { target, octokit };
  }

  private async resolveTarget(
    intent: ReviewRequestedIntent,
  ): Promise<DispatchTarget> {
    const repository = await this.prisma.repositoryConnection.findUnique({
      where: { id: intent.repositoryConnectionId },
      select: {
        id: true,
        workspaceId: true,
        scmRepositoryIdentityId: true,
        githubRepositoryId: true,
        owner: true,
        name: true,
        defaultBranch: true,
        provider: true,
        selected: true,
        archived: true,
        installation: {
          select: { status: true, githubInstallationId: true },
        },
      },
    });
    if (
      !repository ||
      repository.workspaceId !== intent.workspaceId ||
      repository.scmRepositoryIdentityId !== intent.scmRepositoryIdentityId ||
      !scmProviderCapability(repository.provider, "installationScopedReview") ||
      repository.defaultBranch.length === 0 ||
      repository.defaultBranch.trim() !== repository.defaultBranch ||
      !repository.selected ||
      repository.archived ||
      repository.installation?.status !== "active"
    ) {
      throw new Error("review_requested_dispatch_repository_unavailable");
    }
    return {
      owner: repository.owner,
      repo: repository.name,
      githubRepositoryId: repository.githubRepositoryId?.toString() ?? null,
      defaultBranch: repository.defaultBranch,
      githubInstallationId:
        repository.installation.githubInstallationId.toString(),
    };
  }
}

type DispatchTarget = Readonly<{
  owner: string;
  repo: string;
  defaultBranch: string;
  githubInstallationId: string;
  githubRepositoryId: string | null;
}>;

type InstallationClientPort = {
  forInstallation(installationId: number): Promise<OctokitRequester>;
};

async function resolveDispatchRef(
  octokit: OctokitRequester,
  target: DispatchTarget,
  intent: ReviewRequestedIntent,
  signal?: AbortSignal,
): Promise<string> {
  const response = await octokit.request(
    "GET /repos/{owner}/{repo}/pulls/{pull_number}",
    {
      owner: target.owner,
      repo: target.repo,
      pull_number: intent.pullRequestNumber,
      headers: { "X-GitHub-Api-Version": "2026-03-10" },
      ...(signal ? { request: { signal } } : {}),
    },
  );
  if (!isRecord(response.data)) {
    throw new Error("review_requested_dispatch_pull_request_invalid");
  }
  const pullRequest = response.data;
  if (pullRequest.state === "closed") {
    throw new ReviewRequestedStaleRevisionError();
  }
  const head = pullRequest.head;
  const base = pullRequest.base;
  const expectedRepository = `${target.owner}/${target.repo}`.toLowerCase();
  if (
    pullRequest.state !== "open" ||
    !isRecord(head) ||
    !isRecord(base) ||
    typeof head.sha !== "string" ||
    typeof base.sha !== "string" ||
    !/^[a-f0-9]{40}$/i.test(head.sha) ||
    !/^[a-f0-9]{40}$/i.test(base.sha) ||
    repositoryFullName(head.repo) === null ||
    repositoryFullName(base.repo) === null
  ) {
    throw new Error("review_requested_dispatch_pull_request_invalid");
  }
  if (
    head.sha.toLowerCase() !== intent.revision.headSha.toLowerCase() ||
    base.sha.toLowerCase() !== intent.revision.baseSha.toLowerCase() ||
    repositoryFullName(head.repo) !== expectedRepository ||
    repositoryFullName(base.repo) !== expectedRepository
  ) {
    throw new ReviewRequestedStaleRevisionError();
  }
  const baseRef = base.ref;
  if (
    typeof baseRef !== "string" ||
    baseRef.length === 0 ||
    baseRef.trim() !== baseRef
  ) {
    throw new Error("review_requested_dispatch_base_ref_invalid");
  }
  return target.defaultBranch;
}

function repositoryFullName(value: unknown): string | null {
  if (
    !isRecord(value) ||
    typeof value.full_name !== "string" ||
    value.full_name.length === 0
  ) {
    return null;
  }
  return value.full_name.toLowerCase();
}

function parseDispatchResponse(data: unknown): {
  readonly sourceRunId: string;
  readonly sourceRunAttempt: string;
} {
  if (!isRecord(data)) {
    throw new Error("review_requested_dispatch_run_details_missing");
  }
  const runId = data.workflow_run_id;
  if (
    (typeof runId !== "number" && typeof runId !== "string") ||
    !/^[1-9][0-9]*$/.test(String(runId))
  ) {
    throw new Error("review_requested_dispatch_run_id_invalid");
  }
  return { sourceRunId: String(runId), sourceRunAttempt: "1" };
}

function parseWorkflowRunsPage(
  data: unknown,
  requestId: string,
  submissionStartedAt: Date,
): Readonly<{
  matches: readonly {
    readonly sourceRunId: string;
    readonly sourceRunAttempt: string;
  }[];
  hasNextPage: boolean;
}> {
  if (!isRecord(data) || !Array.isArray(data.workflow_runs)) {
    throw new Error("review_requested_workflow_runs_invalid");
  }
  const expectedTitle = `ReviewRouter review ${requestId}`;
  const matches: Array<{
    readonly sourceRunId: string;
    readonly sourceRunAttempt: string;
  }> = [];
  for (const value of data.workflow_runs) {
    if (!isRecord(value) || value.display_title !== expectedTitle) continue;
    const id = value.id;
    const attempt = value.run_attempt;
    const createdAt = value.created_at;
    if (
      (typeof id !== "number" && typeof id !== "string") ||
      !/^[1-9][0-9]*$/.test(String(id)) ||
      typeof attempt !== "number" ||
      !Number.isSafeInteger(attempt) ||
      attempt <= 0 ||
      typeof createdAt !== "string" ||
      !Number.isFinite(Date.parse(createdAt))
    ) {
      throw new Error("review_requested_workflow_run_identity_invalid");
    }
    if (Date.parse(createdAt) < submissionStartedAt.getTime()) continue;
    matches.push({
      sourceRunId: String(id),
      sourceRunAttempt: String(attempt),
    });
  }
  return { matches, hasNextPage: data.workflow_runs.length === 100 };
}

/**
 * Conclusions of a run that ended before authorization where a fresh dispatch
 * may succeed. Any other reported conclusion (cancelled by an operator,
 * skipped, awaiting approval, unrecognized) stops the request instead of
 * redispatching it.
 */
const retryableRunConclusions: ReadonlySet<string> = new Set([
  "failure",
  "timed_out",
  "startup_failure",
]);

function parseInspectionResponse(
  data: unknown,
  intent: ReviewRequestedIntent,
  workflowPath: string,
): { readonly completed: boolean; readonly conclusion: string | null } {
  if (!isRecord(data)) {
    throw new Error("review_requested_inspection_response_invalid");
  }
  const expectedRunId = requiredRunIdentity(
    intent.sourceRunId,
    "review_requested_inspection_run_missing",
  );
  const expectedAttempt = requiredRunIdentity(
    intent.sourceRunAttempt,
    "review_requested_inspection_attempt_missing",
  );
  if (
    String(data.id) !== expectedRunId ||
    String(data.run_attempt) !== expectedAttempt ||
    data.event !== "workflow_dispatch" ||
    !matchesWorkflowRunPath(data.path, workflowPath) ||
    data.display_title !== `ReviewRouter review ${intent.requestId}` ||
    typeof data.status !== "string"
  ) {
    throw new Error("review_requested_inspection_identity_invalid");
  }
  return {
    completed: data.status === "completed",
    conclusion: typeof data.conclusion === "string" ? data.conclusion : null,
  };
}

function matchesWorkflowRunPath(value: unknown, workflowPath: string): boolean {
  if (value === workflowPath) return true;
  // GitHub's run response can qualify the workflow path with its control ref.
  // Match the entire workflow portion and validate the ref, rather than
  // discarding arbitrary bytes after an '@'.
  const prefix = `${workflowPath}@`;
  return (
    typeof value === "string" &&
    value.startsWith(prefix) &&
    isSafeGitHubBranchName(value.slice(prefix.length))
  );
}

function parseRevisionInspection(
  data: unknown,
  intent: ReviewRequestedIntent,
): { readonly status: ReviewRequestedDispatchRunStatus } {
  if (!isRecord(data) || (data.state !== "open" && data.state !== "closed")) {
    throw new Error("review_requested_revision_inspection_invalid");
  }
  return {
    status: pullRequestShowsRevision(data, intent)
      ? ReviewRequestedDispatchRunStatus.TerminalCurrentRevision
      : ReviewRequestedDispatchRunStatus.TerminalStaleRevision,
  };
}

function pullRequestRevisionMatches(
  data: unknown,
  intent: ReviewRequestedIntent,
): boolean {
  if (
    !isRecord(data) ||
    !isRecord(data.head) ||
    !isRecord(data.base) ||
    typeof data.head.sha !== "string" ||
    typeof data.base.sha !== "string" ||
    !/^[a-f0-9]{40}$/i.test(data.head.sha) ||
    !/^[a-f0-9]{40}$/i.test(data.base.sha)
  ) {
    throw new Error("review_requested_revision_inspection_invalid");
  }
  return (
    data.head.sha.toLowerCase() === intent.revision.headSha.toLowerCase() &&
    data.base.sha.toLowerCase() === intent.revision.baseSha.toLowerCase()
  );
}

/** An open pull request whose head and base still equal the request. */
function pullRequestShowsRevision(
  data: unknown,
  intent: ReviewRequestedIntent,
): boolean {
  return (
    pullRequestRevisionMatches(data, intent) &&
    isRecord(data) &&
    data.state === "open"
  );
}

/**
 * Runner facts of every job of the exact attempt. A job list that is empty,
 * paged, or names another run or attempt is not proof and throws. A job that
 * waits for an environment approval is not queued for a runner.
 */
function parseRunnerJobs(
  data: unknown,
  runId: string,
  attempt: string,
): { readonly neverStarted: boolean; readonly allQueued: boolean } {
  if (
    !isRecord(data) ||
    !Array.isArray(data.jobs) ||
    data.jobs.length === 0 ||
    data.total_count !== data.jobs.length
  ) {
    throw new Error("review_requested_runner_inspection_invalid");
  }
  let neverStarted = true;
  let allQueued = true;
  for (const job of data.jobs) {
    if (
      !isRecord(job) ||
      String(job.run_id) !== runId ||
      String(job.run_attempt) !== attempt ||
      typeof job.status !== "string" ||
      !Array.isArray(job.steps)
    ) {
      throw new Error("review_requested_runner_inspection_invalid");
    }
    const runnerAssigned =
      (job.runner_id !== null && job.runner_id !== 0) ||
      (job.runner_name !== null && job.runner_name !== "") ||
      job.steps.some((step) => !isRecord(step) || step.started_at != null);
    if (runnerAssigned) neverStarted = false;
    if (job.status !== "queued") allQueued = false;
  }
  return { neverStarted, allQueued };
}

function installationId(value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error("review_requested_installation_id_invalid");
  }
  return parsed;
}

function requiredRunIdentity(value: string | null, error: string): string {
  if (!value || !/^[1-9][0-9]*$/.test(value)) throw new Error(error);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requestStatus(error: unknown): number | null {
  if (!isRecord(error) || typeof error.status !== "number") return null;
  return error.status;
}
