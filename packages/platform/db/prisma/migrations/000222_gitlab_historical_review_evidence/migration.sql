BEGIN;

-- Migration first: keep rr_gitlab_review_evidence for older web instances.
-- A bounded read projection: the web role never receives execution, runtime
-- snapshot, artifact or publication-ledger table access.
CREATE FUNCTION public.rr_gitlab_review_evidence_v2(p_workspace_id text, p_repository_ids text[])
RETURNS TABLE (
  repository_id text, merge_request_number integer, confirmed_at timestamp without time zone,
  configuration_source text, configuration_version integer, workspace_configuration_version integer,
  repository_configuration_version integer, effective_policy_digest text,
  latest_execution_state text, latest_completion_state text, latest_run_at timestamp without time zone,
  success_is_current_generation boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
  SELECT r."id", success."pullRequestNumber", success."confirmedAt",
    success.snapshot ->> 'configurationSource',
    (success.snapshot ->> 'configurationVersion')::integer,
    (success.snapshot ->> 'workspaceConfigurationVersion')::integer,
    (success.snapshot ->> 'repositoryConfigurationVersion')::integer,
    success.snapshot ->> 'effectivePolicyDigest',
    latest."state"::text, latest."completionState"::text, latest."updatedAt",
    (success."isCurrentGeneration" IS TRUE AND success."executionId" = latest."executionId"
      AND latest."sameCreatedAtCount" = 1) IS TRUE
  FROM public."RepositoryConnection" r
  JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
    AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
    AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = r."sourceBaseUrl"
    AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
  LEFT JOIN LATERAL (
    SELECT e."executionId", e."pullRequestNumber", c."updatedAt" AS "confirmedAt", a."runtimeSnapshotCanonicalJson"::jsonb AS snapshot,
      (e."supersededByExecutionId" IS NULL AND EXISTS (
        SELECT 1 FROM public."ReviewExecutionStreamV2" stream
        WHERE stream."workspaceId" = e."workspaceId"
          AND stream."repositoryConnectionId" = e."repositoryConnectionId"
          AND stream."scmRepositoryIdentityId" = e."scmRepositoryIdentityId"
          AND stream."pullRequestNumber" = e."pullRequestNumber"
          AND stream."lastAllocatedGeneration" = e."generation"
          AND stream."currentHeadSha" = e."headSha"
          AND stream."currentReviewRevisionHash" = e."reviewRevisionHash"
      )) AS "isCurrentGeneration"
    FROM public."ReviewExecutionV2" e
    JOIN public."ReviewCompletionProcess" c ON c."executionId" = e."executionId"
      AND c."state"::text = 'completed' AND c."finalizedArtifactId" = e."finalizedArtifactId"
    JOIN public."ReviewPublicationAttemptV2" p ON p."publicationAttemptId" = c."publicationAttemptId"
      AND p."executionId" = e."executionId" AND p."workspaceId" = e."workspaceId"
      AND p."repositoryConnectionId" = e."repositoryConnectionId" AND p."scmRepositoryIdentityId" = e."scmRepositoryIdentityId"
      AND p."pullRequestNumber" = e."pullRequestNumber" AND p."generation" = e."generation"
      AND p."reviewedHeadSha" = e."headSha" AND p."reviewRevisionHash" = e."reviewRevisionHash"
      AND p."authorizationId" = e."authorizationId" AND p."state"::text = 'terminal' AND p."terminalOutcome"::text = 'succeeded'
    JOIN public."ReviewRunAuthorization" a ON a."authorizationId" = e."authorizationId"
      AND a."workspaceId" = e."workspaceId" AND a."repositoryConnectionId" = e."repositoryConnectionId"
      AND a."scmRepositoryIdentityId" = e."scmRepositoryIdentityId" AND a."pullRequestNumber" = e."pullRequestNumber"
      AND a."headSha" = e."headSha" AND a."reviewRevisionHash" = e."reviewRevisionHash"
    WHERE e."workspaceId" = r."workspaceId" AND e."repositoryConnectionId" = r."id"
      AND e."scmRepositoryIdentityId" = s."scmRepositoryIdentityId" AND e."state"::text = 'completed'
      AND e."createdAt" >= s."boundAt"
    ORDER BY c."updatedAt" DESC, e."executionId" DESC LIMIT 1
  ) success ON true
  LEFT JOIN LATERAL (
    -- The ID orders equal timestamps only for display; it does not prove
    -- which execution is newer, so a tie must never verify a success.
    SELECT e."executionId", e."state", c."state" AS "completionState", e."updatedAt",
      count(*) OVER (PARTITION BY e."createdAt") AS "sameCreatedAtCount"
    FROM public."ReviewExecutionV2" e
    LEFT JOIN public."ReviewCompletionProcess" c ON c."executionId" = e."executionId"
    WHERE e."workspaceId" = r."workspaceId" AND e."repositoryConnectionId" = r."id"
      AND e."scmRepositoryIdentityId" = s."scmRepositoryIdentityId" AND e."createdAt" >= s."boundAt"
    ORDER BY e."createdAt" DESC, e."executionId" DESC LIMIT 1
  ) latest ON true
  WHERE r."workspaceId" = p_workspace_id AND r."provider"::text = 'gitlab'
    AND r."id" = ANY(p_repository_ids) AND cardinality(p_repository_ids) <= 5000;
$function$;

REVOKE ALL ON FUNCTION public.rr_gitlab_review_evidence_v2(text,text[]) FROM PUBLIC;
DO $acl$
BEGIN
  IF pg_catalog.to_regrole('reviewrouter_web') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.rr_gitlab_review_evidence_v2(text,text[]) TO reviewrouter_web;
  END IF;
END
$acl$;
COMMIT;
