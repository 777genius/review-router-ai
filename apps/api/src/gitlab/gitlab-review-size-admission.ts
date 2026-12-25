import {
  GitLabReviewDiffFacts,
  type ProtectedGitLabReviewAdmissionDependencies,
  type ProtectedGitLabReviewAdmissionInput,
} from "@reviewrouter/features-gitlab-integration";
import { decidePullRequestReviewAdmission } from "@reviewrouter/features-codex-oauth-rotating";
import {
  ReviewRequestAdmissionState,
  ReviewRequestedIntentState,
  ReviewRequestedTransitionStatus,
  type ReviewRequestedIntent,
  type ReviewRequestedIntentCommandPort,
  type ReviewRequestedIntentQueryPort,
} from "@reviewrouter/features-review-executions";
import type { ScmRepositoryIdentityQueryPort } from "@reviewrouter/features-review-run-control";
import {
  admissionDecisionHash,
  hostedReviewSizePolicySnapshotId,
  sumChangedLines,
} from "../hosted-review-prelease-gate";
import { resolveGitLabReviewRunFacts } from "./gitlab-review-run-facts";
import type { GitLabApiInstances } from "./gitlab-api-instances";

/** Apply the existing review-size decision to a verified GitLab protected run. */
export class GitLabReviewSizeAdmission {
  private readonly policySnapshotId: string;
  constructor(
    private readonly dependencies: ProtectedGitLabReviewAdmissionDependencies & {
      readonly identities: Pick<
        ScmRepositoryIdentityQueryPort,
        "findScmRepositoryIdentityByExternalIdentity"
      >;
      readonly intents: Pick<
        ReviewRequestedIntentQueryPort,
        "findByRepositorySourceRunIdentity"
      >;
      readonly commands: Pick<
        ReviewRequestedIntentCommandPort,
        "recordAdmissionDecision"
      >;
      readonly credentials: {
        read(input: {
          requestId: string;
          accountId: string;
          sourceBaseUrl: string;
        }): Promise<string>;
      };
      readonly maxChangedLines: number;
      readonly instances: Pick<GitLabApiInstances, "instance">;
    },
  ) {
    this.policySnapshotId = hostedReviewSizePolicySnapshotId(
      dependencies.maxChangedLines,
    );
  }

  async evaluate(input: ProtectedGitLabReviewAdmissionInput) {
    const d = this.dependencies;
    const facts = await resolveGitLabReviewRunFacts(input, d);
    const identity = {
      repositoryConnectionId: facts.repositoryConnectionId,
      sourceRunId: facts.sourceRunId,
      sourceRunAttempt: facts.sourceRunAttempt,
    };
    const intent = await d.intents.findByRepositorySourceRunIdentity(identity);
    assertMatchingIntent(intent, facts);
    if (intent.state === ReviewRequestedIntentState.Dispatched) {
      if (
        intent.admission.state !== ReviewRequestAdmissionState.Admitted ||
        !intent.authorizationId
      )
        throw new Error("gitlab_review_admission_unavailable");
      return {
        status: "admitted" as const,
        decisionHash: intent.admission.decisionHash,
      };
    }
    if (intent.admission.state !== ReviewRequestAdmissionState.NotEvaluated) {
      if (intent.admission.state !== ReviewRequestAdmissionState.Admitted)
        throw new Error("gitlab_review_admission_unavailable");
      const restored = await d.commands.recordAdmissionDecision({
        requestId: intent.requestId,
        expectedVersion: intent.version,
        changedLines: intent.admission.changedLines,
        maxChangedLines: intent.admission.maxChangedLines,
        policySnapshotId: intent.admission.policySnapshotId,
        decisionHash: intent.admission.decisionHash,
        verdict: ReviewRequestAdmissionState.Admitted,
        now: d.clock.now(),
      });
      if (
        (restored.status !== ReviewRequestedTransitionStatus.Applied &&
          restored.status !== ReviewRequestedTransitionStatus.Restored) ||
        restored.intent?.admission.state !==
          ReviewRequestAdmissionState.Admitted ||
        restored.intent.admission.decisionHash !== intent.admission.decisionHash
      )
        throw new Error("gitlab_review_admission_changed");
      return {
        status: "admitted" as const,
        decisionHash: intent.admission.decisionHash,
      };
    }
    const token = await d.credentials.read({
      requestId: facts.requestId,
      accountId: facts.publisherAccountId,
      sourceBaseUrl: facts.sourceBaseUrl,
    });
    const diff = await new GitLabReviewDiffFacts(
      token,
      d.instances.instance(facts.sourceBaseUrl),
    ).resolve({
      projectId: facts.projectId,
      mergeRequestIid: String(facts.pullRequestNumber),
      headSha: facts.headSha,
      targetBranch: facts.targetBranch,
      targetSha: facts.baseSha,
      mergeBaseSha: facts.mergeBaseSha,
    });
    const after = await resolveGitLabReviewRunFacts(input, d);
    if (JSON.stringify(facts) !== JSON.stringify(after))
      throw new Error("gitlab_review_admission_changed");
    const changedLines = sumChangedLines(diff.additions, diff.deletions);
    const policy = decidePullRequestReviewAdmission({
      changedLines,
      maxChangedLines: d.maxChangedLines,
    });
    if (
      policy.status === "skipped" &&
      policy.reason !== "max_changed_lines_exceeded"
    )
      throw new Error("gitlab_review_admission_unavailable");
    const verdict =
      policy.status === "admitted"
        ? ReviewRequestAdmissionState.Admitted
        : ReviewRequestAdmissionState.Rejected;
    const decisionHash = admissionDecisionHash({
      intent,
      changedLines,
      maxChangedLines: d.maxChangedLines,
      policySnapshotId: this.policySnapshotId,
      verdict,
    });
    const result = await d.commands.recordAdmissionDecision({
      requestId: intent.requestId,
      expectedVersion: intent.version,
      changedLines,
      maxChangedLines: d.maxChangedLines,
      policySnapshotId: this.policySnapshotId,
      decisionHash,
      verdict,
      now: d.clock.now(),
    });
    if (
      (result.status !== ReviewRequestedTransitionStatus.Applied &&
        result.status !== ReviewRequestedTransitionStatus.Restored) ||
      !result.intent ||
      result.intent.admission.state !== verdict ||
      result.intent.admission.decisionHash !== decisionHash
    )
      throw new Error("gitlab_review_admission_changed");
    return verdict === ReviewRequestAdmissionState.Admitted
      ? { status: "admitted" as const, decisionHash }
      : {
          status: "skipped" as const,
          reason: "max_changed_lines_exceeded" as const,
          changedLines,
          maxChangedLines: d.maxChangedLines,
          decisionHash,
        };
  }
}

function assertMatchingIntent(
  intent: ReviewRequestedIntent | null,
  facts: Awaited<ReturnType<typeof resolveGitLabReviewRunFacts>>,
): asserts intent is ReviewRequestedIntent {
  if (
    !intent ||
    (intent.state !== ReviewRequestedIntentState.AwaitingAuthorization &&
      intent.state !== ReviewRequestedIntentState.Dispatched) ||
    (intent.state === ReviewRequestedIntentState.AwaitingAuthorization &&
      (intent.authorizationId !== null || intent.executionId !== null)) ||
    intent.supersededByRequestId !== null ||
    intent.requestId !== facts.requestId ||
    intent.workspaceId !== facts.workspaceId ||
    intent.repositoryConnectionId !== facts.repositoryConnectionId ||
    intent.scmRepositoryIdentityId !== facts.scmRepositoryIdentityId ||
    intent.pullRequestNumber !== facts.pullRequestNumber ||
    intent.sourceRunId !== facts.sourceRunId ||
    intent.sourceRunAttempt !== facts.sourceRunAttempt ||
    intent.revision.headSha !== facts.headSha ||
    intent.revision.baseSha !== facts.baseSha ||
    intent.revision.mergeBaseSha !== facts.mergeBaseSha ||
    intent.revision.reviewRevisionHash !== facts.reviewRevisionHash
  )
    throw new Error("gitlab_review_admission_unavailable");
}
