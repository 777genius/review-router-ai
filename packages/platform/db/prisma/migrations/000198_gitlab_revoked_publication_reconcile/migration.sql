BEGIN;

-- A review run may be revoked after GitLab accepted a write but before the
-- worker confirmed it (for example, its CI job died). Reconciliation may still
-- read GitLab to settle that write until the operation's effect-report window
-- ends. Every other predicate is unchanged from 000195: mutation still needs an
-- active authorization, an expired one stays denied for both purposes, and the
-- project, connection, claim and publisher credential must still be valid.
CREATE OR REPLACE FUNCTION public.rr_gitlab_publication_credential(
  p_attempt text, p_operation text, p_operation_attempt text,
  p_capability text, p_claim text, p_claim_fence bigint, p_purpose text
)
RETURNS TABLE ("provisioningId" text, "projectId" text, "accountId" text,
  "tokenId" text, "ciphertext" text, "expiresAt" timestamp with time zone)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $gitlab_publication_credential$
BEGIN
  RETURN QUERY SELECT p."id"::text, p."projectId"::text, c."accountId"::text,
    c."tokenId"::text, c."ciphertext"::text, c."expiresAt"
  FROM public."ReviewPublicationAttemptV2" a
  JOIN public."ReviewPublicationClaimTermV2" claim ON claim."claimId" = a."activeClaimId"
    AND claim."publicationAttemptId" = a."publicationAttemptId"
  JOIN public."ReviewPublicationOperationV2" op ON op."publicationAttemptId" = a."publicationAttemptId"
  JOIN public."ReviewPublicationOperationAttemptV2" oa ON oa."publicationAttemptId" = a."publicationAttemptId"
    AND oa."publicationOperationId" = op."publicationOperationId"
  JOIN public."ReviewRequestedIntent" i ON i."executionId" = a."executionId" AND i."authorizationId" = a."authorizationId"
    AND i."workspaceId" = a."workspaceId" AND i."repositoryConnectionId" = a."repositoryConnectionId"
    AND i."scmRepositoryIdentityId" = a."scmRepositoryIdentityId" AND i."pullRequestNumber" = a."pullRequestNumber"
    AND i."headSha" = a."reviewedHeadSha" AND i."reviewRevisionHash" = a."reviewRevisionHash"
  JOIN public."ReviewRunAuthorization" auth ON auth."authorizationId" = a."authorizationId"
    AND auth."workspaceId" = a."workspaceId" AND auth."repositoryConnectionId" = a."repositoryConnectionId"
    AND auth."scmRepositoryIdentityId" = a."scmRepositoryIdentityId" AND auth."pullRequestNumber" = a."pullRequestNumber"
    AND auth."sourceRunId" = i."sourceRunId" AND auth."sourceRunAttempt" = i."sourceRunAttempt"
    AND auth."baseSha" = i."baseSha" AND auth."mergeBaseSha" = i."mergeBaseSha"
    AND auth."headSha" = a."reviewedHeadSha" AND auth."reviewRevisionHash" = a."reviewRevisionHash"
    AND auth."producerReleaseId" = a."producerReleaseId" AND auth."mutationEpoch" = a."permitEpoch"
  JOIN public."GitLabProtectedReviewConfig" cfg ON cfg."requestId" = i."requestId"
  JOIN public."RepositoryConnection" r ON r."id" = a."repositoryConnectionId" AND r."workspaceId" = a."workspaceId"
    AND r."scmRepositoryIdentityId" = a."scmRepositoryIdentityId"
  JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
  JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
    AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
    AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = 'https://gitlab.com'
    AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
  JOIN public."GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId"
  JOIN public."GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
  JOIN public."GitLabProjectPublisherCredential" c ON c."provisioningId" = p."id"
    AND c."accountId" = p."accountId" AND c."tokenId" = p."tokenId"
  JOIN public."ReviewMutationAuthority" authority ON authority."scmRepositoryIdentityId" = a."scmRepositoryIdentityId"
    AND authority."laneKind"::text = 'hosted_reviewrouter_app' AND authority."epoch" = a."permitEpoch"
  WHERE p_purpose IN ('mutate','reconcile_only') AND a."publicationAttemptId" = p_attempt
    AND a."state"::text IN ('publishing','reconciling') AND a."activeClaimId" = p_claim
    AND claim."state"::text = 'active' AND claim."claimId" = p_claim AND claim."fencingToken" = p_claim_fence
    AND claim."expiresAt" > pg_catalog.clock_timestamp()
    AND op."publicationOperationId" = p_operation AND op."targetCommitId" = a."reviewedHeadSha"
    AND op."reviewRevisionHash" = a."reviewRevisionHash"
    AND op."publicationKind"::text IN ('summary','submitted_review','thread_lifecycle','thread_reply')
    AND op."state"::text IN ('in_flight','effect_observed','reconciling','completed')
    AND oa."operationAttemptId" = p_operation_attempt AND oa."operationCapabilityId" = p_capability
    AND oa."effectReportUntil" > pg_catalog.clock_timestamp()
    AND ((p_purpose = 'mutate' AND op."state"::text = 'in_flight' AND oa."state"::text = 'active'
      AND oa."claimId" = p_claim AND oa."claimFencingToken" = p_claim_fence)
      OR (p_purpose = 'reconcile_only' AND oa."state"::text IN ('active','effect_observed','completed','stale')))
    AND (p_purpose = 'reconcile_only' OR (a."publicationNotAfter" > pg_catalog.clock_timestamp()
      AND authority."mode"::text = 'v2_active'
      AND EXISTS (SELECT 1 FROM public."ReviewSchedulingPause" sentinel WHERE sentinel."workspaceId" = a."workspaceId"
        AND sentinel."scopeKey" = 'workspace')
      AND NOT EXISTS (SELECT 1 FROM public."ReviewSchedulingPause" pause WHERE pause."workspaceId" = a."workspaceId"
        AND (pause."scopeKey" = 'workspace' OR pause."repositoryConnectionId" = a."repositoryConnectionId") AND pause."paused")))
    AND i."state"::text = 'dispatched' AND i."admissionState"::text = 'admitted'
    AND i."sourceRunId" ~ '^[1-9][0-9]*$' AND i."supersededByRequestId" IS NULL
    AND ((auth."state"::text = 'active' AND auth."expiresAt" > pg_catalog.clock_timestamp()
      AND auth."maxExpiresAt" > pg_catalog.clock_timestamp())
      OR (p_purpose = 'reconcile_only' AND auth."state"::text = 'revoked'))
    AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com' AND r."selected" AND NOT r."archived"
    AND ((p."managedBranchState" IS NULL AND r."defaultBranch" = cfg."protectedBranch")
      OR (p."managedBranchState" = 'ready' AND p."managedBranchName" = cfg."protectedBranch"
        AND p."managedBranchCommitSha" = cfg."configSha"))
    AND cfg."runtimeImage" ~ '^ghcr[.]io/777genius/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$'
    AND cfg."configRefUri" = 'gitlab.com/' || r."fullName" || '//.gitlab-ci.yml@refs/heads/' || cfg."protectedBranch"
    AND g."status"::text = 'active' AND p."phase" = 'completed' AND p."accountId" IS NOT NULL
    AND u."status" = 'active' AND u."scope" = 'api' AND u."sourceBaseUrl" = 'https://gitlab.com'
    AND u."accessTokenExpiresAt" > pg_catalog.clock_timestamp()
    AND c."expiresAt" > pg_catalog.clock_timestamp();
END
$gitlab_publication_credential$;

DO $owner_handoff$
DECLARE temporary_create boolean := false;
DECLARE schema_owner oid := pg_catalog.to_regrole('reviewrouter_release_schema_owner');
DECLARE table_owner oid := (SELECT relowner FROM pg_catalog.pg_class WHERE oid = 'public."GitLabProjectPublisherCredential"'::regclass);
BEGIN
  IF schema_owner IS NOT NULL AND (table_owner = schema_owner OR pg_catalog.pg_get_userbyid(table_owner) = 'reviewrouter') THEN
    IF NOT pg_catalog.has_schema_privilege(schema_owner, 'public', 'CREATE') THEN
      GRANT CREATE ON SCHEMA public TO reviewrouter_release_schema_owner;
      temporary_create := true;
    END IF;
    ALTER FUNCTION public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text) OWNER TO reviewrouter_release_schema_owner;
    IF temporary_create THEN REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner; END IF;
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text) FROM PUBLIC;
COMMIT;
