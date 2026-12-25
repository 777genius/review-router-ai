BEGIN;

-- Lock only the selected project's current authority, without exposing OAuth
-- ciphertext or granting API UPDATE on tenant ownership tables. The locks live
-- until the caller's transaction commits its existing outbox event.
CREATE FUNCTION public.rr_gitlab_webhook_scope(p_project_id text)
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
    JOIN public."WorkspaceMember" m ON m."workspaceId" = r."workspaceId" AND m."userId" = p."userId"
    JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
      AND s."currentWorkspaceId" = r."workspaceId" AND s."currentRepositoryConnectionId" = r."id"
      AND s."provider"::text = 'gitlab' AND s."normalizedSourceBaseUrl" = 'https://gitlab.com'
      AND s."externalRepositoryId" = r."externalRepositoryId" AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
    WHERE r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com' AND r."externalRepositoryId" = p_project_id
      AND r."selected" AND NOT r."archived" AND g."status"::text = 'active'
      AND p."phase" = 'completed' AND p."accountId" IS NOT NULL
      AND u."sourceBaseUrl" = 'https://gitlab.com' AND u."status" IN ('active','refreshing') AND u."scope" = 'api'
      AND m."role"::text IN ('owner','admin')
    FOR SHARE OF r, g, p, u, m, s;
  GET DIAGNOSTICS found_count = ROW_COUNT;
  IF found_count > 0 THEN RETURN; END IF;

  IF EXISTS (
    SELECT 1 FROM public."RepositoryConnection" r
    JOIN public."GitLabInstallation" g ON g."id" = r."gitlabInstallationId" AND g."workspaceId" = r."workspaceId"
    JOIN public."GitLabProjectProvisioning" p ON p."projectId" = r."externalRepositoryId" AND p."workspaceId" = r."workspaceId"
    JOIN public."GitLabUserAuthorization" u ON u."id" = p."authorizationId" AND u."userId" = p."userId"
    WHERE r."provider"::text = 'gitlab' AND r."sourceBaseUrl" = 'https://gitlab.com' AND r."externalRepositoryId" = p_project_id
      AND (NOT r."selected" OR r."archived" OR g."status"::text <> 'active'
        OR p."phase" IN ('suspended','repair_required') OR u."status" NOT IN ('active','refreshing')
        OR NOT EXISTS (SELECT 1 FROM public."WorkspaceMember" m WHERE m."workspaceId" = r."workspaceId"
          AND m."userId" = p."userId" AND m."role"::text IN ('owner','admin')))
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
    ALTER FUNCTION public.rr_gitlab_webhook_scope(text) OWNER TO reviewrouter_release_schema_owner;
    IF temporary_create THEN REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner; END IF;
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_gitlab_webhook_scope(text) FROM PUBLIC;
COMMIT;
