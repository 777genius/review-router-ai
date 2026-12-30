import { createHash } from "node:crypto";
import {
  lifecycleVerificationContract,
  redactSensitiveText,
} from "@reviewrouter/shared";
import type { RegisterReviewExecutionV2RoutesDependencies } from "@reviewrouter/features-action-control-plane/v2";
import { canonicalJson } from "@reviewrouter/features-review-run-control";
import { RelatedTargetContextIssueStatus } from "@reviewrouter/protocol-review-action-v2";
import {
  parseRelatedTargetContextV1,
  relatedTargetContextHashV1,
} from "../review-action-v2-related-target-context";
import type { createGitLabRelatedTargetContextIssuer } from "./gitlab-related-target-context-issuer";

/** Only a caller that has enabled the verified issuer may register this handler. */
export function createGitLabRelatedTargetContextHandler(
  issuer: ReturnType<typeof createGitLabRelatedTargetContextIssuer>,
): NonNullable<
  RegisterReviewExecutionV2RoutesDependencies["issueRelatedTargetContext"]
> {
  return {
    capabilityEnabled: true,
    async execute(request) {
      const issued = await issuer({
        bearer: request.authorizationToken,
        executionId: request.executionId,
        workSlotId: request.workSlotId,
        signal: AbortSignal.timeout(10_000),
      });
      const context = parseRelatedTargetContextV1(issued.canonicalContext);
      if (
        issued.executionId !== request.executionId ||
        issued.workSlotId !== request.workSlotId ||
        context.reviewedHeadSha !== issued.reviewedHeadSha ||
        context.reviewRevisionHash !== issued.reviewRevisionHash ||
        relatedTargetContextHashV1(issued.canonicalContext) !==
          issued.contextHash ||
        !/^[a-f0-9]{64}$/.test(issued.assignmentHash) ||
        issued.targets.length !== context.targets.length ||
        Buffer.byteLength(canonicalJson(issued.targets), "utf8") > 4_000 ||
        issued.targets.some((target, index) => {
          const witness = context.targets[index];
          if (
            !witness ||
            Object.keys(target).sort().join(",") !==
              "fingerprint,line,message,parentUpdatedAt,path,targetId,threadStateHash,title" ||
            target.targetId !== witness.targetId ||
            target.path !== witness.currentPath ||
            target.line !== witness.originalLine ||
            target.fingerprint !== witness.fingerprint ||
            target.threadStateHash !== witness.commentStateHash ||
            target.parentUpdatedAt !== witness.parentUpdatedAt ||
            target.title.length > 512 ||
            target.message.length > 1_200 ||
            [target.path, target.title, target.message].some(
              (value) => redactSensitiveText(value) !== value,
            )
          )
            return true;
          const claim = canonicalJson({
            title: target.title,
            message: target.message,
            diffHunk: null,
          });
          return (
            createHash("sha256")
              .update(
                lifecycleVerificationContract.executor + ":claim\0" + claim,
                "utf8",
              )
              .digest("hex") !== witness.claimHash
          );
        })
      ) {
        throw new Error("gitlab_related_context_response_invalid");
      }
      return {
        statusCode: 200,
        result: {
          status: RelatedTargetContextIssueStatus.Issued,
          executionId: issued.executionId,
          workSlotId: issued.workSlotId,
          reviewedHeadSha: issued.reviewedHeadSha,
          reviewRevisionHash: issued.reviewRevisionHash,
          assignmentHash: issued.assignmentHash,
          contextCanonicalJson: issued.canonicalContext,
          contextHash: issued.contextHash,
          targetsCanonicalJson: canonicalJson(issued.targets),
        },
      };
    },
  };
}
