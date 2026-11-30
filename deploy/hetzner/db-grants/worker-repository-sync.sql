\set ON_ERROR_STOP on
-- The worker runs installation.sync_requested, which upserts RepositoryConnection.
-- The canonical runtime ACL applied after every release migration
-- (scripts/run-codex-rotating-release-migration.mjs) makes that table read-only
-- for api, web and worker, so repository sync dead-letters with
-- "permission denied for table RepositoryConnection" after each release.
-- Apply this after the ACL step of every release, as the database owner.
--
-- Least privilege: column-level grants for exactly the columns the sync writes
-- (taken from the SQL Prisma generates for the repository adapter). The worker
-- gets no table-level INSERT/UPDATE/DELETE, cannot UPDATE id, githubRepositoryId,
-- gitlabInstallationId, setupStatus or the lifecycle
-- columns, and cannot INSERT scmRepositoryIdentityId or gitlabInstallationId.
-- UPDATE scmRepositoryIdentityId is permitted only behind the already installed
-- migration 000133 guard: a first binding to the identity that already declares
-- the same connection/workspace. Retargeting and clearing stay forbidden.
-- The owner-controlled BEFORE INSERT guard below closes the worker tenant
-- mismatch after canonical ACL. Issue #761 still tracks canonical ACL policy.
-- Idempotent; a failed guard verification must revoke *existing* worker writes.
-- GitHubInstallation is the tenant anchor. The worker cannot forge/move/delete
-- this parent; API-owned webhook installation writes retain their authority.
--
-- First commit a least-privilege denial before checking/installing the guard.
-- A single transaction would roll back the denial with a failed verification,
-- leaving stale column INSERT permissions active if someone disabled the guard.
-- Hold the SAME activation fence as a SESSION advisory lock across all
-- transactions; psql closes its connection (and releases it) on any error.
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
-- PostgreSQL table-level REVOKE does NOT remove independently granted
-- column-level rights. The trusted parent anchor must also be immutable to the
-- worker. This durable phase revokes all worker writes on both tables.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE
  public."RepositoryConnection", public."GitHubInstallation"
  FROM reviewrouter_worker;
DO $revoke_write_columns$
DECLARE
  target_table text;
  columns_sql text;
BEGIN
  FOREACH target_table IN ARRAY ARRAY['RepositoryConnection', 'GitHubInstallation'] LOOP
    SELECT pg_catalog.string_agg(pg_catalog.format('%I', attribute.attname),
                                 ',' ORDER BY attribute.attnum)
    INTO columns_sql
    FROM pg_catalog.pg_attribute attribute
    WHERE attribute.attrelid =
      pg_catalog.format('public.%I', target_table)::regclass
      AND attribute.attnum > 0
      AND NOT attribute.attisdropped;
    IF columns_sql IS NULL THEN
      RAISE EXCEPTION 'columns unavailable for write revoke on %', target_table;
    END IF;
    EXECUTE pg_catalog.format(
      'REVOKE INSERT (%s), UPDATE (%s) ON TABLE public.%I FROM reviewrouter_worker',
      columns_sql, columns_sql, target_table
    );
  END LOOP;
END
$revoke_write_columns$;
COMMIT;

-- Table revokes do not deny SECURITY DEFINER calls. Commit their runtime
-- denial before any integrity check, so a refused/tampered helper cannot keep
-- its previous EXECUTE grant. Keep the table denial committed independently
-- if an unexpected function owner prevents this session from revoking it.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5000ms';
SET LOCAL statement_timeout = '120000ms';
SET LOCAL ROLE reviewrouter;
DO $revoke_installation_runtime_execute$
DECLARE routine record;
BEGIN
  FOR routine IN
    SELECT oid, proowner FROM pg_catalog.pg_proc
    WHERE oid IN (
      pg_catalog.to_regprocedure('public.rr_installation_inventory_advance(text,text,bigint)'),
      pg_catalog.to_regprocedure('public.rr_removed_installation_unselect_repositories(text)'),
      pg_catalog.to_regprocedure('public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)')
    )
  LOOP
    IF routine.proowner <> current_user::regrole THEN
      -- Before the first handoff these functions belong to the schema owner.
      -- Use only the installation session's existing authority; never grant
      -- role membership or change an unverified function's body/ownership.
      EXECUTE 'SET LOCAL ROLE NONE';
      IF current_user <> session_user OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolsuper
      ) THEN RAISE EXCEPTION 'authorized superuser session required for installation helper denial'; END IF;
    END IF;
    EXECUTE pg_catalog.format(
      'REVOKE ALL ON FUNCTION %s FROM PUBLIC, reviewrouter_api, reviewrouter_web, reviewrouter_worker, reviewrouter_codex_effect_authority, reviewrouter_comment_token_custody',
      routine.oid::regprocedure
    );
    EXECUTE 'SET LOCAL ROLE reviewrouter';
  END LOOP;
END
$revoke_installation_runtime_execute$;
COMMIT;

-- With the durable revokes committed, install/verify before re-granting any
-- INSERT/UPDATE privilege. The session lock still excludes canonical activation.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '5000ms';
SET LOCAL statement_timeout = '120000ms';
SET LOCAL ROLE reviewrouter;
DO $$
BEGIN
  IF current_database() <> 'review_router_dimy' THEN
    RAISE EXCEPTION 'unexpected database %', current_database();
  END IF;
  -- This grant does not replace a routine or change activation trust roots.
  -- Require the qualified 000133 guard and its complete active trigger.
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger trigger_record
    JOIN pg_catalog.pg_proc guard ON guard.oid = trigger_record.tgfoid
    WHERE trigger_record.tgrelid = 'public."RepositoryConnection"'::regclass
      AND trigger_record.tgname = 'RepositoryConnection_runtime_referential_action_guard'
      AND NOT trigger_record.tgisinternal
      AND trigger_record.tgenabled IN ('O', 'A')
      AND trigger_record.tgtype = 27 -- BEFORE ROW UPDATE OR DELETE
      AND trigger_record.tgqual IS NULL
      AND trigger_record.tgnargs = 0
      AND (
        SELECT array_agg(attribute.attname::text ORDER BY attribute.attname)
        FROM pg_catalog.pg_attribute attribute
        WHERE attribute.attrelid = trigger_record.tgrelid
          AND attribute.attnum = ANY(trigger_record.tgattr)
      ) = ARRAY['gitlabInstallationId','id','installationId','scmRepositoryIdentityId','workspaceId']
      AND guard.oid = 'public.codex_oauth_runtime_referential_action_guard()'::regprocedure
      AND guard.proowner = 'reviewrouter'::regrole
      AND guard.prosecdef
      AND guard.proconfig = ARRAY['search_path=pg_catalog, public']
      AND guard.prolang = (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'plpgsql')
      AND encode(sha256(convert_to(guard.prosrc, 'UTF8')), 'hex') =
          '2dba7b0fe03733cbe66ae6f61331e449ac679c866af6a0d1d43fc81acbd72771'
  ) THEN
    RAISE EXCEPTION 'qualified worker first-bind guard is required';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = 'reviewrouter_worker' AND rolcanlogin
      AND NOT rolsuper AND NOT rolbypassrls
  ) THEN
    RAISE EXCEPTION 'worker must remain an unprivileged login role';
  END IF;
  -- Runtime profiles are separate principals, including indirect memberships.
  -- MEMBER also rejects a SET-to-intermediate plus inherited-peer authority.
  IF pg_catalog.pg_has_role('reviewrouter_worker', 'reviewrouter_api', 'MEMBER')
    OR pg_catalog.pg_has_role('reviewrouter_api', 'reviewrouter_worker', 'MEMBER')
  THEN RAISE EXCEPTION 'installation runtime role boundary incompatible'; END IF;
END
$$;

-- Install a separate tenant/installation INSERT fence before granting worker
-- INSERT. The canonical 000133 referential action trigger covers only UPDATE
-- and DELETE, so neither that guard nor independent FKs prevent a cross-tenant
-- insertion. Keep this transaction under the existing activation exclusion.
DO $install_repository_insert_guard$
DECLARE
  newly_created boolean := false;
BEGIN
  IF pg_catalog.to_regprocedure(
    'public.reviewrouter_worker_repository_insert_guard()'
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
      RAISE EXCEPTION 'authorized superuser session required to initialize worker insert guard';
    END IF;
    EXECUTE $create_worker_insert_guard$
CREATE FUNCTION public.reviewrouter_worker_repository_insert_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $worker_insert_body$
DECLARE
  installation_workspace text;
BEGIN
  -- Restrict only the LOGIN that receives this grant. Other actors retain
  -- their already-established canonical ACL and sanctioned writer paths.
  IF session_user <> 'reviewrouter_worker' THEN
    RETURN NEW;
  END IF;
  IF NEW."provider"::text IS DISTINCT FROM 'github'
     OR NEW."sourceBaseUrl" IS DISTINCT FROM 'https://github.com'
     OR NEW."installationId" IS NULL
     OR NEW."gitlabInstallationId" IS NOT NULL
     OR NEW."scmRepositoryIdentityId" IS NOT NULL
     OR NEW."githubRepositoryId" IS NULL
     OR NEW."githubRepositoryId" <= 0
     OR NEW."externalRepositoryId" IS DISTINCT FROM
        NEW."githubRepositoryId"::text
  THEN
    RAISE EXCEPTION 'worker_repository_insert_identity_forbidden'
      USING ERRCODE = '42501';
  END IF;
  -- The two existing foreign keys check parent existence independently, not
  -- their shared tenant. Lock the installation to serialize a parent move
  -- against the new row until commit.
  SELECT "workspaceId" INTO installation_workspace
    FROM public."GitHubInstallation"
    WHERE "id" = NEW."installationId"
    FOR SHARE;
  IF NOT FOUND
     OR installation_workspace IS DISTINCT FROM NEW."workspaceId"
  THEN
    RAISE EXCEPTION 'worker_repository_insert_workspace_forbidden'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$worker_insert_body$;
$create_worker_insert_guard$;
    EXECUTE 'ALTER FUNCTION public.reviewrouter_worker_repository_insert_guard() OWNER TO reviewrouter';
    EXECUTE 'SET LOCAL ROLE reviewrouter';
    newly_created := true;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc guard
    WHERE guard.oid =
      'public.reviewrouter_worker_repository_insert_guard()'::regprocedure
      AND guard.proowner = 'reviewrouter'::regrole
      AND guard.prosecdef
      AND guard.proconfig = ARRAY['search_path=pg_catalog, public']
      AND guard.prolang =
        (SELECT oid FROM pg_catalog.pg_language WHERE lanname = 'plpgsql')
      AND pg_catalog.encode(
        pg_catalog.sha256(pg_catalog.convert_to(guard.prosrc, 'UTF8')),
        'hex'
      ) = '2106daba0e9be131214e76b77f6d93771b76b904b1732f1910a6a6b25223ca63'
  ) THEN
    RAISE EXCEPTION 'worker repository insert function integrity failed';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger trigger_record
    WHERE trigger_record.tgrelid =
      'public."RepositoryConnection"'::regclass
      AND trigger_record.tgname =
        'RepositoryConnection_worker_insert_scope_guard'
  ) THEN
    IF NOT newly_created THEN
      RAISE EXCEPTION 'worker repository insert trigger missing';
    END IF;
    EXECUTE 'CREATE TRIGGER "RepositoryConnection_worker_insert_scope_guard"
      BEFORE INSERT ON public."RepositoryConnection"
      FOR EACH ROW EXECUTE FUNCTION
        public.reviewrouter_worker_repository_insert_guard()';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger trigger_record
    WHERE trigger_record.tgrelid =
      'public."RepositoryConnection"'::regclass
      AND trigger_record.tgname =
        'RepositoryConnection_worker_insert_scope_guard'
      AND NOT trigger_record.tgisinternal
      AND trigger_record.tgenabled IN ('O', 'A')
      AND trigger_record.tgtype = 7 -- BEFORE INSERT FOR EACH ROW
      AND trigger_record.tgqual IS NULL
      AND trigger_record.tgnargs = 0
      AND trigger_record.tgfoid =
        'public.reviewrouter_worker_repository_insert_guard()'::regprocedure
  ) THEN
    RAISE EXCEPTION 'qualified worker repository insert trigger is required';
  END IF;
END
$install_repository_insert_guard$;
-- Production's existing table owner is the trusted reviewrouter role. Transfer
-- these exact, scoped routines to that owner instead of adding table/column
-- ACL entries, which would also alter the release activation catalog digest.
-- The fixed transfer uses the same owner-controlled session as the INSERT guard.
DO $installation_runtime_owner_handoff$
DECLARE inventory regprocedure := pg_catalog.to_regprocedure(
  'public.rr_installation_inventory_advance(text,text,bigint)');
DECLARE removal regprocedure := pg_catalog.to_regprocedure(
  'public.rr_removed_installation_unselect_repositories(text)');
BEGIN
  IF inventory IS NULL AND removal IS NULL THEN RETURN; END IF;
  IF inventory IS NULL OR removal IS NULL OR EXISTS (
    SELECT 1 FROM (VALUES
      (inventory, 'b73243e74415884fec035f1efa360cf6fc16b636ec581fa599c3ac74fc8eff4c'),
      (removal, '5aaaca7907967c903ccbd777be44eb5a0be615e14ed4660d2dfc0c4c3320aba8')
    ) AS expected(oid, body_hash)
    LEFT JOIN pg_catalog.pg_proc routine ON routine.oid = expected.oid
    LEFT JOIN pg_catalog.pg_roles owner ON owner.oid = routine.proowner
    WHERE routine.oid IS NULL OR NOT routine.prosecdef
      OR routine.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
      OR owner.rolname NOT IN ('reviewrouter_release_schema_owner', 'reviewrouter')
      OR (owner.rolname = 'reviewrouter_release_schema_owner' AND owner.rolcanlogin)
      OR encode(sha256(convert_to(routine.prosrc, 'UTF8')), 'hex') <> expected.body_hash
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_class relation
    WHERE relation.oid IN ('public."GitHubInstallation"'::regclass,
                           'public."RepositoryConnection"'::regclass,
                           'public."RepositoryInventoryGeneration"'::regclass)
      AND relation.relowner <> 'reviewrouter'::regrole
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles reachable
    CROSS JOIN pg_catalog.unnest(ARRAY['reviewrouter_worker','reviewrouter_api']) AS runtime(role_name)
    WHERE pg_catalog.pg_has_role(runtime.role_name, reachable.oid, 'SET')
      AND pg_catalog.pg_has_role(reachable.oid, 'reviewrouter_release_schema_owner', 'USAGE')
  ) THEN RAISE EXCEPTION 'installation runtime owner authority incompatible'; END IF;

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE oid IN (inventory, removal)
             AND proowner <> 'reviewrouter'::regrole) THEN
    EXECUTE 'SET LOCAL ROLE NONE';
    IF current_user <> session_user OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolsuper
    ) THEN RAISE EXCEPTION 'authorized superuser session required for installation owner handoff'; END IF;
    ALTER FUNCTION public.rr_installation_inventory_advance(text,text,bigint) OWNER TO reviewrouter;
    ALTER FUNCTION public.rr_removed_installation_unselect_repositories(text) OWNER TO reviewrouter;
    EXECUTE 'SET LOCAL ROLE reviewrouter';
  END IF;
  -- Reconcile the complete helper ACL under its actual owner on every release.
  REVOKE ALL ON FUNCTION public.rr_installation_inventory_advance(text,text,bigint)
    FROM PUBLIC, reviewrouter_api, reviewrouter_web, reviewrouter_worker,
      reviewrouter_codex_effect_authority, reviewrouter_comment_token_custody;
  REVOKE ALL ON FUNCTION public.rr_removed_installation_unselect_repositories(text)
    FROM PUBLIC, reviewrouter_api, reviewrouter_web, reviewrouter_worker,
      reviewrouter_codex_effect_authority, reviewrouter_comment_token_custody;
  GRANT EXECUTE ON FUNCTION public.rr_installation_inventory_advance(text,text,bigint)
    TO reviewrouter_worker;
  GRANT EXECUTE ON FUNCTION public.rr_removed_installation_unselect_repositories(text)
    TO reviewrouter_api;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc routine,
      LATERAL pg_catalog.aclexplode(routine.proacl) acl
    WHERE routine.oid IN (inventory, removal)
      AND (acl.grantor <> 'reviewrouter'::regrole OR acl.is_grantable
        OR (acl.grantee <> 'reviewrouter'::regrole AND NOT (
          (routine.oid = inventory AND acl.grantee = 'reviewrouter_worker'::regrole)
          OR (routine.oid = removal AND acl.grantee = 'reviewrouter_api'::regrole)
        )))
  ) THEN RAISE EXCEPTION 'installation runtime execute ACL incompatible'; END IF;
END
$installation_runtime_owner_handoff$;

-- Repository webhooks keep their delivery/CAS boundary behind one API-only
-- definer. Its owner has backing table authority; runtime roles gain no columns.
DO $repository_webhook_runtime_owner_handoff$
DECLARE target regprocedure := pg_catalog.to_regprocedure(
  'public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)');
BEGIN
  IF target IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc routine
    JOIN pg_catalog.pg_roles owner ON owner.oid = routine.proowner
    JOIN pg_catalog.pg_language language ON language.oid = routine.prolang
    WHERE routine.oid = target AND routine.prosecdef
      AND routine.prokind = 'f' AND routine.prorettype = 'integer'::regtype
      AND NOT routine.proretset AND language.lanname = 'plpgsql'
      AND routine.proconfig = ARRAY['search_path=pg_catalog']::text[]
      AND owner.rolname IN ('reviewrouter_release_schema_owner', 'reviewrouter')
      AND NOT owner.rolsuper
      AND (owner.rolname <> 'reviewrouter_release_schema_owner' OR NOT owner.rolcanlogin)
      AND encode(sha256(convert_to(routine.prosrc, 'UTF8')), 'hex') = 'dfa9408b7c027aa886faf255f9b87e3f8a667e9625ca91da999ea6bf9f467d45'
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.pg_class relation
    WHERE relation.oid IN ('public."RepositoryConnection"'::regclass,
      'public."GitHubInstallation"'::regclass,
      'public."GitHubWebhookDelivery"'::regclass,
      'public."GitHubWebhookFence"'::regclass)
      AND relation.relowner <> 'reviewrouter'::regrole
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.unnest(ARRAY['reviewrouter_api','reviewrouter_web',
      'reviewrouter_worker','reviewrouter_codex_effect_authority',
      'reviewrouter_comment_token_custody']) AS runtime(role_name)
    CROSS JOIN pg_catalog.pg_roles reachable
    WHERE pg_catalog.pg_has_role(runtime.role_name, reachable.oid, 'SET')
      AND (pg_catalog.pg_has_role(reachable.oid, 'reviewrouter_release_schema_owner', 'USAGE')
        OR pg_catalog.pg_has_role(reachable.oid, 'reviewrouter', 'USAGE'))
  ) THEN RAISE EXCEPTION 'repository webhook runtime owner authority incompatible'; END IF;

  IF (SELECT proowner FROM pg_catalog.pg_proc WHERE oid = target) <> 'reviewrouter'::regrole THEN
    EXECUTE 'SET LOCAL ROLE NONE';
    IF current_user <> session_user OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolsuper
    ) THEN RAISE EXCEPTION 'authorized superuser session required for repository webhook owner handoff'; END IF;
    ALTER FUNCTION public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)
      OWNER TO reviewrouter;
    EXECUTE 'SET LOCAL ROLE reviewrouter';
  END IF;
  REVOKE ALL ON FUNCTION public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)
    FROM PUBLIC, reviewrouter_api, reviewrouter_web, reviewrouter_worker,
      reviewrouter_codex_effect_authority, reviewrouter_comment_token_custody;
  GRANT EXECUTE ON FUNCTION public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)
    TO reviewrouter_api;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc routine,
      LATERAL pg_catalog.aclexplode(routine.proacl) acl
    WHERE routine.oid = target
      AND (acl.grantor <> 'reviewrouter'::regrole OR acl.is_grantable
        OR acl.grantee NOT IN ('reviewrouter'::regrole, 'reviewrouter_api'::regrole))
  ) THEN RAISE EXCEPTION 'repository webhook runtime execute ACL incompatible'; END IF;
END
$repository_webhook_runtime_owner_handoff$;
REVOKE ALL ON FUNCTION
  public.reviewrouter_worker_repository_insert_guard()
  FROM PUBLIC, reviewrouter_worker, reviewrouter_api, reviewrouter_web,
    reviewrouter_codex_effect_authority, reviewrouter_comment_token_custody;
DO $worker_guard_acl$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc routine,
      LATERAL pg_catalog.aclexplode(routine.proacl) acl
    WHERE routine.oid = 'public.reviewrouter_worker_repository_insert_guard()'::regprocedure
      AND (acl.grantee <> 'reviewrouter'::regrole
        OR acl.grantor <> 'reviewrouter'::regrole OR acl.is_grantable)
  ) THEN RAISE EXCEPTION 'worker repository insert guard execute ACL incompatible'; END IF;
END
$worker_guard_acl$;
GRANT INSERT ("id","workspaceId","provider","sourceBaseUrl","externalRepositoryId","installationId","githubRepositoryId","owner","name","fullName","defaultBranch","visibility","selected","archived","stargazersCount","setupStatus","inventoryGeneration","lifecycleResolutionMode","lifecycleResolutionActivationVersion","lastSyncedAt","createdAt","updatedAt")
  ON TABLE public."RepositoryConnection" TO reviewrouter_worker;
GRANT UPDATE ("workspaceId","provider","sourceBaseUrl","externalRepositoryId","installationId","owner","name","fullName","defaultBranch","visibility","archived","stargazersCount","selected","lastSyncedAt","inventoryGeneration","updatedAt","scmRepositoryIdentityId")
  ON TABLE public."RepositoryConnection" TO reviewrouter_worker;
GRANT USAGE ON SEQUENCE public."RepositoryInventoryGeneration" TO reviewrouter_worker;
DO $$
BEGIN
  IF has_table_privilege('reviewrouter_worker', 'public."RepositoryConnection"', 'INSERT')
     OR has_table_privilege('reviewrouter_worker', 'public."RepositoryConnection"', 'UPDATE')
     OR has_table_privilege('reviewrouter_worker', 'public."RepositoryConnection"', 'DELETE') THEN
    RAISE EXCEPTION 'table-level write privilege must be absent';
  END IF;
  -- The GitHubInstallation workspace is a trusted tenant anchor, not a
  -- value the same worker LOGIN may create, move, replace or delete.
  IF has_table_privilege('reviewrouter_worker', 'public."GitHubInstallation"', 'INSERT')
     OR has_table_privilege('reviewrouter_worker', 'public."GitHubInstallation"', 'UPDATE')
     OR has_table_privilege('reviewrouter_worker', 'public."GitHubInstallation"', 'DELETE')
     OR has_table_privilege('reviewrouter_worker', 'public."GitHubInstallation"', 'TRUNCATE')
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_attribute column_record
       WHERE column_record.attrelid = 'public."GitHubInstallation"'::regclass
         AND column_record.attnum > 0
         AND NOT column_record.attisdropped
         AND (
           pg_catalog.has_column_privilege(
             'reviewrouter_worker', column_record.attrelid, column_record.attnum, 'INSERT')
           OR pg_catalog.has_column_privilege(
             'reviewrouter_worker', column_record.attrelid, column_record.attnum, 'UPDATE')
         )
     ) THEN
    RAISE EXCEPTION 'worker GitHub installation tenant anchor must be immutable';
  END IF;
  IF NOT has_column_privilege('reviewrouter_worker', 'public."RepositoryConnection"', 'fullName', 'UPDATE')
     OR NOT has_column_privilege('reviewrouter_worker', 'public."RepositoryConnection"', 'githubRepositoryId', 'INSERT')
     OR NOT has_column_privilege('reviewrouter_worker', 'public."RepositoryConnection"', 'scmRepositoryIdentityId', 'UPDATE')
     OR has_column_privilege('reviewrouter_worker', 'public."RepositoryConnection"', 'scmRepositoryIdentityId', 'INSERT')
     OR has_column_privilege('reviewrouter_worker', 'public."RepositoryConnection"', 'id', 'UPDATE')
     OR NOT has_sequence_privilege('reviewrouter_worker', 'public."RepositoryInventoryGeneration"', 'USAGE') THEN
    RAISE EXCEPTION 'worker repository sync grant verification failed';
  END IF;
END
$$;
COMMIT;
-- The session is no longer allowed to retain the activation exclusion.
SELECT pg_catalog.pg_advisory_unlock(1381126735, 1129271120);
