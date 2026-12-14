BEGIN;

-- The worker may receive only the encrypted grant for a currently selected,
-- workspace-authorized project. The process decrypts it server-side; the
-- grant is never included in CI inputs or delivered to a model.
CREATE FUNCTION public.rr_gitlab_automation_lock(p jsonb)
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
      JOIN public."WorkspaceMember" m ON m."workspaceId" = r."workspaceId" AND m."userId" = p1."userId"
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
        AND m."role"::text IN ('owner','admin')
      FOR SHARE OF r, g, p1, m, s FOR UPDATE OF u;
  ELSE
    RETURN QUERY SELECT u.* FROM public."ReviewRequestedIntent" i
      JOIN public."RepositoryConnection" r ON r."id" = i."repositoryConnectionId" AND r."workspaceId" = i."workspaceId" AND r."scmRepositoryIdentityId" = i."scmRepositoryIdentityId"
      JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
      JOIN public."GitLabProjectProvisioning" p1 ON p1."projectId" = r."externalRepositoryId" AND p1."workspaceId" = r."workspaceId"
      JOIN public."GitLabUserAuthorization" u ON u."id" = p1."authorizationId" AND u."userId" = p1."userId"
      JOIN public."WorkspaceMember" m ON m."workspaceId" = r."workspaceId" AND m."userId" = p1."userId"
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
        AND m."role"::text IN ('owner','admin')
      FOR SHARE OF i, r, g, p1, m, s FOR UPDATE OF u;
  END IF;
END
$gitlab_automation_lock$;

-- Only the three refresh transitions below can mutate the grant. A call must
-- still resolve and lock the exact selected project and its current owner.
CREATE FUNCTION public.rr_gitlab_automation_transition(p jsonb, action text, d jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $gitlab_automation_transition$
DECLARE a public."GitLabUserAuthorization"%ROWTYPE;
DECLARE affected integer;
BEGIN
  IF jsonb_typeof(d) IS DISTINCT FROM 'object' OR action IS NULL THEN
    RAISE EXCEPTION 'gitlab_automation_transition_invalid' USING ERRCODE = '22023';
  END IF;
  IF action IN ('begin','commit') AND (coalesce(d ->> 'revision','') !~ '^[0-9]{1,10}$'
    OR (d ->> 'revision')::numeric > 2147483645
    OR coalesce(d ->> 'attemptId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'gitlab_automation_transition_invalid' USING ERRCODE = '22023';
  END IF;
  IF action = 'commit' AND (coalesce(d ->> 'externalUserId','') !~ '^[1-9][0-9]{0,19}$'
    OR coalesce(d ->> 'expiresAt','') = '' OR coalesce(d ->> 'login','') = ''
    OR coalesce(d ->> 'encryptedAccessToken','') = '' OR coalesce(d ->> 'encryptedRefreshToken','') = ''
    OR length(d ->> 'encryptedAccessToken') > 32768 OR length(d ->> 'encryptedRefreshToken') > 32768) THEN
    RAISE EXCEPTION 'gitlab_automation_transition_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO a FROM public.rr_gitlab_automation_lock(p);
  IF NOT FOUND THEN RETURN false; END IF;
  IF action = 'expire' THEN
    IF a."status" <> 'refreshing' OR (a."refreshDeadline" IS NOT NULL AND a."refreshDeadline" > clock_timestamp()) THEN RETURN false; END IF;
    UPDATE public."GitLabUserAuthorization" SET "status"='reconnect-required', "encryptedAccessToken"=NULL,
      "encryptedRefreshToken"=NULL, "refreshAttemptId"=NULL, "refreshDeadline"=NULL, "updatedAt"=clock_timestamp() WHERE "id"=a."id";
    UPDATE public."GitLabProjectProvisioning" SET "phase" = CASE WHEN "phase"='completed' THEN 'suspended' ELSE 'repair_required' END,
      "updatedAt"=clock_timestamp() WHERE "authorizationId"=a."id" AND "phase" NOT IN ('suspended','repair_required');
    RETURN true;
  ELSIF action = 'begin' THEN
    IF a."status" <> 'active' OR a."scope" <> 'api' OR a."revision" <> (d ->> 'revision')::integer
      OR a."revision" > 2147483645 OR a."accessTokenExpiresAt" > clock_timestamp()+interval '30 seconds'
      OR coalesce(d ->> 'attemptId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN false; END IF;
    UPDATE public."GitLabUserAuthorization" SET "status"='refreshing', "refreshAttemptId"=(d ->> 'attemptId')::uuid,
      "refreshDeadline"=clock_timestamp()+interval '60 seconds', "updatedAt"=clock_timestamp() WHERE "id"=a."id";
    RETURN true;
  ELSIF action = 'commit' THEN
    IF a."status" <> 'refreshing' OR a."scope" <> 'api' OR a."revision" <> (d ->> 'revision')::integer
      OR a."revision" > 2147483645 OR a."externalUserId" <> d ->> 'externalUserId'
      OR a."refreshAttemptId"::text <> d ->> 'attemptId' OR a."refreshDeadline" IS NULL OR a."refreshDeadline" <= clock_timestamp()
      OR coalesce(d ->> 'login','') = '' OR length(d ->> 'login') > 256
      OR coalesce(d ->> 'encryptedAccessToken','') = '' OR coalesce(d ->> 'encryptedRefreshToken','') = ''
      OR (d ->> 'expiresAt')::timestamptz <= clock_timestamp() THEN RETURN false; END IF;
    UPDATE public."GitLabUserAuthorization" SET "status"='active', "revision"="revision"+1, "login"=d ->> 'login',
      "encryptedAccessToken"=d ->> 'encryptedAccessToken', "encryptedRefreshToken"=d ->> 'encryptedRefreshToken',
      "accessTokenExpiresAt"=(d ->> 'expiresAt')::timestamptz, "refreshAttemptId"=NULL, "refreshDeadline"=NULL,
      "updatedAt"=clock_timestamp() WHERE "id"=a."id";
    RETURN true;
  END IF;
  RAISE EXCEPTION 'gitlab_automation_transition_invalid' USING ERRCODE = '22023';
END
$gitlab_automation_transition$;

-- A failed rotating refresh must be invalidated even if its project or owner
-- was revoked in the meantime. The random, exact attempt is the capability.
CREATE FUNCTION public.rr_gitlab_automation_fail(p_authorization_id text, p_revision integer, p_external_user_id text, p_attempt_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $gitlab_automation_fail$
DECLARE owner_id text;
DECLARE affected integer;
BEGIN
  SELECT "userId" INTO owner_id FROM public."GitLabUserAuthorization" WHERE "id"=p_authorization_id;
  IF owner_id IS NULL THEN RETURN false; END IF;
  PERFORM 1 FROM public."User" WHERE "id"=owner_id FOR UPDATE;
  UPDATE public."GitLabUserAuthorization" SET "status"='reconnect-required', "encryptedAccessToken"=NULL,
    "encryptedRefreshToken"=NULL, "refreshAttemptId"=NULL, "refreshDeadline"=NULL, "updatedAt"=clock_timestamp()
  WHERE "id"=p_authorization_id AND "revision"=p_revision AND "externalUserId"=p_external_user_id
    AND "status"='refreshing' AND "refreshAttemptId"=p_attempt_id;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected = 1 THEN
    UPDATE public."GitLabProjectProvisioning" SET "phase"=CASE WHEN "phase"='completed' THEN 'suspended' ELSE 'repair_required' END,
      "updatedAt"=clock_timestamp() WHERE "authorizationId"=p_authorization_id AND "phase" NOT IN ('suspended','repair_required');
  END IF;
  RETURN affected = 1;
END
$gitlab_automation_fail$;

DO $owner_handoff$
DECLARE temporary_create boolean := false;
DECLARE schema_owner oid := pg_catalog.to_regrole('reviewrouter_release_schema_owner');
DECLARE table_owner oid := (SELECT relowner FROM pg_catalog.pg_class WHERE oid = 'public."RepositoryConnection"'::regclass);
BEGIN
  IF schema_owner IS NOT NULL AND (table_owner = schema_owner OR pg_catalog.pg_get_userbyid(table_owner) = 'reviewrouter') THEN
    IF NOT pg_catalog.has_schema_privilege(schema_owner, 'public', 'CREATE') THEN
      GRANT CREATE ON SCHEMA public TO reviewrouter_release_schema_owner;
      temporary_create := true;
    END IF;
    ALTER FUNCTION public.rr_gitlab_automation_lock(jsonb) OWNER TO reviewrouter_release_schema_owner;
    ALTER FUNCTION public.rr_gitlab_automation_transition(jsonb,text,jsonb) OWNER TO reviewrouter_release_schema_owner;
    ALTER FUNCTION public.rr_gitlab_automation_fail(text,integer,text,uuid) OWNER TO reviewrouter_release_schema_owner;
    IF temporary_create THEN REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner; END IF;
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_gitlab_automation_lock(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rr_gitlab_automation_transition(jsonb,text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rr_gitlab_automation_fail(text,integer,text,uuid) FROM PUBLIC;
COMMIT;
