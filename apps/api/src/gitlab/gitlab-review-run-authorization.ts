import { createHash } from "node:crypto";
import {
  ReviewRequestAdmissionState,
  ReviewRequestedIntentState,
  type ReviewRequestedIntent,
  type ReviewRequestedIntentQueryPort,
} from "@reviewrouter/features-review-executions";
import {
  ReviewRunAuthorizationUseCaseStatus,
  ReviewTrustDomain,
  canonicalJson,
  canonicalReviewProtocolLimits,
  type ManageReviewRunAuthorizations,
  type ProviderVoteLane,
} from "@reviewrouter/features-review-run-control";
import {
  reviewActionV2PublishedProtocolVersion,
  reviewActionV2PublishedSchemaDigest,
} from "@reviewrouter/protocol-review-action-v2";
import { reviewActionV2AbsoluteProtocolMaxima } from "../review-action-v2-protocol-policy";
import { resolveGitLabReviewRunFacts } from "./gitlab-review-run-facts";
import type { GitLabReviewSizeAdmission } from "./gitlab-review-size-admission";
import type { GitLabRuntimeReleaseResolver } from "./gitlab-runtime-release";

/** Reuse the existing run authority for a protected GitLab job. */
export class GitLabReviewRunAuthorization {
  constructor(
    private readonly dependencies: {
      readonly facts: Parameters<typeof resolveGitLabReviewRunFacts>[1];
      readonly admission: Pick<GitLabReviewSizeAdmission, "evaluate">;
      readonly intents: Pick<
        ReviewRequestedIntentQueryPort,
        "findByRepositorySourceRunIdentity"
      >;
      readonly releases: Pick<GitLabRuntimeReleaseResolver, "resolve">;
      readonly authorizations: Pick<
        ManageReviewRunAuthorizations,
        "authorizeReviewRun"
      >;
      readonly providerVoteLanes: readonly ProviderVoteLane[];
      readonly authorizationTtlMs: number;
      readonly maxAuthorizationLifetimeMs: number;
    },
  ) {}

  async authorize(input: Parameters<typeof resolveGitLabReviewRunFacts>[0]) {
    const d = this.dependencies;
    const admission = await d.admission.evaluate(input);
    if (admission.status === "skipped") return admission;
    const facts = await resolveGitLabReviewRunFacts(input, d.facts);
    const lookup = {
      repositoryConnectionId: facts.repositoryConnectionId,
      sourceRunId: facts.sourceRunId,
      sourceRunAttempt: facts.sourceRunAttempt,
    };
    const intent = await d.intents.findByRepositorySourceRunIdentity(lookup);
    assertIntent(intent, facts, admission.decisionHash);
    const release = await d.releases.resolve(facts.runtimeImage);
    const before = await resolveGitLabReviewRunFacts(input, d.facts);
    if (canonicalJson(facts) !== canonicalJson(before))
      throw new Error("gitlab_review_authorization_changed");
    assertIntent(
      await d.intents.findByRepositorySourceRunIdentity(lookup),
      facts,
      admission.decisionHash,
    );
    const identity = {
      workspaceId: facts.workspaceId,
      repositoryConnectionId: facts.repositoryConnectionId,
      scmRepositoryIdentityId: facts.scmRepositoryIdentityId,
      pullRequestNumber: facts.pullRequestNumber,
      sourceRunId: facts.sourceRunId,
      sourceRunAttempt: facts.sourceRunAttempt,
      workflowIdentityHash: facts.workflowIdentityHash,
      baseSha: facts.baseSha,
      mergeBaseSha: facts.mergeBaseSha,
      headSha: facts.headSha,
      reviewRevisionHash: facts.reviewRevisionHash,
      trustDomain: ReviewTrustDomain.TrustedManaged,
    } as const;
    const outcome = await d.authorizations.authorizeReviewRun({
      verifiedIdentity: identity,
      modelTransport: "account_gateway",
      producerReleaseId: release.producerReleaseId,
      protocolOfferHash: digest(
        canonicalJson({
          supportedProtocols: [
            {
              protocolVersion: reviewActionV2PublishedProtocolVersion,
              schemaDigest: reviewActionV2PublishedSchemaDigest,
            },
          ],
        }),
      ),
      oidcReplayKeyHash: digest(`gitlab-protected-job:v1\0${input.idToken}`),
      providerVoteLanes: d.providerVoteLanes,
      authorizationTtlMs: d.authorizationTtlMs,
      maxAuthorizationLifetimeMs: d.maxAuthorizationLifetimeMs,
    });
    if (
      outcome.status !== ReviewRunAuthorizationUseCaseStatus.Authorized &&
      outcome.status !== ReviewRunAuthorizationUseCaseStatus.Restored
    )
      throw new Error("gitlab_review_authorization_denied");
    const authorized = outcome.authorization;
    if (
      Object.entries(identity).some(
        ([key, value]) => Reflect.get(authorized, key) !== value,
      ) ||
      authorized.producerReleaseId !== release.producerReleaseId ||
      authorized.schemaDigest !== reviewActionV2PublishedSchemaDigest ||
      !outcome.token.token ||
      !outcome.protocolLimits ||
      outcome.protocolLimits.protocolLimitsProfileId !==
        authorized.protocolLimitsProfileId ||
      digest(canonicalReviewProtocolLimits(outcome.protocolLimits)) !==
        outcome.protocolLimits.limitsDigest ||
      Object.entries(reviewActionV2AbsoluteProtocolMaxima).some(
        ([key, maximum]) => {
          const value = Reflect.get(outcome.protocolLimits!, key);
          return !Number.isSafeInteger(value) || value <= 0 || value > maximum;
        },
      )
    )
      throw new Error("gitlab_review_authorization_invalid");
    const after = await resolveGitLabReviewRunFacts(input, d.facts);
    if (canonicalJson(facts) !== canonicalJson(after))
      throw new Error("gitlab_review_authorization_changed");
    const current = await d.intents.findByRepositorySourceRunIdentity(lookup);
    assertIntent(current, facts, admission.decisionHash);
    if (
      current.state === ReviewRequestedIntentState.Dispatched &&
      current.authorizationId !== authorized.authorizationId
    )
      throw new Error("gitlab_review_authorization_changed");
    return outcome;
  }
}

function assertIntent(
  intent: ReviewRequestedIntent | null,
  facts: Awaited<ReturnType<typeof resolveGitLabReviewRunFacts>>,
  decisionHash: string,
): asserts intent is ReviewRequestedIntent {
  if (
    !intent ||
    (intent.state !== ReviewRequestedIntentState.AwaitingAuthorization &&
      intent.state !== ReviewRequestedIntentState.Dispatched) ||
    (intent.state === ReviewRequestedIntentState.AwaitingAuthorization &&
      (intent.authorizationId !== null || intent.executionId !== null)) ||
    intent.supersededByRequestId !== null ||
    intent.admission.state !== ReviewRequestAdmissionState.Admitted ||
    intent.admission.decisionHash !== decisionHash ||
    intent.requestId !== facts.requestId ||
    intent.workspaceId !== facts.workspaceId ||
    intent.repositoryConnectionId !== facts.repositoryConnectionId ||
    intent.scmRepositoryIdentityId !== facts.scmRepositoryIdentityId ||
    intent.pullRequestNumber !== facts.pullRequestNumber ||
    intent.sourceRunId !== facts.sourceRunId ||
    intent.sourceRunAttempt !== facts.sourceRunAttempt ||
    intent.revision.baseSha !== facts.baseSha ||
    intent.revision.mergeBaseSha !== facts.mergeBaseSha ||
    intent.revision.headSha !== facts.headSha ||
    intent.revision.reviewRevisionHash !== facts.reviewRevisionHash
  )
    throw new Error("gitlab_review_authorization_changed");
}

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
