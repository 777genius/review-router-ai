BEGIN;
-- Fail fast instead of queueing every reader behind these table locks.
SET LOCAL lock_timeout = '500ms';

-- Project, user and account ids repeat on every GitLab instance, so each row and
-- each routine is bound to the instance base URL. Routine signatures are kept:
-- images from before this migration keep calling them and mean GitLab.com.
ALTER TABLE public."GitLabProjectProvisioning"
  ADD COLUMN "sourceBaseUrl" TEXT NOT NULL DEFAULT 'https://gitlab.com',
  ADD CONSTRAINT gitlab_provisioning_origin CHECK ("sourceBaseUrl" ~ '^https://[a-z0-9.-]+$');
CREATE UNIQUE INDEX "GitLabProjectProvisioning_sourceBaseUrl_projectId_key"
  ON public."GitLabProjectProvisioning" ("sourceBaseUrl", "projectId");
CREATE UNIQUE INDEX "GitLabProjectProvisioning_sourceBaseUrl_username_key"
  ON public."GitLabProjectProvisioning" ("sourceBaseUrl", "username");
ALTER TABLE public."GitLabProjectProvisioning"
  DROP CONSTRAINT "GitLabProjectProvisioning_projectId_key",
  DROP CONSTRAINT "GitLabProjectProvisioning_username_key";

ALTER TABLE public."GitLabUserAuthorization" DROP CONSTRAINT gitlab_account_origin,
  ADD CONSTRAINT gitlab_account_origin CHECK ("sourceBaseUrl" ~ '^https://[a-z0-9.-]+$');
ALTER TABLE public."GitLabConnectionIntent" DROP CONSTRAINT gitlab_consent_origin,
  ADD CONSTRAINT gitlab_consent_origin CHECK ("sourceBaseUrl" ~ '^https://[a-z0-9.-]+$');

-- The routine owner reads the new column before the release grant files run.
DO $column_grant$
BEGIN
  IF pg_catalog.to_regrole('reviewrouter') IS NOT NULL THEN
    GRANT SELECT ("sourceBaseUrl") ON public."GitLabProjectProvisioning" TO reviewrouter;
  END IF;
  IF pg_catalog.to_regrole('reviewrouter_release_schema_owner') IS NOT NULL THEN
    GRANT SELECT ("sourceBaseUrl") ON public."GitLabProjectProvisioning" TO reviewrouter_release_schema_owner;
  END IF;
END
$column_grant$;

CREATE OR REPLACE FUNCTION public.rr_gitlab_automation_lock(p jsonb)
 RETURNS SETOF "GitLabUserAuthorization"
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
      JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId" AND g."sourceBaseUrl" = r."sourceBaseUrl"
      JOIN public."GitLabProjectProvisioning" p1 ON p1."projectId" = r."externalRepositoryId" AND p1."workspaceId" = r."workspaceId" AND p1."sourceBaseUrl" = r."sourceBaseUrl"
      JOIN public."GitLabUserAuthorization" u ON u."id" = p1."authorizationId" AND u."userId" = p1."userId"
      JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
        AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
        AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = r."sourceBaseUrl"
        AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
      WHERE r."id" = p ->> 'repositoryConnectionId' AND r."workspaceId" = p ->> 'workspaceId'
        AND r."scmRepositoryIdentityId" = p ->> 'scmRepositoryIdentityId'
        AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = coalesce(p ->> 'sourceBaseUrl', 'https://gitlab.com') AND r."externalRepositoryId" = p ->> 'projectId'
        AND r."selected" AND (kind = 'inventory' OR NOT r."archived") AND g."status"::text = 'active'
        AND p1."phase" = 'completed' AND p1."accountId" IS NOT NULL AND p1."userId" = p ->> 'userId'
        AND p1."authorizationId" = p ->> 'authorizationId' AND u."sourceBaseUrl" = r."sourceBaseUrl"
        AND u."clientId" = p ->> 'clientId' AND u."externalUserId" = p ->> 'externalUserId'
        AND u."scope" = 'api' AND u."status" IN ('active','refreshing')
        AND (u."sourceBaseUrl" <> 'https://gitlab.com' OR NOT EXISTS (SELECT 1 FROM public."UserExternalIdentity" x WHERE x."provider"::text = 'gitlab'
          AND ((x."externalUserId" = u."externalUserId" AND x."userId" <> u."userId")
            OR (x."userId" = u."userId" AND x."externalUserId" <> u."externalUserId"))))
      FOR SHARE OF r, g, p1, s FOR UPDATE OF u;
  ELSE
    RETURN QUERY SELECT u.* FROM public."ReviewRequestedIntent" i
      JOIN public."RepositoryConnection" r ON r."id" = i."repositoryConnectionId" AND r."workspaceId" = i."workspaceId" AND r."scmRepositoryIdentityId" = i."scmRepositoryIdentityId"
      JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId" AND g."sourceBaseUrl" = r."sourceBaseUrl"
      JOIN public."GitLabProjectProvisioning" p1 ON p1."projectId" = r."externalRepositoryId" AND p1."workspaceId" = r."workspaceId" AND p1."sourceBaseUrl" = r."sourceBaseUrl"
      JOIN public."GitLabUserAuthorization" u ON u."id" = p1."authorizationId" AND u."userId" = p1."userId"
      JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
        AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
        AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = r."sourceBaseUrl"
        AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
      WHERE i."requestId" = p ->> 'requestId' AND i."workspaceId" = p ->> 'workspaceId'
        AND i."repositoryConnectionId" = p ->> 'repositoryConnectionId' AND i."scmRepositoryIdentityId" = p ->> 'scmRepositoryIdentityId'
        AND ((kind = 'active' AND i."state"::text IN ('dispatching','reconciling_dispatch','awaiting_authorization','dispatched') AND i."supersededByRequestId" IS NULL)
          OR (kind = 'cleanup' AND i."state"::text = p ->> 'intentState' AND i."version" = (p ->> 'intentVersion')::bigint AND i."state"::text IN ('superseded','terminal')))
        AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = coalesce(p ->> 'sourceBaseUrl', 'https://gitlab.com') AND r."externalRepositoryId" = p ->> 'projectId'
        AND r."selected" AND NOT r."archived" AND g."status"::text = 'active'
        AND p1."phase" = 'completed' AND p1."accountId" IS NOT NULL AND p1."userId" = p ->> 'userId'
        AND p1."authorizationId" = p ->> 'authorizationId' AND u."sourceBaseUrl" = r."sourceBaseUrl"
        AND u."clientId" = p ->> 'clientId' AND u."externalUserId" = p ->> 'externalUserId'
        AND u."scope" = 'api' AND u."status" IN ('active','refreshing')
        AND (u."sourceBaseUrl" <> 'https://gitlab.com' OR NOT EXISTS (SELECT 1 FROM public."UserExternalIdentity" x WHERE x."provider"::text = 'gitlab'
          AND ((x."externalUserId" = u."externalUserId" AND x."userId" <> u."userId")
            OR (x."userId" = u."userId" AND x."externalUserId" <> u."externalUserId"))))
      FOR SHARE OF i, r, g, p1, s FOR UPDATE OF u;
  END IF;
END
$function$;

CREATE FUNCTION public.rr_gitlab_rotation_candidates(p_after text, p_limit integer, p_source_base_url text)
 RETURNS TABLE(id text, "projectId" text, "scmRepositoryIdentityId" text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  IF p_after IS NULL OR length(p_after) > 256 OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'gitlab_rotation_batch_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT r."id"::text, r."externalRepositoryId"::text, r."scmRepositoryIdentityId"::text
    FROM public."RepositoryConnection" r
    JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId" AND g."sourceBaseUrl" = r."sourceBaseUrl"
    JOIN public."GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
    JOIN public."GitLabProjectPublisherCredential" c ON c."provisioningId" = p."id" AND c."accountId" = p."accountId" AND c."tokenId" = p."tokenId"
    JOIN public."GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
    JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
      AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
      AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = r."sourceBaseUrl"
      AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
    WHERE r."id" > p_after AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = p_source_base_url
      AND r."selected" AND NOT r."archived" AND g."status"::text = 'active' AND g."sourceKind" = 'project'
      AND p."phase" = 'completed' AND c."expiresAt" <= clock_timestamp() + interval '7 days'
      AND u."status" IN ('active','refreshing') AND u."scope" = 'api' AND u."sourceBaseUrl" = r."sourceBaseUrl"
    ORDER BY r."id" ASC LIMIT p_limit;
END
$function$;

DO $owner_handoff$
DECLARE temporary_create boolean := false;
DECLARE routine_owner name := (SELECT pg_catalog.pg_get_userbyid(proowner) FROM pg_catalog.pg_proc
  WHERE oid = 'public.rr_gitlab_rotation_candidates(text,integer)'::regprocedure);
BEGIN
  IF routine_owner <> current_user THEN
    IF NOT pg_catalog.has_schema_privilege(routine_owner, 'public', 'CREATE') THEN
      EXECUTE pg_catalog.format('GRANT CREATE ON SCHEMA public TO %I', routine_owner);
      temporary_create := true;
    END IF;
    EXECUTE pg_catalog.format('ALTER FUNCTION public.rr_gitlab_rotation_candidates(text,integer,text) OWNER TO %I', routine_owner);
    IF temporary_create THEN
      EXECUTE pg_catalog.format('REVOKE CREATE ON SCHEMA public FROM %I', routine_owner);
    END IF;
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_gitlab_rotation_candidates(text,integer,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.rr_gitlab_rotation_candidates(p_after text, p_limit integer)
 RETURNS TABLE(id text, "projectId" text, "scmRepositoryIdentityId" text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- The signature without an instance belongs to GitLab.com.
  RETURN QUERY SELECT * FROM public.rr_gitlab_rotation_candidates(p_after, p_limit, 'https://gitlab.com');
END
$function$;

CREATE OR REPLACE FUNCTION public.rr_gitlab_rotation_change(p jsonb, action text, d jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
      WHERE "id" = (p ->> 'attemptId')::uuid AND "sourceBaseUrl" = coalesce(p ->> 'sourceBaseUrl', 'https://gitlab.com') AND "projectId" = p ->> 'projectId' AND "workspaceId" = p ->> 'workspaceId'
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
    JOIN public."RepositoryConnection" r ON r."workspaceId" = pp."workspaceId" AND r."externalRepositoryId" = pp."projectId" AND r."sourceBaseUrl" = pp."sourceBaseUrl"
    JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId" AND g."sourceBaseUrl" = r."sourceBaseUrl"
    JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
      AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
      AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = r."sourceBaseUrl"
      AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
    WHERE pp."id" = (p ->> 'attemptId')::uuid AND pp."projectId" = p ->> 'projectId' AND pp."workspaceId" = p ->> 'workspaceId'
      AND pp."userId" = p ->> 'userId' AND pp."authorizationId" = p ->> 'authorizationId'
      AND pp."accountId" = p ->> 'accountId' AND pp."tokenId" = p ->> 'tokenId'
      AND (action = 'claim' OR pp."authorizationRevision" = (p ->> 'authorizationRevision')::integer)
      AND r."id" = p ->> 'repositoryConnectionId' AND r."scmRepositoryIdentityId" = p ->> 'scmRepositoryIdentityId'
      AND r."fullName" = p ->> 'fullName' AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = coalesce(p ->> 'sourceBaseUrl', 'https://gitlab.com')
      AND r."selected" AND NOT r."archived" AND s."version" = (p ->> 'bindingVersion')::integer
      AND g."id" = p ->> 'installationId' AND g."status"::text = 'active' AND g."sourceKind" = 'project'
      AND u."status" = 'active' AND u."scope" = 'api' AND u."sourceBaseUrl" = r."sourceBaseUrl"
      AND u."clientId" = p ->> 'clientId' AND u."externalUserId" = p ->> 'externalUserId'
      AND u."revision" = (p ->> 'authorizationRevision')::integer AND u."accessTokenExpiresAt" > clock_timestamp()
      AND (u."sourceBaseUrl" <> 'https://gitlab.com' OR NOT EXISTS (SELECT 1 FROM public."UserExternalIdentity" x WHERE x."provider"::text = 'gitlab'
        AND ((x."externalUserId" = u."externalUserId" AND x."userId" <> u."userId")
          OR (x."userId" = u."userId" AND x."externalUserId" <> u."externalUserId"))))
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
$function$;

CREATE FUNCTION public.rr_gitlab_publication_credential(p_attempt text, p_operation text, p_operation_attempt text, p_capability text, p_claim text, p_claim_fence bigint, p_purpose text, p_source_base_url text)
 RETURNS TABLE("provisioningId" text, "projectId" text, "accountId" text, "tokenId" text, ciphertext text, "expiresAt" timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId" AND g."sourceBaseUrl" = r."sourceBaseUrl"
  JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
    AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
    AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = r."sourceBaseUrl"
    AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
  JOIN public."GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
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
    AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = p_source_base_url AND r."selected" AND NOT r."archived"
    AND ((p."managedBranchState" IS NULL AND r."defaultBranch" = cfg."protectedBranch")
      OR (p."managedBranchState" = 'ready' AND p."managedBranchName" = cfg."protectedBranch"
        AND p."managedBranchCommitSha" = cfg."configSha"))
    AND cfg."runtimeImage" ~ '^ghcr[.]io/777genius/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$'
    AND cfg."configRefUri" = pg_catalog.regexp_replace(r."sourceBaseUrl", '^https://', '') || '/' || r."fullName" || '//.gitlab-ci.yml@refs/heads/' || cfg."protectedBranch"
    AND g."status"::text = 'active' AND p."phase" = 'completed' AND p."accountId" IS NOT NULL
    AND u."status" = 'active' AND u."scope" = 'api' AND u."sourceBaseUrl" = r."sourceBaseUrl"
    AND u."accessTokenExpiresAt" > pg_catalog.clock_timestamp()
    AND c."expiresAt" > pg_catalog.clock_timestamp();
END
$function$;

DO $owner_handoff$
DECLARE temporary_create boolean := false;
DECLARE routine_owner name := (SELECT pg_catalog.pg_get_userbyid(proowner) FROM pg_catalog.pg_proc
  WHERE oid = 'public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text)'::regprocedure);
BEGIN
  IF routine_owner <> current_user THEN
    IF NOT pg_catalog.has_schema_privilege(routine_owner, 'public', 'CREATE') THEN
      EXECUTE pg_catalog.format('GRANT CREATE ON SCHEMA public TO %I', routine_owner);
      temporary_create := true;
    END IF;
    EXECUTE pg_catalog.format('ALTER FUNCTION public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text,text) OWNER TO %I', routine_owner);
    IF temporary_create THEN
      EXECUTE pg_catalog.format('REVOKE CREATE ON SCHEMA public FROM %I', routine_owner);
    END IF;
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.rr_gitlab_publication_credential(p_attempt text, p_operation text, p_operation_attempt text, p_capability text, p_claim text, p_claim_fence bigint, p_purpose text)
 RETURNS TABLE("provisioningId" text, "projectId" text, "accountId" text, "tokenId" text, ciphertext text, "expiresAt" timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- The signature without an instance belongs to GitLab.com.
  RETURN QUERY SELECT * FROM public.rr_gitlab_publication_credential(p_attempt, p_operation, p_operation_attempt, p_capability, p_claim, p_claim_fence, p_purpose, 'https://gitlab.com');
END
$function$;

CREATE OR REPLACE FUNCTION public.rr_gitlab_managed_branch_update(p jsonb, action text, d jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE a public."GitLabUserAuthorization"%ROWTYPE;
DECLARE provision record;
DECLARE utc_now timestamp := pg_catalog.clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
  IF action IS NULL OR action NOT IN ('claim','complete','release')
    OR p ->> 'purpose' IS DISTINCT FROM 'inventory'
    OR coalesce(p ->> 'authorizationRevision','') !~ '^[0-9]{1,10}$'
    OR (p ->> 'authorizationRevision')::numeric > 2147483647
    OR coalesce(p ->> 'bindingVersion','') !~ '^[1-9][0-9]{0,9}$'
    OR (p ->> 'bindingVersion')::numeric > 2147483647
    OR coalesce(d ->> 'commitSha','') !~ '^[a-f0-9]{40}$'
    OR coalesce(d ->> 'targetImage','') !~ '^ghcr[.]io/777genius/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$'
    OR (action = 'complete' AND coalesce(d ->> 'updatedCommitSha','') !~ '^[a-f0-9]{40}$') THEN
    RAISE EXCEPTION 'gitlab_managed_branch_update_invalid' USING ERRCODE = '22023';
  END IF;
  -- A config capture holds the shared side of this lock until it commits, so
  -- a claim sees every captured config and no capture can use a claimed branch.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'gitlab-managed-branch-v1:'
    || CASE WHEN coalesce(p ->> 'sourceBaseUrl', 'https://gitlab.com') = 'https://gitlab.com' THEN '' ELSE (p ->> 'sourceBaseUrl') || ':' END
    || coalesce(p ->> 'projectId',''), 0));
  SELECT * INTO a FROM public.rr_gitlab_automation_lock(p);
  IF NOT FOUND OR a."status" <> 'active' OR a."revision" <> (p ->> 'authorizationRevision')::integer
    OR a."accessTokenExpiresAt" <= pg_catalog.clock_timestamp() THEN RETURN false; END IF;
  SELECT pp."id", pp."managedBranchState" AS state, pp."managedBranchRuntimeImage" AS image,
      pp."managedBranchTargetImage" AS target
    INTO provision FROM public."GitLabProjectProvisioning" pp
    JOIN public."RepositoryConnection" r ON r."workspaceId" = pp."workspaceId" AND r."externalRepositoryId" = pp."projectId" AND r."sourceBaseUrl" = pp."sourceBaseUrl"
    JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
    WHERE pp."projectId" = p ->> 'projectId' AND pp."workspaceId" = p ->> 'workspaceId'
      AND pp."authorizationId" = a."id" AND pp."userId" = a."userId" AND pp."phase" = 'completed'
      AND pp."managedBranchName" = d ->> 'branch' AND pp."managedBranchCommitSha" = d ->> 'commitSha'
      AND r."id" = p ->> 'repositoryConnectionId' AND NOT r."archived" AND r."fullName" = p ->> 'fullName'
      AND s."version" = (p ->> 'bindingVersion')::integer
    FOR UPDATE OF pp;
  IF NOT FOUND THEN RETURN false; END IF;
  IF action = 'complete' THEN
    IF provision.state <> 'update_pending' OR provision.target <> d ->> 'targetImage'
      OR d ->> 'updatedCommitSha' = d ->> 'commitSha' THEN RETURN false; END IF;
    UPDATE public."GitLabProjectProvisioning" SET "managedBranchState" = 'ready',
      "managedBranchCommitSha" = d ->> 'updatedCommitSha', "managedBranchRuntimeImage" = provision.target,
      "managedBranchTargetImage" = NULL, "updatedAt" = pg_catalog.clock_timestamp() WHERE "id" = provision."id";
    -- A captured config is immutable and names the previous commit. Requests
    -- that never started a submission must capture the new one on their retry.
    PERFORM 1 FROM public."ReviewRequestedIntent" i
      WHERE i."repositoryConnectionId" = p ->> 'repositoryConnectionId' AND i."workspaceId" = p ->> 'workspaceId'
        AND i."state"::text = 'dispatching' AND i."submissionStartedAt" IS NULL
      ORDER BY i."requestId" FOR UPDATE;
    DELETE FROM public."GitLabProtectedReviewConfig" c USING public."ReviewRequestedIntent" i
      WHERE c."requestId" = i."requestId" AND c."submittedPipelineId" IS NULL
        AND i."repositoryConnectionId" = p ->> 'repositoryConnectionId' AND i."workspaceId" = p ->> 'workspaceId'
        AND i."state"::text = 'dispatching' AND i."submissionStartedAt" IS NULL;
    RETURN true;
  END IF;
  -- The caller proved that GitLab refused the commit and the branch is unchanged.
  IF action = 'release' THEN
    IF provision.state <> 'update_pending' OR provision.target <> d ->> 'targetImage' THEN RETURN false; END IF;
    UPDATE public."GitLabProjectProvisioning" SET "managedBranchState" = 'ready',
      "managedBranchTargetImage" = NULL, "updatedAt" = pg_catalog.clock_timestamp() WHERE "id" = provision."id";
    RETURN true;
  END IF;
  IF provision.state <> 'ready' OR provision.image = d ->> 'targetImage' THEN RETURN false; END IF;
  -- A dispatching request without a config receipt has not passed preparation.
  -- It cannot submit and is retried, so it must not hold back the update that
  -- may be needed to let it pass. A dispatched request stays in that state for
  -- good, so its authorization and publication decide whether it still runs.
  -- A revoked run may still confirm writes GitLab already accepted until their
  -- effect-report window ends, and that needs the current branch commit.
  IF EXISTS (
    SELECT 1 FROM public."ReviewRequestedIntent" i
    WHERE i."repositoryConnectionId" = p ->> 'repositoryConnectionId' AND i."workspaceId" = p ->> 'workspaceId'
      AND i."supersededByRequestId" IS NULL
      AND (i."state"::text IN ('reconciling_dispatch','awaiting_authorization')
        OR (i."state"::text = 'dispatching' AND i."claimUntil" > utc_now
          AND EXISTS (SELECT 1 FROM public."GitLabProtectedReviewConfig" c WHERE c."requestId" = i."requestId"))
        OR (i."state"::text = 'dispatched'
          AND EXISTS (SELECT 1 FROM public."ReviewRunAuthorization" auth WHERE auth."authorizationId" = i."authorizationId"
            AND auth."state"::text = 'active' AND auth."expiresAt" > utc_now)
          AND (NOT EXISTS (SELECT 1 FROM public."ReviewPublicationAttemptV2" done WHERE done."authorizationId" = i."authorizationId")
            OR EXISTS (SELECT 1 FROM public."ReviewPublicationAttemptV2" open WHERE open."authorizationId" = i."authorizationId"
              AND open."state"::text <> 'terminal')))
        OR (i."state"::text = 'dispatched'
          AND EXISTS (SELECT 1 FROM public."ReviewRunAuthorization" auth WHERE auth."authorizationId" = i."authorizationId"
            AND auth."state"::text = 'revoked')
          AND EXISTS (SELECT 1 FROM public."ReviewPublicationAttemptV2" open
            JOIN public."ReviewPublicationOperationAttemptV2" oa ON oa."publicationAttemptId" = open."publicationAttemptId"
            WHERE open."authorizationId" = i."authorizationId" AND open."state"::text <> 'terminal'
              AND oa."effectReportUntil" > utc_now)))
  ) THEN RETURN false; END IF;
  UPDATE public."GitLabProjectProvisioning" SET "managedBranchState" = 'update_pending',
    "managedBranchTargetImage" = d ->> 'targetImage', "updatedAt" = pg_catalog.clock_timestamp() WHERE "id" = provision."id";
  RETURN true;
END
$function$;

CREATE OR REPLACE FUNCTION public.rr_gitlab_inventory_rename(p jsonb, expected_last_sync timestamp without time zone, new_full_name text, new_name text, new_default_branch text, new_visibility text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE a public."GitLabUserAuthorization"%ROWTYPE;
DECLARE installation_id text;
DECLARE old_full_name text := p ->> 'fullName';
DECLARE affected integer;
BEGIN
  IF p ->> 'purpose' IS DISTINCT FROM 'inventory' OR coalesce(old_full_name,'') = ''
    OR coalesce(new_full_name,'') !~ '^[^/]+(/[^/]+)+$' OR length(new_full_name) > 1024
    OR new_full_name ~ '[[:cntrl:]]' OR new_full_name ~ '(^|/)\.\.?(/|$)'
    OR new_full_name = old_full_name OR coalesce(new_name,'') = '' OR length(new_name) > 255
    OR new_name ~ '[[:cntrl:]]' OR coalesce(new_default_branch,'') = ''
    OR length(new_default_branch) > 1024 OR new_default_branch ~ '[[:cntrl:]]'
    OR coalesce(new_visibility,'') NOT IN ('public','private','internal')
    OR coalesce(p ->> 'authorizationRevision','') !~ '^[0-9]{1,10}$'
    OR (p ->> 'authorizationRevision')::numeric > 2147483646
    OR coalesce(p ->> 'bindingVersion','') !~ '^[1-9][0-9]{0,9}$'
    OR (p ->> 'bindingVersion')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'gitlab_inventory_rename_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO a FROM public.rr_gitlab_automation_lock(p);
  IF NOT FOUND OR a."status" <> 'active' OR a."revision" <> (p ->> 'authorizationRevision')::integer
    OR a."accessTokenExpiresAt" <= clock_timestamp() THEN RETURN false; END IF;
  SELECT g."id" INTO installation_id FROM public."RepositoryConnection" r
    JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
    JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
    WHERE r."id" = p ->> 'repositoryConnectionId' AND r."workspaceId" = p ->> 'workspaceId'
      AND r."externalRepositoryId" = p ->> 'projectId' AND r."fullName" = old_full_name AND r."selected"
      AND r."scmRepositoryIdentityId" = p ->> 'scmRepositoryIdentityId' AND s."version" = (p ->> 'bindingVersion')::integer
      AND r."lastSyncedAt" IS NOT DISTINCT FROM expected_last_sync
      AND g."sourceBaseUrl" = r."sourceBaseUrl" AND g."sourceKind" = 'project' AND g."status"::text = 'active'
      AND g."installedByUserId" = p ->> 'userId' AND g."namespacePath" = old_full_name;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public."GitLabInstallation" SET "namespacePath" = new_full_name, "updatedAt" = clock_timestamp()
    WHERE "id" = installation_id AND "workspaceId" = p ->> 'workspaceId' AND "namespacePath" = old_full_name;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'gitlab_inventory_rename_changed' USING ERRCODE = '40001'; END IF;
  UPDATE public."RepositoryConnection" SET "owner" = regexp_replace(new_full_name, '/[^/]+$', ''), "name" = new_name,
    "fullName" = new_full_name, "defaultBranch" = new_default_branch, "visibility" = new_visibility::public."RepositoryVisibility",
    "archived" = false, "lastSyncedAt" = clock_timestamp(), "updatedAt" = clock_timestamp()
    WHERE "id" = p ->> 'repositoryConnectionId' AND "workspaceId" = p ->> 'workspaceId'
      AND "fullName" = old_full_name AND "selected" AND "lastSyncedAt" IS NOT DISTINCT FROM expected_last_sync;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'gitlab_inventory_rename_changed' USING ERRCODE = '40001'; END IF;
  RETURN true;
END
$function$;

CREATE OR REPLACE FUNCTION public.rr_gitlab_project_suspend(p jsonb, expected_last_sync timestamp without time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE a public."GitLabUserAuthorization"%ROWTYPE;
DECLARE affected integer;
BEGIN
  IF p ->> 'purpose' IS DISTINCT FROM 'inventory'
    OR coalesce(p ->> 'authorizationRevision','') !~ '^[0-9]{1,10}$'
    OR (p ->> 'authorizationRevision')::numeric > 2147483646
    OR coalesce(p ->> 'bindingVersion','') !~ '^[1-9][0-9]{0,9}$'
    OR (p ->> 'bindingVersion')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'gitlab_project_suspend_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO a FROM public.rr_gitlab_automation_lock(p);
  IF NOT FOUND OR a."status" <> 'active' OR a."revision" <> (p ->> 'authorizationRevision')::integer
    OR a."accessTokenExpiresAt" <= clock_timestamp() THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public."RepositoryConnection" r JOIN public."ScmRepositoryIdentity" s
      ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
    WHERE r."id" = p ->> 'repositoryConnectionId' AND r."workspaceId" = p ->> 'workspaceId'
      AND r."externalRepositoryId" = p ->> 'projectId' AND r."scmRepositoryIdentityId" = p ->> 'scmRepositoryIdentityId'
      AND r."selected" AND r."lastSyncedAt" IS NOT DISTINCT FROM expected_last_sync
      AND s."version" = (p ->> 'bindingVersion')::integer) THEN RETURN false; END IF;
  UPDATE public."GitLabProjectProvisioning" SET "phase"='suspended', "updatedAt"=clock_timestamp()
    WHERE "projectId" = p ->> 'projectId' AND "sourceBaseUrl" = a."sourceBaseUrl" AND "workspaceId" = p ->> 'workspaceId'
      AND "authorizationId" = a."id" AND "userId" = a."userId" AND "phase" = 'completed';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RETURN false; END IF;
  UPDATE public."RepositoryConnection" SET "setupStatus" = 'needs_attention'::public."RepositorySetupStatus",
    "lastSyncedAt" = clock_timestamp(), "updatedAt" = clock_timestamp()
    WHERE "id" = p ->> 'repositoryConnectionId' AND "workspaceId" = p ->> 'workspaceId'
      AND "selected" AND "lastSyncedAt" IS NOT DISTINCT FROM expected_last_sync;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'gitlab_project_suspend_changed' USING ERRCODE = '40001'; END IF;
  RETURN true;
END
$function$;

CREATE OR REPLACE FUNCTION public.rr_gitlab_activation_publisher_ready(p jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE a public."GitLabUserAuthorization"%ROWTYPE;
BEGIN
  IF p ->> 'purpose' IS DISTINCT FROM 'inventory'
    OR coalesce(p ->> 'authorizationRevision','') !~ '^[0-9]{1,10}$'
    OR (p ->> 'authorizationRevision')::numeric > 2147483647
    OR coalesce(p ->> 'bindingVersion','') !~ '^[1-9][0-9]{0,9}$'
    OR (p ->> 'bindingVersion')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'gitlab_activation_publisher_scope_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO a FROM public.rr_gitlab_automation_lock(p);
  IF NOT FOUND OR a."status" <> 'active' OR a."revision" <> (p ->> 'authorizationRevision')::integer
    OR a."accessTokenExpiresAt" <= clock_timestamp() THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public."GitLabProjectProvisioning" provision
    JOIN public."GitLabProjectPublisherCredential" credential ON credential."provisioningId" = provision."id"
      AND credential."accountId" = provision."accountId" AND credential."tokenId" = provision."tokenId"
    JOIN public."RepositoryConnection" repository ON repository."externalRepositoryId" = provision."projectId"
      AND repository."sourceBaseUrl" = provision."sourceBaseUrl"
      AND repository."workspaceId" = provision."workspaceId"
    JOIN public."ScmRepositoryIdentity" identity ON identity."scmRepositoryIdentityId" = repository."scmRepositoryIdentityId"
    WHERE provision."sourceBaseUrl" = a."sourceBaseUrl" AND provision."projectId" = p ->> 'projectId' AND provision."workspaceId" = p ->> 'workspaceId'
      AND provision."authorizationId" = a."id" AND provision."userId" = a."userId"
      AND provision."phase" = 'completed' AND credential."expiresAt" > clock_timestamp()
      AND provision."webhookVerifiedAt" IS NOT NULL AND NOT provision."webhookCreatePending"
      AND provision."webhookConfigDigest" = p ->> 'webhookConfigDigest'
      AND repository."id" = p ->> 'repositoryConnectionId' AND NOT repository."archived"
      AND identity."version" = (p ->> 'bindingVersion')::integer
  );
END
$function$;

CREATE OR REPLACE FUNCTION public.rr_gitlab_rotation_read(p jsonb)
 RETURNS TABLE("provisioningId" text, "projectId" text, "accountId" text, "tokenId" text, "installationId" text, ciphertext text, "expiresAt" timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE a public."GitLabUserAuthorization"%ROWTYPE;
BEGIN
  IF p ->> 'purpose' IS DISTINCT FROM 'inventory'
    OR coalesce(p ->> 'authorizationRevision','') !~ '^[0-9]{1,10}$'
    OR (p ->> 'authorizationRevision')::numeric > 2147483647
    OR coalesce(p ->> 'bindingVersion','') !~ '^[1-9][0-9]{0,9}$'
    OR (p ->> 'bindingVersion')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'gitlab_rotation_scope_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO a FROM public.rr_gitlab_automation_lock(p);
  IF NOT FOUND OR a."status" <> 'active' OR a."revision" <> (p ->> 'authorizationRevision')::integer
    OR a."accessTokenExpiresAt" <= clock_timestamp() THEN RETURN; END IF;
  RETURN QUERY SELECT provision."id"::text, provision."projectId"::text, c."accountId"::text, c."tokenId"::text,
    g."id"::text, c."ciphertext"::text, c."expiresAt"
    FROM public."GitLabProjectProvisioning" provision
    JOIN public."GitLabProjectPublisherCredential" c ON c."provisioningId" = provision."id"
      AND c."accountId" = provision."accountId" AND c."tokenId" = provision."tokenId"
    JOIN public."RepositoryConnection" r ON r."workspaceId" = provision."workspaceId" AND r."externalRepositoryId" = provision."projectId" AND r."sourceBaseUrl" = provision."sourceBaseUrl"
    JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId" AND g."sourceBaseUrl" = r."sourceBaseUrl"
    JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
    WHERE provision."phase" = 'completed' AND provision."authorizationId" = a."id" AND provision."userId" = a."userId"
      AND r."id" = p ->> 'repositoryConnectionId' AND NOT r."archived" AND r."fullName" = p ->> 'fullName'
      AND g."sourceKind" = 'project' AND s."version" = (p ->> 'bindingVersion')::integer
      AND c."expiresAt" <= clock_timestamp() + interval '7 days';
END
$function$;

CREATE FUNCTION public.rr_gitlab_webhook_scope(p_project_id text, p_source_base_url text)
 RETURNS TABLE(state text, workspace_id text, repository_id text, scm_repository_identity_id text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE found_count bigint;
BEGIN
  IF p_project_id IS NULL OR p_project_id !~ '^[1-9][0-9]{0,15}$'
     OR p_project_id::numeric > 9007199254740991
     OR p_source_base_url IS NULL OR p_source_base_url !~ '^https://[a-z0-9.-]+$' THEN
    RAISE EXCEPTION 'gitlab_webhook_project_invalid' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT 'active'::text, r."workspaceId", r."id", s."scmRepositoryIdentityId"
    FROM public."RepositoryConnection" r
    JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId" AND g."sourceBaseUrl" = r."sourceBaseUrl"
    JOIN public."GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
    JOIN public."GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
    JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
      AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
      AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = r."sourceBaseUrl"
      AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
    WHERE r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = p_source_base_url AND r."externalRepositoryId" = p_project_id
      AND r."selected" AND NOT r."archived" AND g."status"::text = 'active'
      AND p."phase" = 'completed' AND p."accountId" IS NOT NULL
      AND u."sourceBaseUrl" = r."sourceBaseUrl" AND u."status" IN ('active','refreshing') AND u."scope" = 'api'
    FOR SHARE OF r, g, p, u, s;
  GET DIAGNOSTICS found_count = ROW_COUNT;
  IF found_count > 0 THEN RETURN; END IF;
  IF EXISTS (
    SELECT 1 FROM public."RepositoryConnection" r
    JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId" AND g."sourceBaseUrl" = r."sourceBaseUrl"
    JOIN public."GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId" AND p."sourceBaseUrl" = r."sourceBaseUrl"
    JOIN public."GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
      AND u."sourceBaseUrl" = r."sourceBaseUrl"
    WHERE r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = p_source_base_url AND r."externalRepositoryId" = p_project_id
      AND (NOT r."selected" OR r."archived" OR g."status"::text <> 'active'
        OR p."phase" IN ('suspended','repair_required') OR u."status" NOT IN ('active','refreshing'))
  ) THEN
    RETURN QUERY SELECT 'inactive'::text, NULL::text, NULL::text, NULL::text;
  ELSIF NOT EXISTS (SELECT 1 FROM public."RepositoryConnection" r WHERE r."provider"::text = 'gitlab'
    AND r."sourceBaseUrl" = p_source_base_url AND r."externalRepositoryId" = p_project_id) THEN
    RETURN QUERY SELECT 'absent'::text, NULL::text, NULL::text, NULL::text;
  ELSE
    RETURN QUERY SELECT 'unavailable'::text, NULL::text, NULL::text, NULL::text;
  END IF;
END
$function$;

-- The one-argument routine already runs as its release owner and calls this one,
-- so both need the same owner from the moment this migration commits.
DO $owner_handoff$
DECLARE temporary_create boolean := false;
DECLARE routine_owner name := (SELECT pg_catalog.pg_get_userbyid(proowner) FROM pg_catalog.pg_proc
  WHERE oid = 'public.rr_gitlab_webhook_scope(text)'::regprocedure);
BEGIN
  IF routine_owner <> current_user THEN
    IF NOT pg_catalog.has_schema_privilege(routine_owner, 'public', 'CREATE') THEN
      EXECUTE pg_catalog.format('GRANT CREATE ON SCHEMA public TO %I', routine_owner);
      temporary_create := true;
    END IF;
    EXECUTE pg_catalog.format('ALTER FUNCTION public.rr_gitlab_webhook_scope(text,text) OWNER TO %I', routine_owner);
    IF temporary_create THEN
      EXECUTE pg_catalog.format('REVOKE CREATE ON SCHEMA public FROM %I', routine_owner);
    END IF;
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_gitlab_webhook_scope(text,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.rr_gitlab_webhook_scope(p_project_id text)
 RETURNS TABLE(state text, workspace_id text, repository_id text, scm_repository_identity_id text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
BEGIN
  -- The webhook path without an instance id belongs to GitLab.com.
  RETURN QUERY SELECT * FROM public.rr_gitlab_webhook_scope(p_project_id, 'https://gitlab.com');
END
$function$;

COMMIT;
