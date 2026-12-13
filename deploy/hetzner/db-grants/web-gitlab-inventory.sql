\set ON_ERROR_STOP on
-- The GitLab install wizard runs in the web process and records the selected
-- projects in RepositoryConnection. The canonical runtime ACL applied after
-- every release migration (scripts/run-codex-rotating-release-migration.mjs)
-- makes that table read-only for api, web and worker, so the wizard fails with
-- "permission denied for table RepositoryConnection" on production.
-- Apply this after the canonical ACL (and after worker-repository-sync.sql) of
-- every release, as the database owner session.
--
-- Least privilege: web gets no table or column write privilege. It gets
-- EXECUTE on exactly one owner-controlled SECURITY DEFINER routine that applies
-- one GitLab inventory snapshot for one GitLab installation of one workspace:
-- it only deselects and upserts provider = 'gitlab' rows of that installation,
-- never moves a row to another workspace or installation, never deletes, and
-- never writes GitHub, SCM identity, lifecycle or inventory-generation columns.
-- The canonical ACL does not know this routine and revokes its EXECUTE again on
-- each release, which is why this file must run after it every time.
--
-- Same shape as worker-repository-sync.sql: hold the activation fence as a
-- SESSION advisory lock, first commit the EXECUTE denial, then verify (or
-- initially create) the exact routine before granting EXECUTE again. An
-- existing routine is only verified, never replaced or repaired.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5000ms';
SET LOCAL statement_timeout = '120000ms';
SELECT pg_catalog.pg_advisory_lock(1381126735, 1129271120);
SET LOCAL ROLE reviewrouter;
DO $pre_revoke$
BEGIN
  IF current_database() <> 'review_router_dimy' THEN
    RAISE EXCEPTION 'unexpected database %', current_database();
  END IF;
END
$pre_revoke$;
-- Table revokes do not deny SECURITY DEFINER calls. Commit the runtime denial
-- before any integrity check, so a refused or tampered routine cannot keep a
-- previous EXECUTE grant.
DO $revoke_gitlab_inventory_execute$
DECLARE routine record;
BEGIN
  FOR routine IN
    SELECT oid, proowner FROM pg_catalog.pg_proc
    WHERE oid = pg_catalog.to_regprocedure(
      'public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb)')
  LOOP
    IF routine.proowner <> current_user::regrole THEN
      -- Use only the installation session's existing authority; never grant
      -- role membership or change an unverified routine's body or ownership.
      EXECUTE 'SET LOCAL ROLE NONE';
      IF current_user <> session_user OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolsuper
      ) THEN RAISE EXCEPTION 'authorized superuser session required for gitlab inventory routine denial'; END IF;
    END IF;
    EXECUTE pg_catalog.format(
      'REVOKE ALL ON FUNCTION %s FROM PUBLIC, reviewrouter_api, reviewrouter_web, reviewrouter_worker, reviewrouter_codex_effect_authority, reviewrouter_comment_token_custody',
      routine.oid::regprocedure
    );
    EXECUTE 'SET LOCAL ROLE reviewrouter';
  END LOOP;
END
$revoke_gitlab_inventory_execute$;
COMMIT;

-- With the denial committed, verify the prerequisites and the exact routine
-- before granting EXECUTE. The session lock still excludes canonical activation.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5000ms';
SET LOCAL statement_timeout = '120000ms';
SET LOCAL ROLE reviewrouter;
DO $prerequisites$
BEGIN
  IF current_database() <> 'review_router_dimy' THEN
    RAISE EXCEPTION 'unexpected database %', current_database();
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = 'reviewrouter_web' AND rolcanlogin
      AND NOT rolsuper AND NOT rolbypassrls
  ) THEN
    RAISE EXCEPTION 'web must remain an unprivileged login role';
  END IF;
  -- The routine writes with its owner's authority. That owner must hold the
  -- table privileges it uses, and no runtime LOGIN may reach that authority.
  IF NOT pg_catalog.has_table_privilege('reviewrouter', 'public."RepositoryConnection"', 'SELECT')
     OR NOT pg_catalog.has_table_privilege('reviewrouter', 'public."RepositoryConnection"', 'INSERT')
     OR NOT pg_catalog.has_table_privilege('reviewrouter', 'public."RepositoryConnection"', 'UPDATE')
     OR NOT pg_catalog.has_table_privilege('reviewrouter', 'public."GitLabInstallation"', 'SELECT')
     OR NOT pg_catalog.has_table_privilege('reviewrouter', 'public."GitLabInstallation"', 'UPDATE')
  THEN
    RAISE EXCEPTION 'gitlab inventory routine owner lacks table authority';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.unnest(ARRAY['reviewrouter_api','reviewrouter_web',
      'reviewrouter_worker','reviewrouter_codex_effect_authority',
      'reviewrouter_comment_token_custody']) AS runtime(role_name)
    WHERE pg_catalog.pg_has_role(runtime.role_name, 'reviewrouter', 'MEMBER')
  ) THEN
    RAISE EXCEPTION 'gitlab inventory routine owner authority incompatible';
  END IF;
  -- EXECUTE stays with the web profile alone, including indirect memberships.
  IF EXISTS (
    SELECT 1 FROM pg_catalog.unnest(ARRAY['reviewrouter_api','reviewrouter_worker',
      'reviewrouter_codex_effect_authority',
      'reviewrouter_comment_token_custody']) AS runtime(role_name)
    WHERE pg_catalog.pg_has_role(runtime.role_name, 'reviewrouter_web', 'MEMBER')
  ) THEN
    RAISE EXCEPTION 'gitlab inventory runtime role boundary incompatible';
  END IF;
END
$prerequisites$;

DO $install_gitlab_inventory_apply$
BEGIN
  IF pg_catalog.to_regprocedure(
    'public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb)'
  ) IS NULL THEN
    -- The application object owner deliberately lacks schema CREATE. Only the
    -- already-authorized installation session may create this fixed routine;
    -- a superuser is required to transfer it to an owner without schema CREATE.
    -- SET LOCAL confines the switch to this transaction and missing-object path.
    EXECUTE 'SET LOCAL ROLE NONE';
    IF current_user <> session_user OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles
      WHERE rolname = current_user AND rolsuper
    ) THEN
      RAISE EXCEPTION 'authorized superuser session required to initialize gitlab inventory routine';
    END IF;
    EXECUTE $create_gitlab_inventory_apply$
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
SET search_path = pg_catalog, public, pg_temp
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
$create_gitlab_inventory_apply$;
    EXECUTE 'ALTER FUNCTION public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb) OWNER TO reviewrouter';
    EXECUTE 'SET LOCAL ROLE reviewrouter';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc routine
    JOIN pg_catalog.pg_language language ON language.oid = routine.prolang
    WHERE routine.oid = 'public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb)'::regprocedure
      AND routine.proowner = 'reviewrouter'::regrole
      AND routine.prosecdef AND routine.prokind = 'f' AND NOT routine.proretset
      AND routine.prorettype = 'integer'::regtype
      AND language.lanname = 'plpgsql'
      AND routine.proconfig = ARRAY['search_path=pg_catalog, public, pg_temp']
      AND pg_catalog.encode(
        pg_catalog.sha256(pg_catalog.convert_to(routine.prosrc, 'UTF8')),
        'hex'
      ) = '8626376090268896eed68f6ea4d2364fd1451982d6e84e46bf158bc032cc87ac'
  ) THEN
    RAISE EXCEPTION 'gitlab inventory routine integrity failed';
  END IF;
END
$install_gitlab_inventory_apply$;
-- Reconcile the complete routine ACL under its verified owner on every release.
REVOKE ALL ON FUNCTION
  public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb)
  FROM PUBLIC, reviewrouter_api, reviewrouter_web, reviewrouter_worker,
    reviewrouter_codex_effect_authority, reviewrouter_comment_token_custody;
GRANT EXECUTE ON FUNCTION
  public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb)
  TO reviewrouter_web;
DO $verify_gitlab_inventory_acl$
DECLARE target regprocedure :=
  'public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb)'::regprocedure;
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc routine,
      LATERAL pg_catalog.aclexplode(routine.proacl) acl
    WHERE routine.oid = target
      AND (acl.grantor <> 'reviewrouter'::regrole OR acl.is_grantable
        OR acl.grantee NOT IN ('reviewrouter'::regrole, 'reviewrouter_web'::regrole))
  ) OR NOT pg_catalog.has_function_privilege('reviewrouter_web', target, 'EXECUTE')
    OR pg_catalog.has_function_privilege('public', target, 'EXECUTE')
    OR EXISTS (
      SELECT 1 FROM pg_catalog.unnest(ARRAY['reviewrouter_api','reviewrouter_worker',
        'reviewrouter_codex_effect_authority',
        'reviewrouter_comment_token_custody']) AS runtime(role_name)
      WHERE pg_catalog.has_function_privilege(runtime.role_name, target, 'EXECUTE')
    )
  THEN
    RAISE EXCEPTION 'gitlab inventory routine execute ACL incompatible';
  END IF;
END
$verify_gitlab_inventory_acl$;
COMMIT;
-- The session is no longer allowed to retain the activation exclusion.
SELECT pg_catalog.pg_advisory_unlock(1381126735, 1129271120);
