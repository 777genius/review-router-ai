BEGIN;

-- Readiness only: the worker cannot read the project publisher credential.
CREATE FUNCTION public.rr_gitlab_activation_publisher_ready(p jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $gitlab_activation_publisher_ready$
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
      AND repository."workspaceId" = provision."workspaceId"
    JOIN public."ScmRepositoryIdentity" identity ON identity."scmRepositoryIdentityId" = repository."scmRepositoryIdentityId"
    WHERE provision."projectId" = p ->> 'projectId' AND provision."workspaceId" = p ->> 'workspaceId'
      AND provision."authorizationId" = a."id" AND provision."userId" = a."userId"
      AND provision."phase" = 'completed' AND credential."expiresAt" > clock_timestamp()
      AND repository."id" = p ->> 'repositoryConnectionId' AND NOT repository."archived"
      AND identity."version" = (p ->> 'bindingVersion')::integer
  );
END
$gitlab_activation_publisher_ready$;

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
    ALTER FUNCTION public.rr_gitlab_activation_publisher_ready(jsonb) OWNER TO reviewrouter_release_schema_owner;
    IF temporary_create THEN REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner; END IF;
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_gitlab_activation_publisher_ready(jsonb) FROM PUBLIC;
COMMIT;
