-- Preserve the exclusive repository row lock without giving API table writes.
BEGIN;

CREATE FUNCTION public.rr_review_resolution_repository_lock(
  p_workspace_id text,
  p_repository_connection_id text
)
RETURNS TABLE (
  "id" text,
  "workspaceId" text,
  "scmRepositoryIdentityId" text,
  "lifecycleResolutionMode" text,
  "lifecycleResolutionActivatedAt" timestamp(3),
  "lifecycleResolutionActivationVersion" integer,
  "lifecycleResolutionWriterDigest" text,
  "lifecycleResolutionBootstrapJson" jsonb
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
  SELECT r."id", r."workspaceId", r."scmRepositoryIdentityId",
    r."lifecycleResolutionMode", r."lifecycleResolutionActivatedAt",
    r."lifecycleResolutionActivationVersion", r."lifecycleResolutionWriterDigest",
    r."lifecycleResolutionBootstrapJson"
  FROM public."RepositoryConnection" AS r
  WHERE r."workspaceId" = p_workspace_id AND r."id" = p_repository_connection_id
  FOR UPDATE OF r
$function$;

DO $resolution_repository_owner_handoff$
DECLARE temporary_create boolean := false;
DECLARE schema_owner oid := pg_catalog.to_regrole('reviewrouter_release_schema_owner');
BEGIN
  -- Standalone installations use their database owner and do not create the
  -- SaaS-only role. Transfer only when that role can actually perform the lock.
  IF schema_owner IS NOT NULL
     AND pg_catalog.has_table_privilege(schema_owner, 'public."RepositoryConnection"', 'SELECT')
     AND pg_catalog.has_column_privilege(schema_owner, 'public."RepositoryConnection"', 'id', 'UPDATE') THEN
    IF NOT pg_catalog.has_schema_privilege(schema_owner, 'public', 'CREATE') THEN
      GRANT CREATE ON SCHEMA public TO reviewrouter_release_schema_owner;
      temporary_create := true;
    END IF;
    ALTER FUNCTION public.rr_review_resolution_repository_lock(text, text)
      OWNER TO reviewrouter_release_schema_owner;
    IF temporary_create THEN
      REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner;
    END IF;
  ELSIF NOT pg_catalog.has_table_privilege(current_user, 'public."RepositoryConnection"', 'SELECT')
     OR NOT pg_catalog.has_column_privilege(current_user, 'public."RepositoryConnection"', 'id', 'UPDATE') THEN
    RAISE EXCEPTION 'review resolution function owner cannot lock repositories';
  END IF;
END $resolution_repository_owner_handoff$;

REVOKE ALL ON FUNCTION public.rr_review_resolution_repository_lock(text, text) FROM PUBLIC;
-- The canonical runtime ACL grants EXECUTE to the API role only.
COMMIT;
