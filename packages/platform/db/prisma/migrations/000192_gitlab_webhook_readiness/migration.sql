BEGIN;

ALTER TABLE public."GitLabProjectProvisioning"
  ADD COLUMN "webhookVerifiedAt" timestamptz(3),
  ADD COLUMN "webhookConfigDigest" varchar(64);

CREATE OR REPLACE FUNCTION public.rr_gitlab_activation_publisher_ready(p jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $gitlab_activation_publisher_ready$
DECLARE a public."GitLabUserAuthorization"%ROWTYPE;
BEGIN
  IF p ->> 'purpose' IS DISTINCT FROM 'inventory'
    OR coalesce(p ->> 'authorizationRevision','') !~ '^[0-9]{1,10}$'
    OR (p ->> 'authorizationRevision')::numeric > 2147483647
    OR coalesce(p ->> 'bindingVersion','') !~ '^[1-9][0-9]{0,9}$'
    OR (p ->> 'bindingVersion')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'gitlab_activation_publisher_scope_invalid' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO a FROM public.rr_gitlab_automation_lock(p);
  IF NOT FOUND OR a."status" <> 'active' OR a."revision" <> (p ->> 'authorizationRevision')::integer
    OR a."accessTokenExpiresAt" <= clock_timestamp() THEN RETURN false; END IF;
  RETURN EXISTS (
    SELECT 1 FROM public."GitLabProjectProvisioning" provision
    JOIN public."GitLabProjectPublisherCredential" credential ON credential."provisioningId" = provision."id"
      AND credential."accountId" = provision."accountId" AND credential."tokenId" = provision."tokenId"
    JOIN public."RepositoryConnection" repository ON repository."externalRepositoryId" = provision."projectId"
      AND repository."workspaceId" = provision."workspaceId"
    JOIN public."ScmRepositoryIdentity" identity ON identity."scmRepositoryIdentityId" = repository."scmRepositoryIdentityId"
    WHERE provision."projectId" = p ->> 'projectId' AND provision."workspaceId" = p ->> 'workspaceId'
      AND provision."authorizationId" = a."id" AND provision."userId" = a."userId"
      AND provision."phase" = 'completed' AND credential."expiresAt" > clock_timestamp()
      AND provision."webhookVerifiedAt" IS NOT NULL AND NOT provision."webhookCreatePending"
      AND provision."webhookConfigDigest" = p ->> 'webhookConfigDigest'
      AND repository."id" = p ->> 'repositoryConnectionId' AND NOT repository."archived"
      AND identity."version" = (p ->> 'bindingVersion')::integer
  );
END
$gitlab_activation_publisher_ready$;

COMMIT;
