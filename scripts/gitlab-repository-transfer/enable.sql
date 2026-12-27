-- Run only as the table owner after all pre-000207 applications have drained.
-- The caller explicitly supplies the reviewed rollout confirmation in this
-- transaction. Never run as part of migrate deploy.
DO $preflight$
DECLARE
  target regclass := 'public."RepositoryConnection"'::regclass;
BEGIN
  IF current_setting('reviewrouter.transfer_cutover', true) IS DISTINCT FROM 'retired-readers-drained'
      OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid=target))
      OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('reviewrouter_api','reviewrouter_web','reviewrouter_worker')
                 AND (rolsuper OR rolbypassrls OR pg_has_role(oid,current_user,'MEMBER')))
      OR EXISTS (
        SELECT 1 FROM pg_proc f JOIN pg_roles owner_role ON owner_role.oid=f.proowner
        JOIN pg_roles app ON app.rolname IN ('reviewrouter_api','reviewrouter_web','reviewrouter_worker')
        WHERE f.pronamespace='public'::regnamespace AND f.proname='rr_gitlab_inventory_apply'
          AND f.prosecdef AND (owner_role.rolsuper OR owner_role.rolbypassrls)
          AND has_function_privilege(app.oid,f.oid,'EXECUTE')
      )
      OR NOT EXISTS (SELECT 1 FROM pg_trigger
                     WHERE tgrelid = 'public."GitLabProjectProvisioning"'::regclass
                       AND tgname = 'gitlab_project_transfer_fence' AND tgenabled='O' AND tgtype=23
                       AND tgfoid = 'public.guard_gitlab_project_transfer()'::regprocedure)
      OR EXISTS (SELECT 1 FROM pg_policy WHERE polrelid=target)
      OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid=target
                     AND tgname='repository_retirement_guard' AND tgenabled='O')
      OR (SELECT count(*) FROM pg_index WHERE indrelid=target AND indisvalid AND indisunique
          AND indexrelid IN ('public.repository_current_external'::regclass, 'public.repository_current_path'::regclass)
          AND ARRAY(SELECT pg_get_indexdef(indexrelid,k,true) FROM generate_series(1,indnkeyatts) k)
            = CASE indexrelid WHEN 'public.repository_current_external'::regclass
                THEN ARRAY['provider','"externalRepositoryId"','"sourceBaseUrl"']
                ELSE ARRAY['"workspaceId"','provider','"fullName"','"sourceBaseUrl"'] END
          AND pg_get_expr(indpred,indrelid)='("retiredAt" IS NULL)') <> 2 THEN
    RAISE EXCEPTION 'repository_transfer_cutover_not_ready';
  END IF;

-- Even selectors compiled against the old three-column unique key must
-- never resolve a retired row. FORCE includes non-bypass function owners.
ALTER TABLE public."RepositoryConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."RepositoryConnection" FORCE ROW LEVEL SECURITY;
CREATE POLICY repository_current_only ON public."RepositoryConnection"
  -- PostgreSQL also applies SELECT policies to the new UPDATE image.
  -- The operator exception covers only this one row in its transaction.
  -- The setting alone conveys no privilege, including inside definer functions.
  USING ("retiredAt" IS NULL OR (
    id = current_setting('reviewrouter.retiring_repository_id', true)
    AND current_user = pg_get_userbyid(
      (SELECT relowner FROM pg_class WHERE oid='public."RepositoryConnection"'::regclass)
    ) AND pg_has_role(session_user,current_user,'SET')
  ));

DROP INDEX public."RepositoryConnection_provider_externalRepositoryId_sourceBaseUr";
DROP INDEX public."RepositoryConnection_workspaceId_provider_fullName_sourceBaseUr";
END
$preflight$;
