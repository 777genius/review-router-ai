BEGIN;

-- Provisioning may start before the first identity exists. Serialize the first
-- journal entry with a transfer, including the case where there is no row yet.
-- No caller needs table-wide UPDATE or a privileged function.
CREATE FUNCTION public.guard_gitlab_project_transfer() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $guard$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (OLD."sourceBaseUrl", OLD."projectId", OLD."workspaceId") IS DISTINCT FROM
       (NEW."sourceBaseUrl", NEW."projectId", NEW."workspaceId") THEN
      RAISE EXCEPTION 'gitlab_provisioning_scope_immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NOT pg_try_advisory_xact_lock(hashtextextended(
      'rr:gitlab:provision:' || NEW."sourceBaseUrl" || ':' || NEW."projectId", 0)) THEN
    RAISE EXCEPTION 'gitlab_transfer_busy' USING ERRCODE = '55P03';
  END IF;

  -- Check the committed destination after acquiring the lock. A stale setup
  -- request may arrive after a transfer even if its provider preflight passed.
  IF (SELECT relforcerowsecurity FROM pg_class WHERE oid = 'public."RepositoryConnection"'::regclass)
     AND (current_setting('transaction_isolation') <> 'read committed' OR EXISTS (
       SELECT 1 FROM public."RepositoryConnection" r
       WHERE r.provider = 'gitlab' AND r."sourceBaseUrl" = NEW."sourceBaseUrl"
         AND r."externalRepositoryId" = NEW."projectId" AND r."retiredAt" IS NULL
         AND r."workspaceId" <> NEW."workspaceId"
     )) THEN
    RAISE EXCEPTION 'gitlab_provisioning_scope_changed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$guard$;
REVOKE ALL ON FUNCTION public.guard_gitlab_project_transfer() FROM PUBLIC;
CREATE TRIGGER gitlab_project_transfer_fence
  BEFORE INSERT OR UPDATE ON public."GitLabProjectProvisioning"
  FOR EACH ROW EXECUTE FUNCTION public.guard_gitlab_project_transfer();

COMMIT;
