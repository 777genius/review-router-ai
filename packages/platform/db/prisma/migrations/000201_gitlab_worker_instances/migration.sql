BEGIN;
SET LOCAL lock_timeout = '500ms';

-- The worker's view of self-managed instances. The registry tables stay
-- web-only: these routines return just what a background lease needs.

-- A refresh request that never left the process consumed nothing, so the grant
-- is handed back instead of being cleared.
CREATE FUNCTION public.rr_gitlab_automation_release(p_authorization_id text, p_revision integer, p_external_user_id text, p_attempt_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $release$
DECLARE owner_id text;
DECLARE affected integer;
BEGIN
  SELECT "userId" INTO owner_id FROM public."GitLabUserAuthorization" WHERE "id"=p_authorization_id;
  IF owner_id IS NULL THEN RETURN false; END IF;
  PERFORM 1 FROM public."User" WHERE "id"=owner_id FOR UPDATE;
  UPDATE public."GitLabUserAuthorization" SET "status"='active', "refreshAttemptId"=NULL,
    "refreshDeadline"=NULL, "updatedAt"=clock_timestamp()
  WHERE "id"=p_authorization_id AND "revision"=p_revision AND "externalUserId"=p_external_user_id
    AND "status"='refreshing' AND "refreshAttemptId"=p_attempt_id;
  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected = 1;
END
$release$;

-- Instance URLs that have at least one grant: what background sweeps may visit.
CREATE FUNCTION public.rr_gitlab_worker_instance_urls()
RETURNS SETOF text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $urls$
BEGIN
  RETURN QUERY SELECT i."baseUrl"::text FROM public."GitLabInstance" i
  WHERE i."disabledAt" IS NULL AND EXISTS (SELECT 1 FROM public."GitLabUserAuthorization" u
    WHERE u."sourceBaseUrl" = i."baseUrl" AND u."instanceAppId" IS NOT NULL)
  ORDER BY 1;
END
$urls$;

-- Every enabled instance: the ID token issuers the API trusts. A token setup
-- has no grant, yet its jobs still authenticate to the API.
CREATE FUNCTION public.rr_gitlab_api_instance_urls()
RETURNS SETOF text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $issuers$
BEGIN
  RETURN QUERY SELECT i."baseUrl"::text FROM public."GitLabInstance" i
  WHERE i."disabledAt" IS NULL ORDER BY 1;
END
$issuers$;

-- The one app an existing grant was issued through, never an app chosen by id.
CREATE FUNCTION public.rr_gitlab_worker_instance_app(p_authorization_id text)
RETURNS TABLE("instanceId" text, "baseUrl" text, "appId" text, "ownerUserId" text, "clientId" text, "encryptedClientSecret" text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $app$
BEGIN
  RETURN QUERY SELECT i."id", i."baseUrl"::text, a."id", a."ownerUserId", a."clientId"::text, a."encryptedClientSecret"
  FROM public."GitLabUserAuthorization" u
  JOIN public."GitLabInstanceApp" a ON a."id" = u."instanceAppId"
  JOIN public."GitLabInstance" i ON i."id" = a."instanceId" AND i."baseUrl" = u."sourceBaseUrl" AND i."disabledAt" IS NULL
  WHERE u."id" = p_authorization_id;
END
$app$;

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
    ALTER FUNCTION public.rr_gitlab_automation_release(text,integer,text,uuid) OWNER TO reviewrouter_release_schema_owner;
    ALTER FUNCTION public.rr_gitlab_worker_instance_urls() OWNER TO reviewrouter_release_schema_owner;
    ALTER FUNCTION public.rr_gitlab_worker_instance_app(text) OWNER TO reviewrouter_release_schema_owner;
    ALTER FUNCTION public.rr_gitlab_api_instance_urls() OWNER TO reviewrouter_release_schema_owner;
    IF temporary_create THEN REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner; END IF;
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_gitlab_automation_release(text,integer,text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rr_gitlab_worker_instance_urls() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rr_gitlab_worker_instance_app(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rr_gitlab_api_instance_urls() FROM PUBLIC;
COMMIT;
