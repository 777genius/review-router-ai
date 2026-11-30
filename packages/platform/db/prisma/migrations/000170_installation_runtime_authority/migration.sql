-- Narrow installation operations for runtime roles without exposing tenant anchors
-- or repository selection columns to direct writes.
BEGIN;

CREATE FUNCTION public.rr_installation_inventory_advance(
  p_installation_id text, p_workspace_id text, p_generation bigint
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE affected integer;
DECLARE issued_generation bigint;
DECLARE generation_was_issued boolean;
BEGIN
  -- Match acquireCurrentScopeGuards(global, exclusive), including callers that
  -- invoke the helper directly. This lock is serialization, not authorization.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    '2bfcfa2a4fc2694a76c0ba699e20fed14847c4960fa602dd24c18a1f84370d6e', 0));
  SELECT last_value, is_called INTO issued_generation, generation_was_issued
    FROM public."RepositoryInventoryGeneration";
  IF p_generation IS NULL OR p_generation <= 0 OR NOT generation_was_issued
     OR p_generation > issued_generation THEN
    RAISE EXCEPTION 'repository_inventory_generation_invalid' USING ERRCODE = '22023';
  END IF;
  UPDATE public."GitHubInstallation" SET
    "inventoryGeneration" = p_generation,
    "updatedAt" = pg_catalog.statement_timestamp() AT TIME ZONE 'UTC'
  WHERE "id" = p_installation_id AND "workspaceId" = p_workspace_id
    AND "inventoryGeneration" < p_generation;
  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected = 1;
END
$function$;

CREATE FUNCTION public.rr_removed_installation_unselect_repositories(
  p_installation_id text
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE affected bigint;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    '2bfcfa2a4fc2694a76c0ba699e20fed14847c4960fa602dd24c18a1f84370d6e', 0));
  UPDATE public."RepositoryConnection" AS repository SET
    "selected" = false,
    "updatedAt" = pg_catalog.statement_timestamp() AT TIME ZONE 'UTC'
  WHERE repository."installationId" = p_installation_id
    AND EXISTS (
      SELECT 1 FROM public."GitHubInstallation" AS installation
      WHERE installation."id" = p_installation_id
        AND installation."status" = 'removed'
    );
  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END
$function$;

DO $owner_handoff$
DECLARE temporary_create boolean := false;
DECLARE schema_owner oid := pg_catalog.to_regrole('reviewrouter_release_schema_owner');
DECLARE installation_owner oid := (SELECT relowner FROM pg_catalog.pg_class
  WHERE oid = 'public."GitHubInstallation"'::regclass);
BEGIN
  -- The production legacy owner is handled by its qualified post-ACL step.
  -- Standalone databases keep the migration/table owner, without SaaS roles.
  IF schema_owner IS NOT NULL AND (
    installation_owner = schema_owner OR
    pg_catalog.pg_get_userbyid(installation_owner) = 'reviewrouter'
  ) THEN
    IF NOT pg_catalog.has_schema_privilege(schema_owner, 'public', 'CREATE') THEN
      GRANT CREATE ON SCHEMA public TO reviewrouter_release_schema_owner;
      temporary_create := true;
    END IF;
    ALTER FUNCTION public.rr_installation_inventory_advance(text,text,bigint)
      OWNER TO reviewrouter_release_schema_owner;
    ALTER FUNCTION public.rr_removed_installation_unselect_repositories(text)
      OWNER TO reviewrouter_release_schema_owner;
    IF temporary_create THEN
      REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner;
    END IF;
  ELSIF NOT pg_catalog.has_table_privilege(current_user, 'public."GitHubInstallation"', 'SELECT')
     OR NOT pg_catalog.has_column_privilege(current_user, 'public."GitHubInstallation"', 'inventoryGeneration', 'UPDATE')
     OR NOT pg_catalog.has_column_privilege(current_user, 'public."GitHubInstallation"', 'updatedAt', 'UPDATE')
     OR NOT pg_catalog.has_table_privilege(current_user, 'public."RepositoryConnection"', 'SELECT')
     OR NOT pg_catalog.has_column_privilege(current_user, 'public."RepositoryConnection"', 'selected', 'UPDATE')
     OR NOT pg_catalog.has_column_privilege(current_user, 'public."RepositoryConnection"', 'updatedAt', 'UPDATE')
     OR NOT pg_catalog.has_sequence_privilege(current_user, 'public."RepositoryInventoryGeneration"', 'SELECT') THEN
    RAISE EXCEPTION 'installation function owner lacks required authority';
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_installation_inventory_advance(text,text,bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rr_removed_installation_unselect_repositories(text) FROM PUBLIC;
COMMIT;
