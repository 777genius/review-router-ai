\set ON_ERROR_STOP on
\if :{?inventory_deny_only}
\else
  \set inventory_deny_only false
\endif
-- The GitLab install wizard runs in the web process and records the selected
-- projects in RepositoryConnection. The canonical runtime ACL applied after
-- every release migration (scripts/run-codex-rotating-release-migration.mjs)
-- makes that table read-only for api, web and worker, so the wizard fails with
-- "permission denied for table RepositoryConnection" on production.
-- Apply this after the canonical ACL (and after worker-repository-sync.sql) of
-- every release, as the database owner session.
--
-- Least privilege: web gets no table or column write privilege. It gets
-- EXECUTE on exactly one owner-controlled SECURITY DEFINER routine,
-- public.rr_gitlab_inventory_apply, installed by migration
-- 000175_gitlab_inventory_apply. This file never creates or replaces it: it
-- verifies the exact routine, completes the production owner handoff the
-- migration leaves to this qualified post-ACL step, and grants EXECUTE to web.
-- The canonical ACL does not know this routine and revokes its EXECUTE again on
-- each release, which is why this file must run after it every time.
--
-- Same shape as worker-repository-sync.sql: hold the activation fence as a
-- SESSION advisory lock, first commit the EXECUTE denial, then verify the exact
-- routine before granting EXECUTE again. Drift is refused, never repaired.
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
DECLARE recipient record;
BEGIN
  FOR routine IN
    SELECT oid, proowner FROM pg_catalog.pg_proc
    WHERE oid = pg_catalog.to_regprocedure(
      'public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb)')
  LOOP
    IF routine.proowner <> current_user::regrole THEN
      -- Before the first handoff the routine belongs to the schema owner.
      -- Use only the installation session's existing authority; never grant
      -- role membership or change an unverified routine's body or ownership.
      EXECUTE 'SET LOCAL ROLE NONE';
      IF current_user <> session_user OR NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolsuper
      ) THEN RAISE EXCEPTION 'authorized superuser session required for gitlab inventory routine denial'; END IF;
    END IF;
    -- Include drifted grantees and delegated grants in the committed denial.
    FOR recipient IN
      SELECT DISTINCT acl.grantee, role.rolname
      FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL pg_catalog.aclexplode(
        coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl
      LEFT JOIN pg_catalog.pg_roles role ON role.oid = acl.grantee
      WHERE p.oid = routine.oid AND acl.grantee <> p.proowner
    LOOP
      EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM %s CASCADE',
        routine.oid::regprocedure,
        CASE WHEN recipient.grantee = 0 THEN 'PUBLIC'
             ELSE pg_catalog.quote_ident(recipient.rolname) END);
    END LOOP;
    EXECUTE 'SET LOCAL ROLE reviewrouter';
  END LOOP;
END
$revoke_gitlab_inventory_execute$;
COMMIT;

\if :inventory_deny_only
-- Keep the session lock across the canonical ACL transaction that follows.
-- Closing this psql session also releases the lock on any refusal.
\else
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

-- Verify the exact migration-installed routine, then complete the production
-- owner handoff: the routine writes with its owner's authority, and the
-- production table owner is the trusted reviewrouter role. Transfer it instead
-- of adding table or column ACL entries for the schema owner.
DO $gitlab_inventory_owner_handoff$
DECLARE target regprocedure := pg_catalog.to_regprocedure(
  'public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb)');
BEGIN
  IF target IS NULL THEN
    RAISE EXCEPTION 'gitlab inventory routine missing: run migrations first (000175_gitlab_inventory_apply)';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc routine
    JOIN pg_catalog.pg_roles owner ON owner.oid = routine.proowner
    JOIN pg_catalog.pg_language language ON language.oid = routine.prolang
    WHERE routine.oid = target AND routine.prosecdef
      AND routine.prokind = 'f' AND routine.prorettype = 'integer'::regtype
      AND NOT routine.proretset AND language.lanname = 'plpgsql'
      AND routine.proconfig = ARRAY['search_path=pg_catalog, pg_temp']::text[]
      AND owner.rolname IN ('reviewrouter_release_schema_owner', 'reviewrouter')
      AND NOT owner.rolsuper
      AND (owner.rolname <> 'reviewrouter_release_schema_owner' OR NOT owner.rolcanlogin)
      AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(routine.prosrc, 'UTF8')), 'hex') =
        '8626376090268896eed68f6ea4d2364fd1451982d6e84e46bf158bc032cc87ac'
  ) THEN
    RAISE EXCEPTION 'gitlab inventory routine integrity failed';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_class relation
    WHERE relation.oid IN ('public."RepositoryConnection"'::regclass,
      'public."GitLabInstallation"'::regclass)
      AND relation.relowner <> 'reviewrouter'::regrole
  ) OR NOT pg_catalog.has_table_privilege('reviewrouter', 'public."RepositoryConnection"', 'SELECT')
    OR NOT pg_catalog.has_table_privilege('reviewrouter', 'public."RepositoryConnection"', 'INSERT')
    OR NOT pg_catalog.has_table_privilege('reviewrouter', 'public."RepositoryConnection"', 'UPDATE')
    OR NOT pg_catalog.has_table_privilege('reviewrouter', 'public."GitLabInstallation"', 'SELECT')
    OR NOT pg_catalog.has_table_privilege('reviewrouter', 'public."GitLabInstallation"', 'UPDATE')
    -- No runtime LOGIN may reach the routine owner's authority.
    OR EXISTS (
      SELECT 1 FROM pg_catalog.unnest(ARRAY['reviewrouter_api','reviewrouter_web',
        'reviewrouter_worker','reviewrouter_codex_effect_authority',
        'reviewrouter_comment_token_custody']) AS runtime(role_name)
      CROSS JOIN pg_catalog.pg_roles reachable
      WHERE pg_catalog.pg_has_role(runtime.role_name, reachable.oid, 'SET')
        AND (pg_catalog.pg_has_role(reachable.oid, 'reviewrouter_release_schema_owner', 'USAGE')
          OR pg_catalog.pg_has_role(reachable.oid, 'reviewrouter', 'USAGE'))
    )
  THEN
    RAISE EXCEPTION 'gitlab inventory routine owner authority incompatible';
  END IF;

  IF (SELECT proowner FROM pg_catalog.pg_proc WHERE oid = target) <> 'reviewrouter'::regrole THEN
    -- The application object owner deliberately lacks schema CREATE; only the
    -- already-authorized superuser session may transfer the verified routine.
    EXECUTE 'SET LOCAL ROLE NONE';
    IF current_user <> session_user OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = current_user AND rolsuper
    ) THEN
      RAISE EXCEPTION 'authorized superuser session required for gitlab inventory owner handoff';
    END IF;
    ALTER FUNCTION public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb)
      OWNER TO reviewrouter;
    EXECUTE 'SET LOCAL ROLE reviewrouter';
  END IF;
END
$gitlab_inventory_owner_handoff$;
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
\endif
