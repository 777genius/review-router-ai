BEGIN;

-- An update keeps the last attested image and commit in place and records the
-- target separately, so an uncertain provider commit can be reconciled.
ALTER TABLE public."GitLabProjectProvisioning"
  ADD COLUMN "managedBranchTargetImage" varchar(256),
  DROP CONSTRAINT "GitLabProjectProvisioning_managed_branch_receipt_check",
  ADD CONSTRAINT "GitLabProjectProvisioning_managed_branch_receipt_check" CHECK (
    ("managedBranchState" IS NULL AND "managedBranchName" IS NULL
      AND "managedBranchBaseSha" IS NULL AND "managedBranchCommitSha" IS NULL
      AND "managedBranchRuntimeImage" IS NULL AND "managedBranchBaseHasRootCi" IS NULL)
    OR
    ("managedBranchState" IS NOT NULL AND "managedBranchState" IN ('create_pending', 'protect_pending', 'ready', 'update_pending', 'repair_required')
      AND "managedBranchName" IS NOT NULL AND "managedBranchName" ~ '^reviewrouter/managed-[a-f0-9]{32}$'
      AND "managedBranchBaseSha" IS NOT NULL AND "managedBranchBaseSha" ~ '^[a-f0-9]{40}$'
      AND "managedBranchRuntimeImage" IS NOT NULL AND "managedBranchRuntimeImage" ~ '^ghcr[.]io/777genius/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$'
      AND "managedBranchBaseHasRootCi" IS NOT NULL
      AND ("managedBranchCommitSha" IS NULL OR "managedBranchCommitSha" ~ '^[a-f0-9]{40}$')
      AND ("managedBranchState" NOT IN ('protect_pending', 'ready', 'update_pending') OR "managedBranchCommitSha" IS NOT NULL)
      AND ("managedBranchState" <> 'create_pending' OR "managedBranchCommitSha" IS NULL))
  ),
  ADD CONSTRAINT "GitLabProjectProvisioning_managed_branch_target_check" CHECK (
    ("managedBranchState" IS NOT DISTINCT FROM 'update_pending') = ("managedBranchTargetImage" IS NOT NULL)
    AND ("managedBranchTargetImage" IS NULL
      OR "managedBranchTargetImage" ~ '^ghcr[.]io/777genius/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$')
  );

-- The worker claims an update only while no job or publication depends on the
-- current branch commit. Dispatch and publication already require the ready
-- state, so the claim also holds new work until the update completes.
CREATE FUNCTION public.rr_gitlab_managed_branch_update(p jsonb, action text, d jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $gitlab_managed_branch_update$
DECLARE a public."GitLabUserAuthorization"%ROWTYPE;
DECLARE provision record;
DECLARE utc_now timestamp := pg_catalog.clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
  IF action IS NULL OR action NOT IN ('claim','complete','release')
    OR p ->> 'purpose' IS DISTINCT FROM 'inventory'
    OR coalesce(p ->> 'authorizationRevision','') !~ '^[0-9]{1,10}$'
    OR (p ->> 'authorizationRevision')::numeric > 2147483647
    OR coalesce(p ->> 'bindingVersion','') !~ '^[1-9][0-9]{0,9}$'
    OR (p ->> 'bindingVersion')::numeric > 2147483647
    OR coalesce(d ->> 'commitSha','') !~ '^[a-f0-9]{40}$'
    OR coalesce(d ->> 'targetImage','') !~ '^ghcr[.]io/777genius/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$'
    OR (action = 'complete' AND coalesce(d ->> 'updatedCommitSha','') !~ '^[a-f0-9]{40}$') THEN
    RAISE EXCEPTION 'gitlab_managed_branch_update_invalid' USING ERRCODE = '22023';
  END IF;
  -- A config capture holds the shared side of this lock until it commits, so
  -- a claim sees every captured config and no capture can use a claimed branch.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'gitlab-managed-branch-v1:' || coalesce(p ->> 'projectId',''), 0));
  SELECT * INTO a FROM public.rr_gitlab_automation_lock(p);
  IF NOT FOUND OR a."status" <> 'active' OR a."revision" <> (p ->> 'authorizationRevision')::integer
    OR a."accessTokenExpiresAt" <= pg_catalog.clock_timestamp() THEN RETURN false; END IF;
  SELECT pp."id", pp."managedBranchState" AS state, pp."managedBranchRuntimeImage" AS image,
      pp."managedBranchTargetImage" AS target
    INTO provision FROM public."GitLabProjectProvisioning" pp
    JOIN public."RepositoryConnection" r ON r."workspaceId" = pp."workspaceId" AND r."externalRepositoryId" = pp."projectId"
    JOIN public."ScmRepositoryIdentity" s ON s."scmRepositoryIdentityId" = r."scmRepositoryIdentityId"
    WHERE pp."projectId" = p ->> 'projectId' AND pp."workspaceId" = p ->> 'workspaceId'
      AND pp."authorizationId" = a."id" AND pp."userId" = a."userId" AND pp."phase" = 'completed'
      AND pp."managedBranchName" = d ->> 'branch' AND pp."managedBranchCommitSha" = d ->> 'commitSha'
      AND r."id" = p ->> 'repositoryConnectionId' AND NOT r."archived" AND r."fullName" = p ->> 'fullName'
      AND s."version" = (p ->> 'bindingVersion')::integer
    FOR UPDATE OF pp;
  IF NOT FOUND THEN RETURN false; END IF;
  IF action = 'complete' THEN
    IF provision.state <> 'update_pending' OR provision.target <> d ->> 'targetImage'
      OR d ->> 'updatedCommitSha' = d ->> 'commitSha' THEN RETURN false; END IF;
    UPDATE public."GitLabProjectProvisioning" SET "managedBranchState" = 'ready',
      "managedBranchCommitSha" = d ->> 'updatedCommitSha', "managedBranchRuntimeImage" = provision.target,
      "managedBranchTargetImage" = NULL, "updatedAt" = pg_catalog.clock_timestamp() WHERE "id" = provision."id";
    -- A captured config is immutable and names the previous commit. Requests
    -- that never started a submission must capture the new one on their retry.
    PERFORM 1 FROM public."ReviewRequestedIntent" i
      WHERE i."repositoryConnectionId" = p ->> 'repositoryConnectionId' AND i."workspaceId" = p ->> 'workspaceId'
        AND i."state"::text = 'dispatching' AND i."submissionStartedAt" IS NULL
      ORDER BY i."requestId" FOR UPDATE;
    DELETE FROM public."GitLabProtectedReviewConfig" c USING public."ReviewRequestedIntent" i
      WHERE c."requestId" = i."requestId" AND c."submittedPipelineId" IS NULL
        AND i."repositoryConnectionId" = p ->> 'repositoryConnectionId' AND i."workspaceId" = p ->> 'workspaceId'
        AND i."state"::text = 'dispatching' AND i."submissionStartedAt" IS NULL;
    RETURN true;
  END IF;
  -- The caller proved that GitLab refused the commit and the branch is unchanged.
  IF action = 'release' THEN
    IF provision.state <> 'update_pending' OR provision.target <> d ->> 'targetImage' THEN RETURN false; END IF;
    UPDATE public."GitLabProjectProvisioning" SET "managedBranchState" = 'ready',
      "managedBranchTargetImage" = NULL, "updatedAt" = pg_catalog.clock_timestamp() WHERE "id" = provision."id";
    RETURN true;
  END IF;
  IF provision.state <> 'ready' OR provision.image = d ->> 'targetImage' THEN RETURN false; END IF;
  -- A dispatching request without a config receipt has not passed preparation.
  -- It cannot submit and is retried, so it must not hold back the update that
  -- may be needed to let it pass. A dispatched request stays in that state for
  -- good, so its authorization and publication decide whether it still runs.
  -- A revoked run may still confirm writes GitLab already accepted until their
  -- effect-report window ends, and that needs the current branch commit.
  IF EXISTS (
    SELECT 1 FROM public."ReviewRequestedIntent" i
    WHERE i."repositoryConnectionId" = p ->> 'repositoryConnectionId' AND i."workspaceId" = p ->> 'workspaceId'
      AND i."supersededByRequestId" IS NULL
      AND (i."state"::text IN ('reconciling_dispatch','awaiting_authorization')
        OR (i."state"::text = 'dispatching' AND i."claimUntil" > utc_now
          AND EXISTS (SELECT 1 FROM public."GitLabProtectedReviewConfig" c WHERE c."requestId" = i."requestId"))
        OR (i."state"::text = 'dispatched'
          AND EXISTS (SELECT 1 FROM public."ReviewRunAuthorization" auth WHERE auth."authorizationId" = i."authorizationId"
            AND auth."state"::text = 'active' AND auth."expiresAt" > utc_now)
          AND (NOT EXISTS (SELECT 1 FROM public."ReviewPublicationAttemptV2" done WHERE done."authorizationId" = i."authorizationId")
            OR EXISTS (SELECT 1 FROM public."ReviewPublicationAttemptV2" open WHERE open."authorizationId" = i."authorizationId"
              AND open."state"::text <> 'terminal')))
        OR (i."state"::text = 'dispatched'
          AND EXISTS (SELECT 1 FROM public."ReviewRunAuthorization" auth WHERE auth."authorizationId" = i."authorizationId"
            AND auth."state"::text = 'revoked')
          AND EXISTS (SELECT 1 FROM public."ReviewPublicationAttemptV2" open
            JOIN public."ReviewPublicationOperationAttemptV2" oa ON oa."publicationAttemptId" = open."publicationAttemptId"
            WHERE open."authorizationId" = i."authorizationId" AND open."state"::text <> 'terminal'
              AND oa."effectReportUntil" > utc_now)))
  ) THEN RETURN false; END IF;
  UPDATE public."GitLabProjectProvisioning" SET "managedBranchState" = 'update_pending',
    "managedBranchTargetImage" = d ->> 'targetImage', "updatedAt" = pg_catalog.clock_timestamp() WHERE "id" = provision."id";
  RETURN true;
END
$gitlab_managed_branch_update$;

DO $owner_handoff$
DECLARE temporary_create boolean := false;
DECLARE schema_owner oid := pg_catalog.to_regrole('reviewrouter_release_schema_owner');
DECLARE table_owner oid := (SELECT relowner FROM pg_catalog.pg_class WHERE oid = 'public."GitLabProjectProvisioning"'::regclass);
BEGIN
  IF schema_owner IS NOT NULL AND (table_owner = schema_owner OR pg_catalog.pg_get_userbyid(table_owner) = 'reviewrouter') THEN
    IF NOT pg_catalog.has_schema_privilege(schema_owner, 'public', 'CREATE') THEN
      GRANT CREATE ON SCHEMA public TO reviewrouter_release_schema_owner;
      temporary_create := true;
    END IF;
    ALTER FUNCTION public.rr_gitlab_managed_branch_update(jsonb,text,jsonb) OWNER TO reviewrouter_release_schema_owner;
    IF temporary_create THEN REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner; END IF;
  END IF;
END
$owner_handoff$;
REVOKE ALL ON FUNCTION public.rr_gitlab_managed_branch_update(jsonb,text,jsonb) FROM PUBLIC;
COMMIT;
