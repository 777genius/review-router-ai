BEGIN;

-- Only non-secret due project identifiers are exposed to the worker's sweep.
CREATE FUNCTION public.rr_gitlab_rotation_candidates(p_after text, p_limit integer)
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
    JOIN public."WorkspaceMember" m ON m."workspaceId" = r."workspaceId" AND m."userId" = p."userId"
    JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
      AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
      AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = 'https://gitlab.com'
      AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
    WHERE r."id" > p_after AND r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com'
      AND r."selected" AND NOT r."archived" AND g."status"::text = 'active' AND g."sourceKind" = 'project'
      AND p."phase" = 'completed' AND c."expiresAt" <= clock_timestamp() + interval '7 days'
      AND u."status" IN ('active','refreshing') AND u."scope" = 'api' AND u."sourceBaseUrl" = 'https://gitlab.com'
      AND m."role"::text IN ('owner','admin')
    ORDER BY r."id" ASC LIMIT p_limit;
END
$gitlab_rotation_candidates$;

-- Existing OAuth custody enforces owner, selected project, and identity fences.
CREATE FUNCTION public.rr_gitlab_rotation_read(p jsonb)
RETURNS TABLE ("provisioningId" text, "projectId" text, "accountId" text, "tokenId" text,
  "installationId" text, ciphertext text, "expiresAt" timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $gitlab_rotation_read$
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
    JOIN public."RepositoryConnection" r ON r."workspaceId" = provision."workspaceId" AND r."externalRepositoryId" = provision."projectId"
    JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
    JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
    WHERE provision."phase" = 'completed' AND provision."authorizationId" = a."id" AND provision."userId" = a."userId"
      AND r."id" = p ->> 'repositoryConnectionId' AND NOT r."archived" AND r."fullName" = p ->> 'fullName'
      AND g."sourceKind" = 'project' AND s."version" = (p ->> 'bindingVersion')::integer
      AND c."expiresAt" <= clock_timestamp() + interval '7 days';
END
$gitlab_rotation_read$;

-- Each step is fenced by the same binding, grant revision, old bot, and
-- one durable rotation UUID. The old token is never revoked before custody
-- of the replacement has committed.
CREATE FUNCTION public.rr_gitlab_rotation_change(p jsonb, action text, d jsonb)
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
    JOIN public."WorkspaceMember" m ON m."workspaceId" = r."workspaceId" AND m."userId" = pp."userId"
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
      AND m."role"::text IN ('owner','admin')
      AND NOT EXISTS (SELECT 1 FROM public."UserExternalIdentity" x WHERE x."provider"::text = 'gitlab'
        AND ((x."externalUserId" = u."externalUserId" AND x."userId" <> u."userId")
          OR (x."userId" = u."userId" AND x."externalUserId" <> u."externalUserId")))
    FOR SHARE OF r, g, m, s FOR UPDATE OF pp, u;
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
    ALTER FUNCTION public.rr_gitlab_rotation_candidates(text,integer) OWNER TO reviewrouter_release_schema_owner;
    ALTER FUNCTION public.rr_gitlab_rotation_read(jsonb) OWNER TO reviewrouter_release_schema_owner;
    ALTER FUNCTION public.rr_gitlab_rotation_change(jsonb,text,jsonb) OWNER TO reviewrouter_release_schema_owner;
    IF temporary_create THEN REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner; END IF;
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_gitlab_rotation_candidates(text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rr_gitlab_rotation_read(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rr_gitlab_rotation_change(jsonb,text,jsonb) FROM PUBLIC;
COMMIT;
