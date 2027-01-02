BEGIN;

-- The application supplies a signed-in user and separately checks live MR
-- access with that user's grant. This function is not a substitute for that
-- network check; it projects only a bounded, bound local source record.
CREATE FUNCTION public.rr_gitlab_saved_observation_read(
  p_user text, p_workspace text, p_repository text, p_execution text
) RETURNS TABLE (
  source_base_url text, project_id text, merge_request_number integer,
  execution_id text, head_sha text, binding_version integer, authorization_id text,
  authorization_revision integer, observations jsonb
) LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  WITH candidate AS (
    SELECT e.*, r."sourceBaseUrl", r."externalRepositoryId", s."version" AS binding_version,
      g."id" AS grant_id, g."revision" AS grant_revision,
      count(*) OVER (PARTITION BY e."createdAt") AS tie_count
    FROM public."RepositoryConnection" r
    JOIN public."Workspace" w ON w."id" = r."workspaceId" AND w."deletionState" = 'active'
    JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
      AND s."provider"::text = 'gitlab' AND s."currentWorkspaceId" = r."workspaceId"
      AND s."currentRepositoryConnectionId" = r."id" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
      AND s."normalizedSourceBaseUrl" = r."sourceBaseUrl" AND s."externalRepositoryId" = r."externalRepositoryId"
    JOIN public."GitLabUserAuthorization" g ON g."userId" = p_user AND g."sourceBaseUrl" = r."sourceBaseUrl"
      AND g."status" IN ('active', 'refreshing') AND g."scope" IN ('api', 'read_api')
    JOIN public."ReviewExecutionV2" e ON e."workspaceId" = r."workspaceId" AND e."repositoryConnectionId" = r."id"
      AND e."scmRepositoryIdentityId" = s."scmRepositoryIdentityId" AND e."createdAt" >= s."boundAt"
    WHERE r."workspaceId" = p_workspace AND r."id" = p_repository AND r."provider"::text = 'gitlab'
      AND r."selected" AND NOT r."archived" AND r."retiredAt" IS NULL
      AND (w."personalOwnerUserId" = p_user OR EXISTS (
        SELECT 1 FROM public."WorkspaceMember" member
        WHERE member."workspaceId" = w."id" AND member."userId" = p_user
      ) OR EXISTS (
        SELECT 1 FROM public."RepositoryPermissionCache" permission
        WHERE permission."userId" = p_user AND permission."repositoryId" = r."id"
          AND permission."canManage" AND permission."githubInstallationId" IS NULL
          AND permission."authorizationRevision" = g."revision"
          AND permission."expiresAt" > pg_catalog.clock_timestamp()
      ))
  ), latest AS (
    SELECT * FROM candidate ORDER BY "createdAt" DESC, "executionId" DESC LIMIT 1
  )
  SELECT latest."sourceBaseUrl"::text, latest."externalRepositoryId"::text,
    latest."pullRequestNumber", latest."executionId", latest."headSha", latest.binding_version,
    latest.grant_id, latest.grant_revision,
    CASE WHEN p_execution IS NULL THEN NULL ELSE evidence.payload END
  FROM latest
  LEFT JOIN LATERAL (
    -- Never silently expose only the supported subset of a multi-reviewer
    -- execution: an unattached, adopted, expired or malformed discovery slot
    -- makes the whole projection unavailable.
    SELECT CASE WHEN count(*) BETWEEN 1 AND 16 AND sum(o."byteCount") <= 1048576
      AND count(*) = (SELECT count(*) FROM public."ReviewExecutionWorkSlotV2" all_slots
        WHERE all_slots."executionId" = latest."executionId"
          AND all_slots."taskKind"::text = 'finding_discovery')
      THEN jsonb_agg(jsonb_build_object('payload', o."payloadJson", 'hash', o."payloadHash", 'bytes', o."byteCount") ORDER BY o."sourceWorkSlotId", o."observationId")
      ELSE NULL END AS payload
    FROM public."ReviewEvidenceObservation" o
    JOIN public."ReviewExecutionWorkSlotV2" slot ON slot."executionId" = latest."executionId"
      AND slot."workSlotId" = o."sourceWorkSlotId" AND slot."state"::text = 'satisfied' AND slot."taskKind"::text = 'finding_discovery'
      AND slot."providerKind" = o."providerKind" AND slot."providerVoteIdentityHash" = o."providerVoteIdentityHash"
    -- A bare observation and lease are not evidence of acceptance. Until an
    -- independently persisted acceptance proof exists, unattached results
    -- are unavailable even if their payload was stored.
    JOIN public."ReviewExecutionObservationRefV2" ref ON ref."observationRefId" = slot."acceptedObservationRefId"
      AND ref."executionId" = latest."executionId" AND ref."workSlotId" = slot."workSlotId"
      AND ref."observationId" = o."observationId" AND ref."attachmentKind"::text = 'fresh_lease'
      AND ref."reuseSafetyDecisionHash" IS NULL
      AND ref."sourceExecutionId" = o."sourceExecutionId" AND ref."sourceLeaseId" = o."sourceLeaseId"
      AND ref."sourceFencingToken" = o."sourceFencingToken" AND ref."providerInvocationKey" = o."providerInvocationKey"
      AND ref."providerVoteIdentityHash" = o."providerVoteIdentityHash" AND ref."payloadHash" = o."payloadHash"
      AND ref."byteCount" = o."byteCount" AND ref."findingCount" = o."findingCount"
    JOIN public."ReviewInvocationLeaseV2" lease ON lease."leaseId" = o."sourceLeaseId"
      AND lease."purpose"::text = 'provider_execution' AND lease."state"::text = 'released' AND lease."fencingToken" = o."sourceFencingToken" AND lease."attemptId" = o."attemptId"
      AND lease."preparedManifestKey" = o."manifestKey" AND lease."providerInvocationKey" = o."providerInvocationKey"
      AND lease."providerVoteIdentityHash" = o."providerVoteIdentityHash" AND lease."executionId" = latest."executionId"
      AND lease."executionGeneration" = latest."generation" AND lease."workSlotId" = slot."workSlotId"
      AND lease."authorizationId" = latest."authorizationId" AND lease."producerReleaseId" = latest."producerReleaseId"
      AND lease."workspaceId" = latest."workspaceId" AND lease."repositoryConnectionId" = latest."repositoryConnectionId"
      AND lease."scmRepositoryIdentityId" = latest."scmRepositoryIdentityId" AND lease."pullRequestNumber" = latest."pullRequestNumber"
      AND lease."reviewRevisionHash" = latest."reviewRevisionHash" AND lease."mutationEpoch" = latest."mutationEpoch"
    WHERE p_execution IS NOT NULL AND o."sourceExecutionId" = latest."executionId"
      AND o."sourceAuthorizationId" = latest."authorizationId" AND o."producerReleaseId" = latest."producerReleaseId"
      AND o."workspaceId" = latest."workspaceId" AND o."repositoryConnectionId" = latest."repositoryConnectionId"
      AND o."scmRepositoryIdentityId" = latest."scmRepositoryIdentityId" AND o."pullRequestNumber" = latest."pullRequestNumber"
      AND o."sourceBaseSha" = latest."baseSha" AND o."sourceMergeBaseSha" = latest."mergeBaseSha"
      AND o."sourceRunId" = latest."sourceRunId" AND o."sourceRunAttempt" = latest."sourceRunAttempt"
      AND o."sourceHeadSha" = latest."headSha" AND o."sourceReviewRevisionHash" = latest."reviewRevisionHash"
      AND o."sourcePlanHash" = latest."planHash" AND 'finding_discovery'::public."ReviewTaskKindV2" = ANY(o."taskKindSet")
      AND o."retainUntil" > pg_catalog.clock_timestamp() AND o."byteCount" BETWEEN 1 AND 524288
  ) evidence ON true
  WHERE latest.tie_count = 1 AND latest."state"::text IN ('completed', 'partial', 'failed', 'superseded')
    AND latest."retainUntil" > pg_catalog.clock_timestamp()
    AND (p_execution IS NULL OR p_execution = latest."executionId");
$function$;

REVOKE ALL ON FUNCTION public.rr_gitlab_saved_observation_read(text,text,text,text) FROM PUBLIC;
DO $acl$
BEGIN
  IF pg_catalog.to_regrole('reviewrouter_web') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.rr_gitlab_saved_observation_read(text,text,text,text) TO reviewrouter_web;
  END IF;
END
$acl$;
COMMIT;
