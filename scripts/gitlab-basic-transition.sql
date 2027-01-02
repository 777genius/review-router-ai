-- Operator-only inventory move within one workspace. Requires PostgreSQL
-- schema 000208 or later and the L1 project/CI checks in the runbook.
\set ON_ERROR_STOP on

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SELECT set_config('rr.basic_direction', :'direction', true),
       set_config('rr.basic_instance', :'instance', true),
       set_config('rr.basic_workspace', :'workspace', true),
       set_config('rr.basic_project', :'project', true),
       set_config('rr.basic_installation', :'installation', true),
       set_config('rr.basic_repository', :'repository', true);
DO $move$
DECLARE
  direction text := current_setting('rr.basic_direction');
  instance text := current_setting('rr.basic_instance');
  workspace text := current_setting('rr.basic_workspace');
  project text := current_setting('rr.basic_project');
  installation text := current_setting('rr.basic_installation');
  repository text := current_setting('rr.basic_repository');
  full_path text;
  parent_path text;
  from_path text;
  to_path text;
  current_path text;
  inventory_key text;
BEGIN
  IF direction NOT IN ('prepare', 'restore') OR workspace = ''
      OR installation = '' OR repository = '' OR project !~ '^[1-9][0-9]{0,15}$' THEN
    RAISE EXCEPTION 'gitlab_basic_transition_invalid_scope';
  END IF;
  -- Shares the project fence with repository transfers and journal creation.
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'rr:gitlab:provision:' || instance || ':' || project, 0
  ));
  SELECT r."fullName" INTO STRICT full_path
  FROM public."RepositoryConnection" r
  WHERE r.id = repository AND r."workspaceId" = workspace
    AND r.provider = 'gitlab' AND r."sourceBaseUrl" = instance
    AND r."externalRepositoryId" = project AND r."gitlabInstallationId" = installation
    AND r.selected AND NOT r.archived AND r."retiredAt" IS NULL;
  parent_path := regexp_replace(full_path, '/[^/]+$', '');
  IF parent_path = full_path OR parent_path = '' THEN
    RAISE EXCEPTION 'gitlab_basic_transition_invalid_path';
  END IF;
  from_path := CASE WHEN direction = 'prepare' THEN parent_path ELSE full_path END;
  to_path := CASE WHEN direction = 'prepare' THEN full_path ELSE parent_path END;

  -- Match the Web inventory lock keys and their ordering.
  FOR inventory_key IN SELECT k FROM unnest(ARRAY[from_path, to_path]) k ORDER BY k COLLATE "C"
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(
      'gitlab-installation-inventory-v1:' ||
      array_to_json(ARRAY[workspace, instance, inventory_key])::text, 0
    ));
  END LOOP;
  SELECT g."namespacePath" INTO STRICT current_path
  FROM public."GitLabInstallation" g
  JOIN public."RepositoryConnection" r ON r."gitlabInstallationId" = g.id
  WHERE g.id = installation AND g."workspaceId" = workspace
    AND g."sourceBaseUrl" = instance AND g."sourceKind" = 'project'
    AND g.status = 'active'
    AND r.id = repository AND r."workspaceId" = workspace
    AND r.provider = 'gitlab' AND r."sourceBaseUrl" = instance
    AND r."externalRepositoryId" = project AND r."fullName" = full_path
    AND r."retiredAt" IS NULL AND r.selected AND NOT r.archived
  FOR UPDATE OF g, r;
  -- Basic may precede canonical identity creation. Never detach or reuse an
  -- identity bound anywhere other than this exact current connection.
  PERFORM 1 FROM public."ScmRepositoryIdentity" s
  WHERE s.provider = 'gitlab' AND s."normalizedSourceBaseUrl" = instance
    AND s."externalRepositoryId" = project
  FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public."RepositoryConnection" r
    LEFT JOIN public."ScmRepositoryIdentity" s
      ON s.provider = 'gitlab' AND s."normalizedSourceBaseUrl" = instance
     AND s."externalRepositoryId" = project
    WHERE r.id = repository AND NOT (
      (r."scmRepositoryIdentityId" IS NULL AND s."scmRepositoryIdentityId" IS NULL)
      OR (
        s."scmRepositoryIdentityId" IS NOT NULL
        AND r."scmRepositoryIdentityId" IS NOT DISTINCT FROM s."scmRepositoryIdentityId"
        AND s."currentRepositoryConnectionId" IS NOT DISTINCT FROM repository
        AND s."currentWorkspaceId" IS NOT DISTINCT FROM workspace
        AND s."boundAt" IS NOT NULL AND s."unboundAt" IS NULL
      )
    )
  ) THEN
    RAISE EXCEPTION 'gitlab_basic_transition_identity_conflict';
  END IF;
  IF current_path NOT IN (from_path, to_path)
    OR EXISTS (SELECT 1 FROM public."RepositoryConnection" r
      WHERE r."gitlabInstallationId" = installation AND r.id <> repository)
    OR EXISTS (SELECT 1 FROM public."GitLabProjectProvisioning" p
      WHERE p."sourceBaseUrl" = instance AND p."projectId" = project)
    OR EXISTS (SELECT 1 FROM public."GitLabInstallation" g
      WHERE g."workspaceId" = workspace AND g."sourceBaseUrl" = instance
        AND g."namespacePath" = to_path AND g.id <> installation)
  THEN
    RAISE EXCEPTION 'gitlab_basic_transition_conflict';
  END IF;
  IF current_path = from_path THEN
    UPDATE public."GitLabInstallation"
    SET "namespacePath" = to_path, "updatedAt" = clock_timestamp(),
        "lastInstalledAt" = clock_timestamp()
    WHERE id = installation;
  END IF;
END
$move$;
COMMIT;
