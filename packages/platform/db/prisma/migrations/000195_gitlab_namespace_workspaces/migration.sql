-- Any project Maintainer may connect a GitLab project, so reviews no longer
-- depend on that person's workspace role. CREATE OR REPLACE keeps each
-- routine's signature, owner and ACL; only WorkspaceMember predicates go away.
BEGIN;

CREATE OR REPLACE FUNCTION public.rr_gitlab_webhook_scope(p_project_id text)
RETURNS TABLE (state text, workspace_id text, repository_id text, scm_repository_identity_id text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $gitlab_webhook_scope$
DECLARE found_count bigint;
BEGIN
  IF p_project_id IS NULL OR p_project_id !~ '^[1-9][0-9]{0,15}$'
     OR p_project_id::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'gitlab_webhook_project_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT 'active'::text, r."workspaceId", r."id", s."scmRepositoryIdentityId"
    FROM public."RepositoryConnection" r
    JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
    JOIN public."GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId"
    JOIN public."GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
    JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
      AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
      AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = 'https://gitlab.com'
      AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
    WHERE r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com' AND r."externalRepositoryId" = p_project_id
      AND r."selected" AND NOT r."archived" AND g."status"::text = 'active'
      AND p."phase" = 'completed' AND p."accountId" IS NOT NULL
      AND u."sourceBaseUrl" = 'https://gitlab.com' AND u."status" IN ('active','refreshing') AND u."scope" = 'api'
    FOR SHARE OF r, g, p, u, s;
  GET DIAGNOSTICS found_count = ROW_COUNT;
  IF found_count > 0 THEN RETURN; END IF;
  IF EXISTS (
    SELECT 1 FROM public."RepositoryConnection" r
    JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
    JOIN public."GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId"
    JOIN public."GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
    WHERE r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com' AND r."externalRepositoryId" = p_project_id
      AND (NOT r."selected" OR r."archived" OR g."status"::text <> 'active'
        OR p."phase" IN ('suspended','repair_required') OR u."status" NOT IN ('active','refreshing'))
  ) THEN
    RETURN QUERY SELECT 'inactive'::text, NULL::text, NULL::text, NULL::text;
  ELSIF NOT EXISTS (SELECT 1 FROM public."RepositoryConnection" r WHERE r."provider"::text = 'gitlab'
    AND r."sourceBaseUrl" = 'https://gitlab.com' AND r."externalRepositoryId" = p_project_id) THEN
    RETURN QUERY SELECT 'absent'::text, NULL::text, NULL::text, NULL::text;
  ELSE
    RETURN QUERY SELECT 'unavailable'::text, NULL::text, NULL::text, NULL::text;
  END IF;
END
$gitlab_webhook_scope$;

CREATE OR REPLACE FUNCTION public.rr_gitlab_automation_lock(p jsonb)
RETURNS SETOF public."GitLabUserAuthorization"
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $gitlab_automation_lock$
DECLARE kind text := p ->> 'purpose';
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
    OR kind NOT IN ('ingress','inventory','active','cleanup')
    OR coalesce(p ->> 'projectId','') !~ '^[1-9][0-9]{0,15}$'
    OR coalesce(p ->> 'externalUserId','') !~ '^[1-9][0-9]{0,19}$'
    OR coalesce(p ->> 'clientId','') !~ '^[^[:space:][:cntrl:]]+$'
    OR length(p ->> 'clientId') > 256
    OR coalesce(p ->> 'workspaceId','') = '' OR coalesce(p ->> 'repositoryConnectionId','') = ''
    OR coalesce(p ->> 'scmRepositoryIdentityId','') = '' OR coalesce(p ->> 'authorizationId','') = ''
    OR coalesce(p ->> 'userId','') = '' THEN
    RAISE EXCEPTION 'gitlab_automation_scope_invalid' USING ERRCODE = '22023';
  END IF;
  IF kind IN ('active','cleanup') AND (coalesce(p ->> 'requestId','') = ''
    OR coalesce(p ->> 'intentVersion','') !~ '^[0-9]{1,18}$'
    OR coalesce(p ->> 'intentState','') = '') THEN
    RAISE EXCEPTION 'gitlab_automation_scope_invalid' USING ERRCODE = '22023';
  END IF;
  -- Match the shared auth lock order even when this function is called
  -- directly, rather than relying on a particular application caller.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'auth-external-identity-v1:["gitlab",' || pg_catalog.to_json(p ->> 'externalUserId')::text || ']', 0));
  PERFORM 1 FROM public."User" WHERE "id" = p ->> 'userId' FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF kind IN ('ingress','inventory') THEN
    RETURN QUERY SELECT u.* FROM public."RepositoryConnection" r
      JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
      JOIN public."GitLabProjectProvisioning" p1 ON p1."projectId" = r."externalRepositoryId" AND p1."workspaceId" = r."workspaceId"
      JOIN public."GitLabUserAuthorization" u ON u."id" = p1."authorizationId" AND u."userId" = p1."userId"
      JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
        AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
        AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = 'https://gitlab.com'
        AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
      WHERE r."id" = p ->> 'repositoryConnectionId' AND r."workspaceId" = p ->> 'workspaceId'
        AND r."scmRepositoryIdentityId" = p ->> 'scmRepositoryIdentityId'
        AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com' AND r."externalRepositoryId" = p ->> 'projectId'
        AND r."selected" AND (kind = 'inventory' OR NOT r."archived") AND g."status"::text = 'active'
        AND p1."phase" = 'completed' AND p1."accountId" IS NOT NULL AND p1."userId" = p ->> 'userId'
        AND p1."authorizationId" = p ->> 'authorizationId' AND u."sourceBaseUrl" = 'https://gitlab.com'
        AND u."clientId" = p ->> 'clientId' AND u."externalUserId" = p ->> 'externalUserId'
        AND u."scope" = 'api' AND u."status" IN ('active','refreshing')
        AND NOT EXISTS (SELECT 1 FROM public."UserExternalIdentity" x WHERE x."provider"::text = 'gitlab'
          AND ((x."externalUserId" = u."externalUserId" AND x."userId" <> u."userId")
            OR (x."userId" = u."userId" AND x."externalUserId" <> u."externalUserId")))
      FOR SHARE OF r, g, p1, s FOR UPDATE OF u;
  ELSE
    RETURN QUERY SELECT u.* FROM public."ReviewRequestedIntent" i
      JOIN public."RepositoryConnection" r ON r."id" = i."repositoryConnectionId" AND r."workspaceId" = i."workspaceId" AND r."scmRepositoryIdentityId" = i."scmRepositoryIdentityId"
      JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
      JOIN public."GitLabProjectProvisioning" p1 ON p1."projectId" = r."externalRepositoryId" AND p1."workspaceId" = r."workspaceId"
      JOIN public."GitLabUserAuthorization" u ON u."id" = p1."authorizationId" AND u."userId" = p1."userId"
      JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
        AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
        AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = 'https://gitlab.com'
        AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
      WHERE i."requestId" = p ->> 'requestId' AND i."workspaceId" = p ->> 'workspaceId'
        AND i."repositoryConnectionId" = p ->> 'repositoryConnectionId' AND i."scmRepositoryIdentityId" = p ->> 'scmRepositoryIdentityId'
        AND ((kind = 'active' AND i."state"::text IN ('dispatching','reconciling_dispatch','awaiting_authorization','dispatched') AND i."supersededByRequestId" IS NULL)
          OR (kind = 'cleanup' AND i."state"::text = p ->> 'intentState' AND i."version" = (p ->> 'intentVersion')::bigint AND i."state"::text IN ('superseded','terminal')))
        AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com' AND r."externalRepositoryId" = p ->> 'projectId'
        AND r."selected" AND NOT r."archived" AND g."status"::text = 'active'
        AND p1."phase" = 'completed' AND p1."accountId" IS NOT NULL AND p1."userId" = p ->> 'userId'
        AND p1."authorizationId" = p ->> 'authorizationId' AND u."sourceBaseUrl" = 'https://gitlab.com'
        AND u."clientId" = p ->> 'clientId' AND u."externalUserId" = p ->> 'externalUserId'
        AND u."scope" = 'api' AND u."status" IN ('active','refreshing')
        AND NOT EXISTS (SELECT 1 FROM public."UserExternalIdentity" x WHERE x."provider"::text = 'gitlab'
          AND ((x."externalUserId" = u."externalUserId" AND x."userId" <> u."userId")
            OR (x."userId" = u."userId" AND x."externalUserId" <> u."externalUserId")))
      FOR SHARE OF i, r, g, p1, s FOR UPDATE OF u;
  END IF;
END
$gitlab_automation_lock$;

CREATE OR REPLACE FUNCTION public.rr_gitlab_rotation_candidates(p_after text, p_limit integer)
RETURNS TABLE (id text, "projectId" text, "scmRepositoryIdentityId" text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $gitlab_rotation_candidates$
BEGIN
  IF p_after IS NULL OR length(p_after) > 256 OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'gitlab_rotation_batch_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT r."id"::text, r."externalRepositoryId"::text, r."scmRepositoryIdentityId"::text
    FROM public."RepositoryConnection" r
    JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
    JOIN public."GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId"
    JOIN public."GitLabProjectPublisherCredential" c ON c."provisioningId" = p."id" AND c."accountId" = p."accountId" AND c."tokenId" = p."tokenId"
    JOIN public."GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
    JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
      AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
      AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = 'https://gitlab.com'
      AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
    WHERE r."id" > p_after AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com'
      AND r."selected" AND NOT r."archived" AND g."status"::text = 'active' AND g."sourceKind" = 'project'
      AND p."phase" = 'completed' AND c."expiresAt" <= clock_timestamp() + interval '7 days'
      AND u."status" IN ('active','refreshing') AND u."scope" = 'api' AND u."sourceBaseUrl" = 'https://gitlab.com'
    ORDER BY r."id" ASC LIMIT p_limit;
END
$gitlab_rotation_candidates$;

CREATE OR REPLACE FUNCTION public.rr_gitlab_rotation_change(p jsonb, action text, d jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $gitlab_rotation_change$
DECLARE provision record;
DECLARE affected integer;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(d) IS DISTINCT FROM 'object'
    OR action IS NULL OR action NOT IN ('claim','check','token','replace','stored','complete','repair')
    OR coalesce(p ->> 'purpose','') <> 'inventory'
    OR coalesce(p ->> 'projectId','') !~ '^[1-9][0-9]{0,15}$'
    OR coalesce(p ->> 'externalUserId','') !~ '^[1-9][0-9]{0,19}$'
    OR coalesce(p ->> 'clientId','') !~ '^[^[:space:][:cntrl:]]+$' OR length(p ->> 'clientId') > 256
    OR coalesce(p ->> 'workspaceId','') = '' OR coalesce(p ->> 'repositoryConnectionId','') = ''
    OR coalesce(p ->> 'scmRepositoryIdentityId','') = '' OR coalesce(p ->> 'authorizationId','') = ''
    OR coalesce(p ->> 'userId','') = '' OR coalesce(p ->> 'installationId','') = ''
    OR coalesce(p ->> 'attemptId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR coalesce(d ->> 'rotationAttemptId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR coalesce(p ->> 'accountId','') !~ '^[1-9][0-9]{0,15}$'
    OR coalesce(p ->> 'tokenId','') !~ '^[1-9][0-9]{0,15}$'
    OR coalesce(p ->> 'authorizationRevision','') !~ '^[0-9]{1,10}$'
    OR (p ->> 'authorizationRevision')::numeric > 2147483647
    OR coalesce(p ->> 'bindingVersion','') !~ '^[1-9][0-9]{0,9}$'
    OR (p ->> 'bindingVersion')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'gitlab_rotation_scope_invalid' USING ERRCODE = '22023';
  END IF;
  IF action = 'repair' THEN
    UPDATE public."GitLabProjectProvisioning" SET "phase" = 'repair_required', "updatedAt" = clock_timestamp()
      WHERE "id" = (p ->> 'attemptId')::uuid AND "projectId" = p ->> 'projectId' AND "workspaceId" = p ->> 'workspaceId'
        AND "userId" = p ->> 'userId' AND "authorizationId" = p ->> 'authorizationId' AND "accountId" = p ->> 'accountId'
        AND "tokenId" = p ->> 'tokenId' AND "rotationAttemptId" = (d ->> 'rotationAttemptId')::uuid
        AND "phase" IN ('rotation_create_pending','rotation_file_pending','rotation_retire_pending');
    GET DIAGNOSTICS affected = ROW_COUNT;
    RETURN affected = 1;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'auth-external-identity-v1:["gitlab",' || pg_catalog.to_json(p ->> 'externalUserId')::text || ']', 0));
  PERFORM 1 FROM public."User" WHERE "id" = p ->> 'userId' FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  SELECT pp."id", pp."phase", pp."accountId", pp."tokenId", pp."rotationAttemptId", pp."replacementTokenId"
    INTO provision FROM public."GitLabProjectProvisioning" pp
    JOIN public."GitLabUserAuthorization" u ON u."id" = pp."authorizationId" AND u."userId" = pp."userId"
    JOIN public."RepositoryConnection" r ON r."workspaceId" = pp."workspaceId" AND r."externalRepositoryId" = pp."projectId"
    JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
    JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
      AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
      AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = 'https://gitlab.com'
      AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
    WHERE pp."id" = (p ->> 'attemptId')::uuid AND pp."projectId" = p ->> 'projectId' AND pp."workspaceId" = p ->> 'workspaceId'
      AND pp."userId" = p ->> 'userId' AND pp."authorizationId" = p ->> 'authorizationId'
      AND pp."accountId" = p ->> 'accountId' AND pp."tokenId" = p ->> 'tokenId'
      AND (action = 'claim' OR pp."authorizationRevision" = (p ->> 'authorizationRevision')::integer)
      AND r."id" = p ->> 'repositoryConnectionId' AND r."scmRepositoryIdentityId" = p ->> 'scmRepositoryIdentityId'
      AND r."fullName" = p ->> 'fullName' AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com'
      AND r."selected" AND NOT r."archived" AND s."version" = (p ->> 'bindingVersion')::integer
      AND g."id" = p ->> 'installationId' AND g."status"::text = 'active' AND g."sourceKind" = 'project'
      AND u."status" = 'active' AND u."scope" = 'api' AND u."sourceBaseUrl" = 'https://gitlab.com'
      AND u."clientId" = p ->> 'clientId' AND u."externalUserId" = p ->> 'externalUserId'
      AND u."revision" = (p ->> 'authorizationRevision')::integer AND u."accessTokenExpiresAt" > clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM public."UserExternalIdentity" x WHERE x."provider"::text = 'gitlab'
        AND ((x."externalUserId" = u."externalUserId" AND x."userId" <> u."userId")
          OR (x."userId" = u."userId" AND x."externalUserId" <> u."externalUserId")))
    FOR SHARE OF r, g, s FOR UPDATE OF pp, u;
  IF NOT FOUND THEN RETURN false; END IF;
  IF action = 'claim' THEN
    IF provision."phase" <> 'completed' OR NOT EXISTS (
      SELECT 1 FROM public."GitLabProjectPublisherCredential" c WHERE c."provisioningId" = provision."id"
        AND c."accountId" = provision."accountId" AND c."tokenId" = provision."tokenId"
        AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(c."ciphertext", 'UTF8')), 'hex') = p ->> 'credentialHash'
        AND c."expiresAt" <= clock_timestamp() + interval '7 days') THEN RETURN false; END IF;
    UPDATE public."GitLabProjectProvisioning" SET "phase" = 'rotation_create_pending',
      "rotationAttemptId" = (d ->> 'rotationAttemptId')::uuid,
      "authorizationRevision" = (p ->> 'authorizationRevision')::integer, "updatedAt" = clock_timestamp()
      WHERE "id" = provision."id";
    RETURN true;
  END IF;
  IF provision."rotationAttemptId" IS DISTINCT FROM (d ->> 'rotationAttemptId')::uuid THEN RETURN false; END IF;
  IF action = 'check' THEN RETURN provision."phase" IN ('rotation_create_pending','rotation_file_pending','rotation_retire_pending'); END IF;
  IF coalesce(d ->> 'replacementTokenId','') !~ '^[1-9][0-9]{0,15}$' OR d ->> 'replacementTokenId' = provision."tokenId" THEN RETURN false; END IF;
  IF action = 'token' THEN
    IF provision."phase" <> 'rotation_create_pending' THEN RETURN false; END IF;
    UPDATE public."GitLabProjectProvisioning" SET "phase" = 'rotation_file_pending',
      "replacementTokenId" = d ->> 'replacementTokenId', "updatedAt" = clock_timestamp() WHERE "id" = provision."id";
    RETURN true;
  END IF;
  IF provision."replacementTokenId" IS DISTINCT FROM d ->> 'replacementTokenId' THEN RETURN false; END IF;
  IF action = 'replace' THEN
    IF provision."phase" <> 'rotation_file_pending' OR length(coalesce(d ->> 'ciphertext','')) NOT BETWEEN 20 AND 32768
      OR coalesce(d ->> 'expiresAt','') = '' OR (d ->> 'expiresAt')::timestamptz <= clock_timestamp()
      OR (d ->> 'expiresAt')::timestamptz > clock_timestamp() + interval '31 days' THEN RETURN false; END IF;
    DELETE FROM public."GitLabProjectPublisherCredential" WHERE "provisioningId" = provision."id"
      AND "accountId" = provision."accountId" AND "tokenId" = provision."tokenId";
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> 1 THEN RETURN false; END IF;
    INSERT INTO public."GitLabProjectPublisherCredential" ("provisioningId", "accountId", "tokenId", "ciphertext", "expiresAt")
      VALUES (provision."id", provision."accountId", d ->> 'replacementTokenId', d ->> 'ciphertext', (d ->> 'expiresAt')::timestamptz);
    RETURN true;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public."GitLabProjectPublisherCredential" c WHERE c."provisioningId" = provision."id"
    AND c."accountId" = provision."accountId" AND c."tokenId" = provision."replacementTokenId" AND c."expiresAt" > clock_timestamp()) THEN RETURN false; END IF;
  IF action = 'stored' AND provision."phase" = 'rotation_file_pending' THEN
    UPDATE public."GitLabProjectProvisioning" SET "phase" = 'rotation_retire_pending', "updatedAt" = clock_timestamp() WHERE "id" = provision."id";
    RETURN true;
  ELSIF action = 'complete' AND provision."phase" = 'rotation_retire_pending' THEN
    UPDATE public."GitLabProjectProvisioning" SET "phase" = 'completed', "tokenId" = provision."replacementTokenId",
      "rotationAttemptId" = NULL, "replacementTokenId" = NULL, "updatedAt" = clock_timestamp() WHERE "id" = provision."id";
    RETURN true;
  END IF;
  RETURN false;
END
$gitlab_rotation_change$;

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
    AND auth."state"::text = 'active' AND auth."expiresAt" > pg_catalog.clock_timestamp()
    AND auth."maxExpiresAt" > pg_catalog.clock_timestamp()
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

-- GitLab repository access rows have no GitHub installation.
ALTER TABLE public."RepositoryPermissionCache" ALTER COLUMN "githubInstallationId" DROP NOT NULL;

COMMIT;
