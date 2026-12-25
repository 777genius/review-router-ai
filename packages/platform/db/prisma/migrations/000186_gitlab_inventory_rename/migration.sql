BEGIN;

-- Reconcile one project path and its installation anchor together. The OAuth
-- and SCM scope is rechecked under the existing worker custody locks.
CREATE FUNCTION public.rr_gitlab_inventory_rename(p jsonb, expected_last_sync timestamp without time zone,
  new_full_name text, new_name text, new_default_branch text, new_visibility text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $gitlab_inventory_rename$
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
      AND g."sourceBaseUrl" = 'https://gitlab.com' AND g."sourceKind" = 'project' AND g."status"::text = 'active'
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
$gitlab_inventory_rename$;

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
    ALTER FUNCTION public.rr_gitlab_inventory_rename(jsonb,timestamp without time zone,text,text,text,text)
      OWNER TO reviewrouter_release_schema_owner;
    IF temporary_create THEN REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner; END IF;
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_gitlab_inventory_rename(jsonb,timestamp without time zone,text,text,text,text) FROM PUBLIC;
COMMIT;
