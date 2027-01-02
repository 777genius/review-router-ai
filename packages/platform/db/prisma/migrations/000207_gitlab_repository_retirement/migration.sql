BEGIN;

-- Expansion only. Global uniqueness still protects older readers until the
-- operator retires all pre-cutover processes. Historical FKs stay unchanged.
ALTER TABLE public."RepositoryConnection"
  ADD COLUMN "retiredAt" timestamp(3),
  ADD CONSTRAINT repository_retirement_scope CHECK (
    "retiredAt" IS NULL OR (
      "provider" = 'gitlab' AND "githubRepositoryId" IS NULL AND
      NOT "selected" AND "scmRepositoryIdentityId" IS NOT NULL
    )
  );

CREATE UNIQUE INDEX repository_current_external
  ON public."RepositoryConnection" ("provider", "externalRepositoryId", "sourceBaseUrl")
  WHERE "retiredAt" IS NULL;
CREATE UNIQUE INDEX repository_current_path
  ON public."RepositoryConnection" ("workspaceId", "provider", "fullName", "sourceBaseUrl")
  WHERE "retiredAt" IS NULL;

-- No runtime role may retire a row, forge history, resurrect a prior connection
-- or move historical facts through an ON UPDATE CASCADE of the scope tuple.
CREATE FUNCTION public.protect_gitlab_repository_retirement() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $guard$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    IF OLD."retiredAt" IS NOT NULL THEN
      RAISE EXCEPTION 'repository_connection_retired' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF OLD."provider" = 'gitlab' AND OLD."scmRepositoryIdentityId" IS NOT NULL AND
       (OLD.id, OLD."workspaceId", OLD."provider", OLD."sourceBaseUrl", OLD."externalRepositoryId")
       IS DISTINCT FROM
       (NEW.id, NEW."workspaceId", NEW."provider", NEW."sourceBaseUrl", NEW."externalRepositoryId") THEN
      RAISE EXCEPTION 'repository_scope_immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."retiredAt" IS NOT NULL AND (
    TG_OP <> 'UPDATE' OR OLD."scmRepositoryIdentityId" IS DISTINCT FROM NEW."scmRepositoryIdentityId"
    OR OLD.id IS DISTINCT FROM current_setting('reviewrouter.retiring_repository_id', true)
    OR current_user <> pg_get_userbyid((SELECT relowner FROM pg_class WHERE oid = TG_RELID))
    OR to_regclass('public."RepositoryConnection_provider_externalRepositoryId_sourceBaseUr"') IS NOT NULL
    OR to_regclass('public."RepositoryConnection_workspaceId_provider_fullName_sourceBaseUr"') IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'repository_retirement_operator_required' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$guard$;
REVOKE ALL ON FUNCTION public.protect_gitlab_repository_retirement() FROM PUBLIC;
CREATE TRIGGER repository_retirement_guard BEFORE INSERT OR UPDATE OR DELETE ON public."RepositoryConnection"
  FOR EACH ROW EXECUTE FUNCTION public.protect_gitlab_repository_retirement();

COMMIT;
