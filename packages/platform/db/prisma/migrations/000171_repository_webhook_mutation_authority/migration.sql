-- Repository webhooks retain their delivery fence and binding CAS without
-- granting runtime roles direct writes to repository authority columns.
BEGIN;

CREATE FUNCTION public.rr_repository_webhook_apply(
  p_delivery_id text, p_owner_hash text, p_app_identity_hash text,
  p_generation bigint, p_payload_hash text,
  p_repository_id text, p_workspace_id text, p_installation_id text,
  p_identity_id text, p_expected_synced_at timestamp without time zone,
  p_expected_selected boolean, p_next_synced_at timestamp without time zone,
  p_mutation jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE receipt record;
DECLARE target record;
DECLARE fields jsonb;
DECLARE field record;
DECLARE affected integer;
BEGIN
  -- Same lock and order as the outer fenced effect: global, delivery, fence.
  -- The transaction marker is issued only after that effect locks its receipt.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    '2bfcfa2a4fc2694a76c0ba699e20fed14847c4960fa602dd24c18a1f84370d6e', 0));
  SELECT delivery."action", delivery."installationId",
    delivery."normalizedEvent" ->> 'repositoryId' AS repository_id
    INTO receipt
  FROM public."GitHubWebhookDelivery" AS delivery
  JOIN public."GitHubWebhookFence" AS fence USING ("deliveryId")
  WHERE delivery."deliveryId" = p_delivery_id
    AND delivery."eventName" = 'repository' AND delivery."action" IS NOT NULL
    AND delivery."status" = 'processing' AND delivery."payloadHash" = p_payload_hash
    AND fence."ownerHash" = p_owner_hash AND fence."appIdentityHash" = p_app_identity_hash
    AND fence."generation" = p_generation AND fence."leaseUntil" > pg_catalog.clock_timestamp()
    AND fence."effectTransactionId" = pg_catalog.txid_current();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'repository_webhook_fence_invalid';
  END IF;
  IF p_mutation IS NULL OR pg_catalog.jsonb_typeof(p_mutation) <> 'object'
     OR pg_catalog.jsonb_typeof(p_mutation -> 'kind') IS DISTINCT FROM 'string'
     OR p_expected_selected IS NULL OR p_next_synced_at IS NULL THEN
    RAISE EXCEPTION 'repository_webhook_mutation_invalid' USING ERRCODE = '22023';
  END IF;

  SELECT repository."githubRepositoryId", repository."selected" INTO target
  FROM public."RepositoryConnection" AS repository
  WHERE repository."id" = p_repository_id AND repository."workspaceId" = p_workspace_id
    AND repository."installationId" IS NOT DISTINCT FROM p_installation_id
    AND repository."scmRepositoryIdentityId" IS NOT DISTINCT FROM p_identity_id
    AND repository."lastSyncedAt" IS NOT DISTINCT FROM p_expected_synced_at
    AND repository."selected" = p_expected_selected
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'repository_webhook_binding_cas_failed';
  END IF;
  IF target."githubRepositoryId" IS NULL
     OR receipt.repository_id IS DISTINCT FROM target."githubRepositoryId"::text THEN
    RAISE EXCEPTION 'repository_webhook_identity_mismatch';
  END IF;

  IF p_mutation ->> 'kind' = 'unselect' THEN
    IF p_mutation <> '{"kind":"unselect"}'::jsonb THEN
      RAISE EXCEPTION 'repository_webhook_mutation_invalid' USING ERRCODE = '22023';
    END IF;
    -- A changed installation is itself a reason to revoke existing authority.
    -- An already-unselected row keeps its original timestamp, as before.
    IF NOT target."selected" THEN RETURN 0; END IF;
    UPDATE public."RepositoryConnection" SET "selected" = false,
      "lastSyncedAt" = p_next_synced_at,
      "updatedAt" = pg_catalog.statement_timestamp() AT TIME ZONE 'UTC'
    WHERE "id" = p_repository_id;
  ELSIF p_mutation ->> 'kind' = 'metadata' THEN
    fields := p_mutation -> 'fields';
    IF p_mutation - ARRAY['kind','fields'] <> '{}'::jsonb
       OR pg_catalog.jsonb_typeof(fields) IS DISTINCT FROM 'object'
       OR fields = '{}'::jsonb OR receipt."action" IN ('deleted', 'transferred')
       OR (p_expected_synced_at IS NOT NULL AND p_next_synced_at < p_expected_synced_at)
       OR NOT EXISTS (
         SELECT 1 FROM public."GitHubInstallation" AS installation
         WHERE installation."id" = p_installation_id
           AND installation."workspaceId" = p_workspace_id
           AND installation."githubInstallationId" = receipt."installationId"
       ) THEN
      RAISE EXCEPTION 'repository_webhook_mutation_invalid' USING ERRCODE = '22023';
    END IF;
    FOR field IN SELECT key, value FROM pg_catalog.jsonb_each(fields) LOOP
      IF field.key IN ('owner','name','fullName','defaultBranch') THEN
        IF pg_catalog.jsonb_typeof(field.value) <> 'string' OR field.value #>> '{}' = '' THEN
          RAISE EXCEPTION 'repository_webhook_mutation_invalid' USING ERRCODE = '22023';
        END IF;
      ELSIF field.key = 'visibility' THEN
        IF pg_catalog.jsonb_typeof(field.value) <> 'string'
           OR field.value #>> '{}' NOT IN ('public','private','internal') THEN
          RAISE EXCEPTION 'repository_webhook_mutation_invalid' USING ERRCODE = '22023';
        END IF;
      ELSIF field.key = 'archived' THEN
        IF pg_catalog.jsonb_typeof(field.value) <> 'boolean' THEN
          RAISE EXCEPTION 'repository_webhook_mutation_invalid' USING ERRCODE = '22023';
        END IF;
      ELSIF field.key = 'stargazersCount' THEN
        IF pg_catalog.jsonb_typeof(field.value) <> 'number'
           OR field.value #>> '{}' !~ '^(0|[1-9][0-9]*)$'
           OR (field.value #>> '{}')::numeric > 2147483647 THEN
          RAISE EXCEPTION 'repository_webhook_mutation_invalid' USING ERRCODE = '22023';
        END IF;
      ELSE
        RAISE EXCEPTION 'repository_webhook_mutation_invalid' USING ERRCODE = '22023';
      END IF;
    END LOOP;
    -- Presence, not COALESCE, preserves the handler's same-second partial mask.
    UPDATE public."RepositoryConnection" SET
      "owner" = CASE WHEN fields ? 'owner' THEN fields ->> 'owner' ELSE "owner" END,
      "name" = CASE WHEN fields ? 'name' THEN fields ->> 'name' ELSE "name" END,
      "fullName" = CASE WHEN fields ? 'fullName' THEN fields ->> 'fullName' ELSE "fullName" END,
      "defaultBranch" = CASE WHEN fields ? 'defaultBranch' THEN fields ->> 'defaultBranch' ELSE "defaultBranch" END,
      "visibility" = CASE WHEN fields ? 'visibility' THEN (fields ->> 'visibility')::public."RepositoryVisibility" ELSE "visibility" END,
      "archived" = CASE WHEN fields ? 'archived' THEN (fields ->> 'archived')::boolean ELSE "archived" END,
      "stargazersCount" = CASE WHEN fields ? 'stargazersCount' THEN (fields ->> 'stargazersCount')::integer ELSE "stargazersCount" END,
      "lastSyncedAt" = p_next_synced_at,
      "updatedAt" = pg_catalog.statement_timestamp() AT TIME ZONE 'UTC'
    WHERE "id" = p_repository_id;
  ELSE
    RAISE EXCEPTION 'repository_webhook_mutation_invalid' USING ERRCODE = '22023';
  END IF;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN RAISE EXCEPTION 'repository_webhook_binding_cas_failed'; END IF;
  RETURN affected;
END
$function$;

DO $owner_handoff$
DECLARE temporary_create boolean := false;
DECLARE schema_owner oid := pg_catalog.to_regrole('reviewrouter_release_schema_owner');
DECLARE repository_owner oid := (SELECT relowner FROM pg_catalog.pg_class
  WHERE oid = 'public."RepositoryConnection"'::regclass);
DECLARE column_name text;
BEGIN
  -- Preserve the qualified legacy-owner handoff and standalone-owner behavior.
  IF schema_owner IS NOT NULL AND (
    repository_owner = schema_owner OR
    pg_catalog.pg_get_userbyid(repository_owner) = 'reviewrouter'
  ) THEN
    IF NOT pg_catalog.has_schema_privilege(schema_owner, 'public', 'CREATE') THEN
      GRANT CREATE ON SCHEMA public TO reviewrouter_release_schema_owner;
      temporary_create := true;
    END IF;
    ALTER FUNCTION public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)
      OWNER TO reviewrouter_release_schema_owner;
    IF temporary_create THEN
      REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner;
    END IF;
  ELSE
    IF NOT pg_catalog.has_table_privilege(current_user, 'public."RepositoryConnection"', 'SELECT')
       OR NOT pg_catalog.has_table_privilege(current_user, 'public."GitHubInstallation"', 'SELECT')
       OR NOT pg_catalog.has_table_privilege(current_user, 'public."GitHubWebhookDelivery"', 'SELECT')
       OR NOT pg_catalog.has_table_privilege(current_user, 'public."GitHubWebhookFence"', 'SELECT') THEN
      RAISE EXCEPTION 'repository webhook function owner lacks required authority';
    END IF;
    FOREACH column_name IN ARRAY ARRAY['owner','name','fullName','defaultBranch','visibility',
      'archived','stargazersCount','selected','lastSyncedAt','updatedAt'] LOOP
      IF NOT pg_catalog.has_column_privilege(current_user, 'public."RepositoryConnection"', column_name, 'UPDATE') THEN
        RAISE EXCEPTION 'repository webhook function owner lacks required authority';
      END IF;
    END LOOP;
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb) FROM PUBLIC;
COMMIT;
