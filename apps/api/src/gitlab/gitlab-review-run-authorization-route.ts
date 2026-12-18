import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  canonicalJson,
  canonicalReviewProtocolLimits,
} from "@reviewrouter/features-review-run-control";
import {
  reviewActionV2PublishedProtocolVersion,
  reviewActionV2PublishedSchemaDigest,
} from "@reviewrouter/protocol-review-action-v2";
import type { GitLabReviewRunAuthorization } from "./gitlab-review-run-authorization";

const body = z.strictObject({
  idToken: z.string().min(1).max(16_384),
  jobToken: z.string().min(1).max(4_096),
  requestId: z.string().min(1).max(128),
  mergeRequestIid: z.string().regex(/^[1-9][0-9]{0,15}$/u),
  headSha: z.string().regex(/^[a-f0-9]{40}$/u),
  targetBranch: z
    .string()
    .min(1)
    .max(255)
    .regex(/^[^\u0000-\u0020\u007f]+$/u),
  targetSha: z.string().regex(/^[a-f0-9]{40}$/u),
  mergeBaseSha: z.string().regex(/^[a-f0-9]{40}$/u),
});
const renewalBody = body.extend({
  authorizationId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u),
  authorizationToken: z.string().regex(/^[A-Za-z0-9._~-]{1,16377}$/u),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u),
  renewalRequestId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u),
  requestedTtlMs: z.number().int().min(1).max(21_600_000),
});

/** Exchange a verified protected job for a narrowly scoped review-run token. */
export async function registerGitLabReviewRunAuthorizationRoute(
  app: FastifyInstance,
  dependencies: {
    readonly service: Pick<GitLabReviewRunAuthorization, "authorize" | "renew">;
    readonly audience: string;
  },
) {
  app.post(
    "/api/gitlab/action/v1/review-run/authorize",
    { bodyLimit: 24_576 },
    async (request, reply) => {
      reply.header("cache-control", "no-store");
      const parsed = body.safeParse(request.body);
      if (!parsed.success)
        return reply.code(400).send({ error: { code: "invalid_request" } });
      try {
        const result = await dependencies.service.authorize({
          ...parsed.data,
          audience: dependencies.audience,
        });
        if (result.status === "skipped")
          return reply
            .code(422)
            .send({ error: { code: "gitlab_review_size_exceeded" } });
        const a = result.authorization;
        return reply.code(result.status === "authorized" ? 201 : 200).send({
          protocolVersion: reviewActionV2PublishedProtocolVersion,
          schemaDigest: reviewActionV2PublishedSchemaDigest,
          result: {
            status: result.status,
            authorizationId: a.authorizationId,
            authorizationToken: result.token.token,
            producerReleaseId: a.producerReleaseId,
            protocolLimitsProfileId: a.protocolLimitsProfileId,
            operationalSloProfileId: a.operationalSloProfileId,
            mutationEpoch: a.mutationEpoch.toString(10),
            expiresAt: a.expiresAt.toISOString(),
            authorizationFactsCanonicalJson: canonicalJson({
              workspaceId: a.workspaceId,
              repositoryConnectionId: a.repositoryConnectionId,
              scmRepositoryIdentityId: a.scmRepositoryIdentityId,
              pullRequestNumber: a.pullRequestNumber,
              sourceRunId: a.sourceRunId,
              sourceRunAttempt: a.sourceRunAttempt,
              workflowIdentityHash: a.workflowIdentityHash,
              baseSha: a.baseSha,
              mergeBaseSha: a.mergeBaseSha,
              headSha: a.headSha,
              reviewRevisionHash: a.reviewRevisionHash,
              trustDomain: a.trustDomain,
              producerReleaseId: a.producerReleaseId,
              selectedProtocolVersion: a.selectedProtocolVersion,
              schemaDigest: a.schemaDigest,
              providerVoteLanes: a.providerVoteLanes,
            }),
            protocolLimitsCanonicalJson: canonicalReviewProtocolLimits(
              result.protocolLimits!,
            ),
          },
        });
      } catch {
        // No upstream diagnostic may disclose OIDC, job or publisher credentials.
        return reply
          .code(403)
          .send({ error: { code: "gitlab_review_authorization_unavailable" } });
      }
    },
  );
  app.post(
    "/api/gitlab/action/v1/review-run/renew",
    { bodyLimit: 45_056 },
    async (request, reply) => {
      reply.header("cache-control", "no-store");
      const parsed = renewalBody.safeParse(request.body);
      if (!parsed.success)
        return reply.code(400).send({ error: { code: "invalid_request" } });
      try {
        const result = await dependencies.service.renew({
          ...parsed.data,
          audience: dependencies.audience,
        });
        return reply.code(200).send({
          protocolVersion: reviewActionV2PublishedProtocolVersion,
          schemaDigest: reviewActionV2PublishedSchemaDigest,
          serverTime: new Date().toISOString(),
          result: {
            status: result.status,
            authorizationId: result.authorization.authorizationId,
            authorizationToken: result.token.token,
            mutationEpoch: result.authorization.mutationEpoch.toString(10),
            expiresAt: result.authorization.expiresAt.toISOString(),
          },
        });
      } catch {
        return reply
          .code(403)
          .send({ error: { code: "gitlab_review_authorization_unavailable" } });
      }
    },
  );
}
