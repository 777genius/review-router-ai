\set ON_ERROR_STOP on
\if :{?gitlab_scope_deny_only}
\else
  \set gitlab_scope_deny_only false
\endif
-- Deny first and commit even when subsequent integrity checks refuse activation.
CREATE TEMP TABLE gitlab_scope_owner_violation (detected boolean) ON COMMIT PRESERVE ROWS;
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
DO $deny$
DECLARE signature text;
DECLARE target oid;
DECLARE recipient record;
BEGIN
  IF current_database() <> 'review_router_dimy' OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user AND rolsuper
  ) THEN RAISE EXCEPTION 'authorized GitLab scope grant session required'; END IF;
  FOREACH signature IN ARRAY ARRAY['public.rr_gitlab_webhook_scope(text)', 'public.rr_gitlab_webhook_scope(text,text)'] LOOP
    target := pg_catalog.to_regprocedure(signature);
    CONTINUE WHEN target IS NULL;
    -- An untrusted owner cannot be denied EXECUTE on its own routine. First
    -- transfer it to the already-authorized superuser, then remove grants.
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles o ON o.oid = p.proowner
      WHERE p.oid = target AND o.rolname IN ('reviewrouter', 'reviewrouter_release_schema_owner', session_user)) THEN
      EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', target::regprocedure, session_user);
      INSERT INTO pg_temp.gitlab_scope_owner_violation VALUES (true);
    END IF;
    FOR recipient IN SELECT DISTINCT acl.grantee, r.rolname FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl
      LEFT JOIN pg_catalog.pg_roles r ON r.oid = acl.grantee
      WHERE p.oid = target AND acl.grantee <> p.proowner
    LOOP
      EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM %s CASCADE', target::regprocedure,
        CASE WHEN recipient.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.quote_ident(recipient.rolname) END);
    END LOOP;
  END LOOP;
END
$deny$;
COMMIT;

\if :gitlab_scope_deny_only
DO $denied_owner$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_temp.gitlab_scope_owner_violation) THEN
    RAISE EXCEPTION 'gitlab webhook scope owner was untrusted';
  END IF;
END
$denied_owner$;
\else
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
DO $verify$
DECLARE signature text;
DECLARE expected_hash text;
DECLARE target oid;
DECLARE relation_name text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_temp.gitlab_scope_owner_violation) THEN
    RAISE EXCEPTION 'gitlab webhook scope owner was untrusted';
  END IF;
  FOR signature, expected_hash IN SELECT * FROM (VALUES
    ('public.rr_gitlab_webhook_scope(text)', '67d2afe22b39704af1ed775c936f4960d05718f3c58de65658ef2e915747d3ea'),
    ('public.rr_gitlab_webhook_scope(text,text)', 'be6f9a78b5cfc7e74bdf610f057e76f14fb6b60a0cf50c89c95e53cd8b2cdbfa')
  ) AS expected(signature, digest) LOOP
    target := pg_catalog.to_regprocedure(signature);
    IF target IS NULL OR NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles owner ON owner.oid = p.proowner
      JOIN pg_catalog.pg_language lang ON lang.oid = p.prolang
      WHERE p.oid = target AND p.prosecdef AND p.prokind = 'f' AND p.proretset AND p.prorettype = 'record'::regtype
        AND pg_catalog.pg_get_function_result(p.oid) = 'TABLE(state text, workspace_id text, repository_id text, scm_repository_identity_id text)'
        AND lang.lanname = 'plpgsql' AND p.proconfig = ARRAY['search_path=pg_catalog, pg_temp']::text[]
        AND owner.rolname IN ('reviewrouter_release_schema_owner', 'reviewrouter', session_user)
        AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc, 'UTF8')), 'hex') =
          expected_hash
    ) THEN RAISE EXCEPTION 'gitlab webhook scope routine integrity failed'; END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'reviewrouter' AND NOT rolsuper AND NOT rolbypassrls)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'reviewrouter_api' AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls)
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['reviewrouter_api','reviewrouter_web','reviewrouter_worker',
      'reviewrouter_codex_effect_authority','reviewrouter_comment_token_custody']) runtime(role_name)
      WHERE pg_catalog.pg_has_role(runtime.role_name, 'reviewrouter', 'MEMBER')) THEN
    RAISE EXCEPTION 'gitlab webhook scope role topology incompatible';
  END IF;
  FOREACH relation_name IN ARRAY ARRAY['RepositoryConnection','GitLabInstallation','GitLabProjectProvisioning',
    'GitLabUserAuthorization','ScmRepositoryIdentity'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_roles o ON o.oid = c.relowner
      WHERE c.oid = pg_catalog.to_regclass(pg_catalog.format('public.%I', relation_name))
        AND o.rolname IN ('reviewrouter', 'reviewrouter_release_schema_owner', session_user)) THEN
      RAISE EXCEPTION 'gitlab webhook scope table owner incompatible';
    END IF;
  END LOOP;
END
$verify$;
-- The non-runtime function owner needs just enough authority to take row locks.
GRANT SELECT ("id", "userId", "status", "scope", "sourceBaseUrl"), UPDATE ("status")
  ON public."GitLabUserAuthorization" TO reviewrouter;
GRANT SELECT ("projectId", "workspaceId", "authorizationId", "userId", "phase", "accountId", "sourceBaseUrl"), UPDATE ("phase")
  ON public."GitLabProjectProvisioning" TO reviewrouter;
DO $handoff$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['RepositoryConnection','GitLabInstallation','GitLabProjectProvisioning',
    'GitLabUserAuthorization','ScmRepositoryIdentity'] LOOP
    IF NOT pg_catalog.has_table_privilege('reviewrouter', pg_catalog.format('public.%I', relation_name), 'SELECT')
       AND relation_name NOT IN ('GitLabUserAuthorization','GitLabProjectProvisioning') THEN
      RAISE EXCEPTION 'gitlab webhook scope owner cannot read relation';
    END IF;
    IF NOT pg_catalog.has_any_column_privilege('reviewrouter', pg_catalog.format('public.%I', relation_name), 'UPDATE') THEN
      RAISE EXCEPTION 'gitlab webhook scope owner cannot lock relation';
    END IF;
  END LOOP;
  ALTER FUNCTION public.rr_gitlab_webhook_scope(text) OWNER TO reviewrouter;
  -- Reached only through the routine above until instance webhook routes exist.
  ALTER FUNCTION public.rr_gitlab_webhook_scope(text,text) OWNER TO reviewrouter;
END
$handoff$;
GRANT EXECUTE ON FUNCTION public.rr_gitlab_webhook_scope(text) TO reviewrouter_api;
DO $check$
BEGIN
  IF NOT pg_catalog.has_function_privilege('reviewrouter_api', 'public.rr_gitlab_webhook_scope(text)', 'EXECUTE')
    OR pg_catalog.has_function_privilege('public', 'public.rr_gitlab_webhook_scope(text)', 'EXECUTE')
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['reviewrouter_web','reviewrouter_worker',
      'reviewrouter_codex_effect_authority','reviewrouter_comment_token_custody']) runtime(role_name)
      WHERE pg_catalog.has_function_privilege(runtime.role_name, 'public.rr_gitlab_webhook_scope(text)', 'EXECUTE'))
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['public','reviewrouter_api','reviewrouter_web','reviewrouter_worker',
      'reviewrouter_codex_effect_authority','reviewrouter_comment_token_custody']) runtime(role_name)
      WHERE pg_catalog.has_function_privilege(runtime.role_name, 'public.rr_gitlab_webhook_scope(text,text)', 'EXECUTE')) THEN
    RAISE EXCEPTION 'gitlab webhook scope ACL incompatible';
  END IF;
END
$check$;
COMMIT;
\endif
