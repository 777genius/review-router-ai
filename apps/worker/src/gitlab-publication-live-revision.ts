import { createHash } from "node:crypto";
import {
  canonicalReviewPublicationJson,
  ReviewV2ScmProvider,
  type ReviewV2ScmLiveRevisionPort,
  type ReviewPublicationPermitIdentity,
} from "@reviewrouter/features-review-publishing/v2";
import type { GitLabPublicationLifecycleAuthority } from "./gitlab-publication-lifecycle-authority";

/** Read the current GitLab revision using the existing fenced server OAuth lease. */
export class GitLabPublicationLiveRevision implements ReviewV2ScmLiveRevisionPort {
  readonly provider = ReviewV2ScmProvider.GitLab;
  constructor(
    private readonly authority: Pick<
      GitLabPublicationLifecycleAuthority,
      "open"
    >,
  ) {}

  async readLiveRevision(permit: ReviewPublicationPermitIdentity) {
    const scope = {
      workspaceId: permit.workspaceId,
      repositoryConnectionId: permit.repositoryConnectionId,
      scmRepositoryIdentityId: permit.scmRepositoryIdentityId,
      pullRequestNumber: permit.pullRequestNumber,
    };
    const target = await this.authority.open(scope);
    const revision = await target.readCurrentRevision();
    const facts = {
      ...scope,
      baseSha: revision.targetSha,
      mergeBaseSha: revision.mergeBaseSha,
      headSha: revision.headSha,
    };
    return {
      baseSha: facts.baseSha,
      mergeBaseSha: facts.mergeBaseSha,
      headSha: facts.headSha,
      reviewRevisionHash: createHash("sha256")
        .update(canonicalReviewPublicationJson(facts), "utf8")
        .digest("hex"),
    };
  }
}
