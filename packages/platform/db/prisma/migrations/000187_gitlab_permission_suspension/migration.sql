BEGIN;

-- A definite provider denial pauses the same managed project only. Temporary
-- provider failures must never be translated into this operation.
CREATE FUNCTION public.rr_gitlab_project_suspend(p jsonb, expected_last_sync timestamp without time zone)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $gitlab_project_suspend$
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
    WHERE "projectId" = p ->> 'projectId' AND "workspaceId" = p ->> 'workspaceId'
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
$gitlab_project_suspend$;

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
    ALTER FUNCTION public.rr_gitlab_project_suspend(jsonb,timestamp without time zone) OWNER TO reviewrouter_release_schema_owner;
    IF temporary_create THEN REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner; END IF;
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_gitlab_project_suspend(jsonb,timestamp without time zone) FROM PUBLIC;
COMMIT;
