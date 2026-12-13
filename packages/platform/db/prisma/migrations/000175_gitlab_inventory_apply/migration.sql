-- The GitLab install wizard runs in the web process and records the selected
-- projects in RepositoryConnection, which stays read-only for runtime roles.
-- One owner-controlled definer applies one GitLab inventory snapshot for one
-- GitLab installation of one workspace: it validates the whole snapshot, only
-- deselects and upserts provider = 'gitlab' rows of that installation, never
-- moves a row to another workspace or installation, never deletes, and never
-- writes GitHub, SCM identity, lifecycle or inventory-generation columns.
-- No runtime role gets EXECUTE here; the runtime grant is a separate step.
BEGIN;

CREATE FUNCTION public.rr_gitlab_inventory_apply(
  p_workspace_id text,
  p_gitlab_installation_id text,
  p_source_base_url text,
  p_snapshot_at timestamp without time zone,
  p_selected_project_ids jsonb,
  p_projects jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
-- Every application object below is schema-qualified; no writable schema is
-- searched, and pg_temp comes last so a caller cannot shadow catalog objects.
SET search_path = pg_catalog, pg_temp
AS $gitlab_inventory_apply_body$
DECLARE
  selected_ids text[];
  project jsonb;
  project_id text;
  project_full_name text;
  installation_workspace_id text;
  installation_source_base_url text;
  existing_id text;
  existing_workspace_id text;
  existing_installation_id text;
  written_at timestamp without time zone :=
    pg_catalog.statement_timestamp() AT TIME ZONE 'UTC';
  affected integer;
  applied integer := 0;
BEGIN
  -- Validate the complete snapshot before the first write. Every check is a
  -- separate statement: SQL does not promise left-to-right OR evaluation.
  IF p_workspace_id IS NULL OR p_gitlab_installation_id IS NULL
     OR p_source_base_url IS NULL OR p_snapshot_at IS NULL
     OR p_selected_project_ids IS NULL OR p_projects IS NULL THEN
    RAISE EXCEPTION 'gitlab_inventory_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF length(p_workspace_id) NOT BETWEEN 1 AND 255
     OR btrim(p_workspace_id) <> p_workspace_id
     OR length(p_gitlab_installation_id) NOT BETWEEN 1 AND 255
     OR btrim(p_gitlab_installation_id) <> p_gitlab_installation_id
     OR length(p_source_base_url) > 2048
     OR p_source_base_url !~ '^https?://[^[:space:][:cntrl:]]+$'
     -- A GitLab row must never alias the GitHub source of GitHub repositories.
     OR p_source_base_url = 'https://github.com'
     OR NOT isfinite(p_snapshot_at)
     OR jsonb_typeof(p_selected_project_ids) <> 'array'
     OR jsonb_typeof(p_projects) <> 'array' THEN
    RAISE EXCEPTION 'gitlab_inventory_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_selected_project_ids) NOT BETWEEN 1 AND 10000
     OR jsonb_array_length(p_projects) > jsonb_array_length(p_selected_project_ids)
     OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(p_selected_project_ids) AS element(value)
       WHERE jsonb_typeof(element.value) <> 'string'
     ) THEN
    RAISE EXCEPTION 'gitlab_inventory_input_invalid' USING ERRCODE = '22023';
  END IF;
  selected_ids := ARRAY(
    SELECT element.value FROM jsonb_array_elements_text(p_selected_project_ids) AS element(value)
  );
  IF EXISTS (SELECT 1 FROM unnest(selected_ids) AS id(value) WHERE id.value !~ '^[1-9][0-9]{0,19}$')
     OR (SELECT count(DISTINCT id.value) FROM unnest(selected_ids) AS id(value))
        <> cardinality(selected_ids) THEN
    RAISE EXCEPTION 'gitlab_inventory_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_projects) AS element(value)
    WHERE jsonb_typeof(element.value) <> 'object'
  ) THEN
    RAISE EXCEPTION 'gitlab_inventory_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_projects) AS element(value)
    WHERE ARRAY(SELECT key FROM jsonb_object_keys(element.value) AS keys(key) ORDER BY key COLLATE "C")
          IS DISTINCT FROM ARRAY['archived','defaultBranch','externalRepositoryId',
            'fullName','name','owner','setupStatus','visibility']
       OR jsonb_typeof(element.value -> 'externalRepositoryId') IS DISTINCT FROM 'string'
       OR jsonb_typeof(element.value -> 'owner') IS DISTINCT FROM 'string'
       OR jsonb_typeof(element.value -> 'name') IS DISTINCT FROM 'string'
       OR jsonb_typeof(element.value -> 'fullName') IS DISTINCT FROM 'string'
       OR jsonb_typeof(element.value -> 'defaultBranch') IS DISTINCT FROM 'string'
       OR jsonb_typeof(element.value -> 'visibility') IS DISTINCT FROM 'string'
       OR jsonb_typeof(element.value -> 'setupStatus') IS DISTINCT FROM 'string'
       OR jsonb_typeof(element.value -> 'archived') IS DISTINCT FROM 'boolean'
  ) THEN
    RAISE EXCEPTION 'gitlab_inventory_input_invalid' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_projects) AS element(value)
    CROSS JOIN LATERAL (VALUES
      (element.value ->> 'owner'), (element.value ->> 'name'),
      (element.value ->> 'fullName'), (element.value ->> 'defaultBranch')
    ) AS field(value)
    WHERE btrim(field.value) = '' OR length(field.value) > 1024
       OR field.value ~ '[[:cntrl:]]'
  ) OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_projects) AS element(value)
    WHERE NOT ((element.value ->> 'externalRepositoryId') = ANY (selected_ids))
       OR (element.value ->> 'visibility') NOT IN ('public', 'private', 'internal')
       OR (element.value ->> 'setupStatus') NOT IN
          ('configured', 'setup_pr_open', 'needs_attention')
  ) OR (
    SELECT count(DISTINCT element.value ->> 'externalRepositoryId') <> count(*)
        OR count(DISTINCT element.value ->> 'fullName') <> count(*)
    FROM jsonb_array_elements(p_projects) AS element(value)
  ) THEN
    RAISE EXCEPTION 'gitlab_inventory_input_invalid' USING ERRCODE = '22023';
  END IF;

  -- The installation is the tenant anchor of every row written below. Lock it
  -- so a concurrent move cannot separate it from the rows before commit.
  SELECT installation."workspaceId", installation."sourceBaseUrl"
    INTO installation_workspace_id, installation_source_base_url
    FROM public."GitLabInstallation" AS installation
    WHERE installation."id" = p_gitlab_installation_id
    FOR SHARE;
  IF NOT FOUND
     OR installation_workspace_id IS DISTINCT FROM p_workspace_id
     OR installation_source_base_url IS DISTINCT FROM p_source_base_url THEN
    RAISE EXCEPTION 'gitlab_inventory_installation_forbidden' USING ERRCODE = '42501';
  END IF;

  -- A full replacement snapshot: this installation's projects that the user no
  -- longer selected stay owned by it, but are no longer selected.
  UPDATE public."RepositoryConnection" AS repository SET
    "selected" = false,
    "lastSyncedAt" = p_snapshot_at,
    "updatedAt" = written_at
  WHERE repository."provider" = 'gitlab'::public."ScmProvider"
    AND repository."workspaceId" = p_workspace_id
    AND repository."gitlabInstallationId" = p_gitlab_installation_id
    AND repository."externalRepositoryId" <> ALL (selected_ids);

  -- Deterministic order keeps concurrent snapshots from deadlocking each other.
  FOR project IN
    SELECT element.value FROM jsonb_array_elements(p_projects) AS element(value)
    ORDER BY element.value ->> 'externalRepositoryId'
  LOOP
    project_id := project ->> 'externalRepositoryId';
    project_full_name := project ->> 'fullName';
    SELECT repository."id", repository."workspaceId", repository."gitlabInstallationId"
      INTO existing_id, existing_workspace_id, existing_installation_id
      FROM public."RepositoryConnection" AS repository
      WHERE repository."provider" = 'gitlab'::public."ScmProvider"
        AND repository."externalRepositoryId" = project_id
        AND repository."sourceBaseUrl" = p_source_base_url
      FOR UPDATE;
    IF FOUND THEN
      IF existing_workspace_id IS DISTINCT FROM p_workspace_id THEN
        RAISE EXCEPTION 'gitlab_repository_already_owned' USING ERRCODE = 'RRGL1';
      END IF;
      -- Moving a row to another installation re-parents it, which the
      -- runtime referential guard forbids. Refuse it explicitly instead.
      IF existing_installation_id IS DISTINCT FROM p_gitlab_installation_id THEN
        RAISE EXCEPTION 'gitlab_repository_installation_conflict' USING ERRCODE = 'RRGL2';
      END IF;
    ELSE
      existing_id := NULL;
    END IF;
    IF EXISTS (
      SELECT 1 FROM public."RepositoryConnection" AS repository
      WHERE repository."workspaceId" = p_workspace_id
        AND repository."provider" = 'gitlab'::public."ScmProvider"
        AND repository."sourceBaseUrl" = p_source_base_url
        AND repository."fullName" = project_full_name
        AND repository."externalRepositoryId" <> project_id
    ) THEN
      RAISE EXCEPTION 'gitlab_repository_full_name_conflict' USING ERRCODE = 'RRGL3';
    END IF;
    BEGIN
      IF existing_id IS NOT NULL THEN
        UPDATE public."RepositoryConnection" AS repository SET
          "owner" = project ->> 'owner',
          "name" = project ->> 'name',
          "fullName" = project_full_name,
          "defaultBranch" = project ->> 'defaultBranch',
          "visibility" = (project ->> 'visibility')::public."RepositoryVisibility",
          "archived" = (project ->> 'archived')::boolean,
          "selected" = true,
          "setupStatus" = (project ->> 'setupStatus')::public."RepositorySetupStatus",
          "lastSyncedAt" = p_snapshot_at,
          "updatedAt" = written_at
        WHERE repository."id" = existing_id
          AND repository."workspaceId" = p_workspace_id
          AND repository."provider" = 'gitlab'::public."ScmProvider"
          AND repository."gitlabInstallationId" = p_gitlab_installation_id;
        GET DIAGNOSTICS affected = ROW_COUNT;
        IF affected <> 1 THEN
          RAISE EXCEPTION 'gitlab_repository_already_owned' USING ERRCODE = 'RRGL1';
        END IF;
      ELSE
        -- Prisma generates cuid ids on the client; keep the same shape.
        INSERT INTO public."RepositoryConnection" (
          "id", "workspaceId", "provider", "sourceBaseUrl", "externalRepositoryId",
          "gitlabInstallationId", "owner", "name", "fullName", "defaultBranch",
          "visibility", "selected", "archived", "setupStatus", "lastSyncedAt",
          "createdAt", "updatedAt"
        ) VALUES (
          'c' || substr(encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex'), 1, 24),
          p_workspace_id, 'gitlab'::public."ScmProvider", p_source_base_url, project_id,
          p_gitlab_installation_id, project ->> 'owner', project ->> 'name',
          project_full_name, project ->> 'defaultBranch',
          (project ->> 'visibility')::public."RepositoryVisibility", true,
          (project ->> 'archived')::boolean,
          (project ->> 'setupStatus')::public."RepositorySetupStatus",
          p_snapshot_at, written_at, written_at
        );
      END IF;
    EXCEPTION WHEN unique_violation THEN
      -- A concurrent writer committed first. Report which ownership rule lost.
      IF EXISTS (
        SELECT 1 FROM public."RepositoryConnection" AS repository
        WHERE repository."provider" = 'gitlab'::public."ScmProvider"
          AND repository."externalRepositoryId" = project_id
          AND repository."sourceBaseUrl" = p_source_base_url
          AND repository."workspaceId" <> p_workspace_id
      ) THEN
        RAISE EXCEPTION 'gitlab_repository_already_owned' USING ERRCODE = 'RRGL1';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public."RepositoryConnection" AS repository
        WHERE repository."provider" = 'gitlab'::public."ScmProvider"
          AND repository."externalRepositoryId" = project_id
          AND repository."sourceBaseUrl" = p_source_base_url
          AND repository."gitlabInstallationId" IS DISTINCT FROM p_gitlab_installation_id
      ) THEN
        RAISE EXCEPTION 'gitlab_repository_installation_conflict' USING ERRCODE = 'RRGL2';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public."RepositoryConnection" AS repository
        WHERE repository."workspaceId" = p_workspace_id
          AND repository."provider" = 'gitlab'::public."ScmProvider"
          AND repository."sourceBaseUrl" = p_source_base_url
          AND repository."fullName" = project_full_name
          AND repository."externalRepositoryId" <> project_id
      ) THEN
        RAISE EXCEPTION 'gitlab_repository_full_name_conflict' USING ERRCODE = 'RRGL3';
      END IF;
      RAISE;
    END;
    applied := applied + 1;
  END LOOP;
  RETURN applied;
END
$gitlab_inventory_apply_body$;

DO $owner_handoff$
DECLARE temporary_create boolean := false;
DECLARE schema_owner oid := pg_catalog.to_regrole('reviewrouter_release_schema_owner');
DECLARE repository_owner oid := (SELECT relowner FROM pg_catalog.pg_class
  WHERE oid = 'public."RepositoryConnection"'::regclass);
DECLARE column_name text;
BEGIN
  -- Compose runs migrations and the wizard as the same table-owning
  -- superuser. Use its existing rights without lending them to other callers.
  IF current_user = 'reviewrouter' AND pg_catalog.to_regrole('reviewrouter_web') IS NULL
     AND EXISTS (SELECT 1 FROM pg_catalog.pg_roles
                 WHERE oid = repository_owner AND rolname = current_user AND rolsuper) THEN
    ALTER FUNCTION public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb)
      SECURITY INVOKER;
  END IF;
  -- Preserve the qualified legacy-owner handoff and standalone-owner behavior.
  -- The production legacy owner is completed by its qualified post-ACL step.
  IF schema_owner IS NOT NULL AND (
    repository_owner = schema_owner OR
    pg_catalog.pg_get_userbyid(repository_owner) = 'reviewrouter'
  ) THEN
    IF NOT pg_catalog.has_schema_privilege(schema_owner, 'public', 'CREATE') THEN
      GRANT CREATE ON SCHEMA public TO reviewrouter_release_schema_owner;
      temporary_create := true;
    END IF;
    ALTER FUNCTION public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb)
      OWNER TO reviewrouter_release_schema_owner;
    IF temporary_create THEN
      REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner;
    END IF;
  ELSE
    -- Standalone databases keep the migration/table owner, without SaaS roles.
    -- Row locks need UPDATE on the locked GitLabInstallation as well.
    IF NOT pg_catalog.has_table_privilege(current_user, 'public."RepositoryConnection"', 'SELECT')
       OR NOT pg_catalog.has_table_privilege(current_user, 'public."GitLabInstallation"', 'SELECT')
       OR NOT pg_catalog.has_any_column_privilege(current_user, 'public."GitLabInstallation"', 'UPDATE') THEN
      RAISE EXCEPTION 'gitlab inventory function owner lacks required authority';
    END IF;
    FOREACH column_name IN ARRAY ARRAY['id','workspaceId','provider','sourceBaseUrl',
      'externalRepositoryId','gitlabInstallationId','owner','name','fullName','defaultBranch',
      'visibility','selected','archived','setupStatus','lastSyncedAt','createdAt','updatedAt'] LOOP
      IF NOT pg_catalog.has_column_privilege(current_user, 'public."RepositoryConnection"', column_name, 'INSERT') THEN
        RAISE EXCEPTION 'gitlab inventory function owner lacks required authority';
      END IF;
    END LOOP;
    FOREACH column_name IN ARRAY ARRAY['owner','name','fullName','defaultBranch','visibility',
      'archived','selected','setupStatus','lastSyncedAt','updatedAt'] LOOP
      IF NOT pg_catalog.has_column_privilege(current_user, 'public."RepositoryConnection"', column_name, 'UPDATE') THEN
        RAISE EXCEPTION 'gitlab inventory function owner lacks required authority';
      END IF;
    END LOOP;
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb) FROM PUBLIC;
COMMIT;
