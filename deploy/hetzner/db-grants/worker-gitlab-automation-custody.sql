\set ON_ERROR_STOP on
\if :{?gitlab_automation_deny_only}
\else
  \set gitlab_automation_deny_only false
\endif
CREATE TEMP TABLE gitlab_automation_owner_violation (detected boolean) ON COMMIT PRESERVE ROWS;
BEGIN;
SET LOCAL search_path = pg_catalog, pg_temp;
DO $deny$
DECLARE signature text;
DECLARE target oid;
DECLARE recipient record;
BEGIN
  IF current_database() <> 'review_router_dimy' OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = session_user AND rolsuper
  ) THEN RAISE EXCEPTION 'authorized GitLab custody grant session required'; END IF;
  FOREACH signature IN ARRAY ARRAY['public.rr_gitlab_automation_lock(jsonb)',
    'public.rr_gitlab_automation_transition(jsonb,text,jsonb)', 'public.rr_gitlab_automation_fail(text,integer,text,uuid)',
    'public.rr_gitlab_inventory_rename(jsonb,timestamp without time zone,text,text,text,text)',
    'public.rr_gitlab_project_suspend(jsonb,timestamp without time zone)',
    'public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text)',
    'public.rr_gitlab_activation_publisher_ready(jsonb)',
    'public.rr_gitlab_rotation_candidates(text,integer)', 'public.rr_gitlab_rotation_read(jsonb)',
    'public.rr_gitlab_rotation_change(jsonb,text,jsonb)', 'public.rr_gitlab_managed_branch_update(jsonb,text,jsonb)'] LOOP
    target := pg_catalog.to_regprocedure(signature);
    IF target IS NULL THEN CONTINUE; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles o ON o.oid = p.proowner
      WHERE p.oid = target AND o.rolname IN ('reviewrouter', 'reviewrouter_release_schema_owner', session_user)) THEN
      EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', target::regprocedure, session_user);
      INSERT INTO pg_temp.gitlab_automation_owner_violation VALUES (true);
    END IF;
    FOR recipient IN SELECT DISTINCT acl.grantee, r.rolname FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl
      LEFT JOIN pg_catalog.pg_roles r ON r.oid = acl.grantee WHERE p.oid = target AND acl.grantee <> p.proowner
    LOOP
      EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM %s CASCADE', target::regprocedure,
        CASE WHEN recipient.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.quote_ident(recipient.rolname) END);
    END LOOP;
  END LOOP;
END
$deny$;
COMMIT;
\if :gitlab_automation_deny_only
DO $denied_owner$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_temp.gitlab_automation_owner_violation) THEN
    RAISE EXCEPTION 'gitlab automation custody owner was untrusted';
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
  IF EXISTS (SELECT 1 FROM pg_temp.gitlab_automation_owner_violation) THEN
    RAISE EXCEPTION 'gitlab automation custody owner was untrusted';
  END IF;
  FOR signature, expected_hash IN SELECT * FROM (VALUES
    ('public.rr_gitlab_automation_lock(jsonb)', 'e86f17fa5e2d47b4a9b1d65c3c49598665b5d1f3e296946fdb2526ed5f08c90d'),
    ('public.rr_gitlab_automation_transition(jsonb,text,jsonb)', '358c8bb75009aafe88cf135b886649256c74f05faba824485dbcf35e68715570'),
    ('public.rr_gitlab_automation_fail(text,integer,text,uuid)', 'b944e3cc55f0f2ecebd1b4ac745e382e21a4317b42eec7f144d8547c8382538c'),
    ('public.rr_gitlab_inventory_rename(jsonb,timestamp without time zone,text,text,text,text)', '0e0759a128159ba15d46c08c3d0b5d02b09fd9f6e52008a4ec8bd13e14e59085'),
    ('public.rr_gitlab_project_suspend(jsonb,timestamp without time zone)', '56c6d5bd39ca7f0c512aeb88e2ab89e8cce0129038ad1cf04c756724a9100995'),
    ('public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text)', 'a2f79f402a4626dcf4fdba057371340cf0484bbe710a203560f00dc925a3b635'),
    ('public.rr_gitlab_activation_publisher_ready(jsonb)', '80b7c20815500ebfc02d5ebda554f13cfc5b24c54b30ff5478b5ef2e0f911949'),
    ('public.rr_gitlab_rotation_candidates(text,integer)', 'd1b948101f1f1569ecfb6c17b4901dbd8708e6b68002594035db8c483b941b1c'),
    ('public.rr_gitlab_rotation_read(jsonb)', 'd4a1b9b1b3874f15c40906afcf2cccb27902a93b787a55eeaef806083f7c8def'),
    ('public.rr_gitlab_rotation_change(jsonb,text,jsonb)', '8b2f4e0c53c0c70028e4b71c28bee1e1f9b35669992fbff9ab39433355d848b1'),
    ('public.rr_gitlab_managed_branch_update(jsonb,text,jsonb)', '00f1aa4c88a7db786663c59caaee0268ec074c6517cf10c6f49803326d9482e7')
  ) AS expected(signature, digest) LOOP
    target := pg_catalog.to_regprocedure(signature);
    IF target IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_roles owner ON owner.oid = p.proowner JOIN pg_catalog.pg_language lang ON lang.oid = p.prolang
      WHERE p.oid = target AND p.prosecdef AND p.prokind = 'f' AND lang.lanname = 'plpgsql'
        AND p.proconfig = ARRAY['search_path=pg_catalog, pg_temp']::text[]
        AND owner.rolname IN ('reviewrouter_release_schema_owner','reviewrouter',session_user)
        AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc, 'UTF8')), 'hex') = expected_hash
        AND ((signature LIKE '%_lock(%' AND p.proretset AND p.prorettype = 'public."GitLabUserAuthorization"'::regtype)
          OR (signature LIKE '%_transition(%' AND NOT p.proretset AND p.prorettype = 'boolean'::regtype)
          OR (signature LIKE '%_fail(%' AND NOT p.proretset AND p.prorettype = 'boolean'::regtype)
          OR (signature LIKE '%_rename(%' AND NOT p.proretset AND p.prorettype = 'boolean'::regtype)
          OR (signature LIKE '%_suspend(%' AND NOT p.proretset AND p.prorettype = 'boolean'::regtype)
          OR (signature LIKE '%_publication_credential(%' AND p.proretset AND p.prorettype = 'record'::regtype)
          OR (signature LIKE '%_publisher_ready(%' AND NOT p.proretset AND p.prorettype = 'boolean'::regtype)
          OR (signature LIKE '%_rotation_candidates(%' AND p.proretset AND p.prorettype = 'record'::regtype)
          OR (signature LIKE '%_rotation_read(%' AND p.proretset AND p.prorettype = 'record'::regtype)
          OR (signature LIKE '%_rotation_change(%' AND NOT p.proretset AND p.prorettype = 'boolean'::regtype)
          OR (signature LIKE '%_managed_branch_update(%' AND NOT p.proretset AND p.prorettype = 'boolean'::regtype))
    ) THEN RAISE EXCEPTION 'gitlab automation custody routine integrity failed'; END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='reviewrouter' AND NOT rolsuper AND NOT rolbypassrls)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='reviewrouter_worker' AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls)
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['reviewrouter_api','reviewrouter_web','reviewrouter_worker',
      'reviewrouter_codex_effect_authority','reviewrouter_comment_token_custody']) runtime(role_name)
      WHERE pg_catalog.pg_has_role(runtime.role_name,'reviewrouter','MEMBER')) THEN
    RAISE EXCEPTION 'gitlab automation custody role topology incompatible';
  END IF;
  FOREACH relation_name IN ARRAY ARRAY['User','UserExternalIdentity','ReviewRequestedIntent','RepositoryConnection',
    'GitLabInstallation','GitLabProjectProvisioning','GitLabProjectPublisherCredential','GitLabUserAuthorization','WorkspaceMember','ScmRepositoryIdentity',
    'ReviewPublicationAttemptV2','ReviewPublicationClaimTermV2','ReviewPublicationOperationV2','ReviewPublicationOperationAttemptV2',
    'ReviewRunAuthorization','ReviewMutationAuthority','ReviewSchedulingPause','GitLabProtectedReviewConfig'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_roles o ON o.oid=c.relowner
      WHERE c.oid=pg_catalog.to_regclass(pg_catalog.format('public.%I',relation_name))
        AND o.rolname IN ('reviewrouter','reviewrouter_release_schema_owner',session_user)) THEN
      RAISE EXCEPTION 'gitlab automation custody table owner incompatible';
    END IF;
  END LOOP;
END
$verify$;
-- Only the non-runtime owner sees ciphertext; the worker gets it through a
-- selected-project scoped function, not through table or column privileges.
GRANT SELECT, UPDATE ("status","revision","login","encryptedAccessToken","encryptedRefreshToken",
  "accessTokenExpiresAt","refreshAttemptId","refreshDeadline","updatedAt")
  ON public."GitLabUserAuthorization" TO reviewrouter;
GRANT SELECT ("id","projectId","workspaceId","authorizationId","authorizationRevision","userId","phase","accountId","tokenId","rotationAttemptId","replacementTokenId","webhookCreatePending","webhookVerifiedAt","webhookConfigDigest","managedBranchName","managedBranchBaseSha","managedBranchCommitSha","managedBranchRuntimeImage","managedBranchBaseHasRootCi","managedBranchState","managedBranchTargetImage"),
  UPDATE ("phase","updatedAt","authorizationRevision","rotationAttemptId","replacementTokenId","tokenId","managedBranchCommitSha","managedBranchRuntimeImage","managedBranchState","managedBranchTargetImage")
  ON public."GitLabProjectProvisioning" TO reviewrouter;
GRANT SELECT, INSERT, DELETE ON public."GitLabProjectPublisherCredential" TO reviewrouter;
-- The publication routine runs as reviewrouter, not the migration/table owner.
-- It needs only the configuration and pause columns used by its existing
-- fenced predicates; do not grant the worker direct access to these tables.
GRANT SELECT ("requestId", "protectedBranch", "configSha", "runtimeImage", "configRefUri")
  ON public."GitLabProtectedReviewConfig" TO reviewrouter;
-- A completed branch update deletes configs that were never submitted.
GRANT SELECT ("submittedPipelineId"), DELETE ON public."GitLabProtectedReviewConfig" TO reviewrouter;
GRANT SELECT ("workspaceId", "scopeKey", "repositoryConnectionId", "paused")
  ON public."ReviewSchedulingPause" TO reviewrouter;
GRANT UPDATE ("namespacePath", "updatedAt") ON public."GitLabInstallation" TO reviewrouter;
GRANT UPDATE ("owner", "name", "fullName", "defaultBranch", "visibility", "archived", "setupStatus", "lastSyncedAt", "updatedAt")
  ON public."RepositoryConnection" TO reviewrouter;
DO $handoff$
DECLARE signature text;
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY['User','ReviewRequestedIntent','RepositoryConnection','GitLabInstallation',
    'GitLabProjectProvisioning','GitLabUserAuthorization','WorkspaceMember','ScmRepositoryIdentity'] LOOP
    IF NOT pg_catalog.has_any_column_privilege('reviewrouter',pg_catalog.format('public.%I',relation_name),'UPDATE') THEN
      RAISE EXCEPTION 'gitlab automation custody owner cannot lock relation';
    END IF;
  END LOOP;
  FOREACH signature IN ARRAY ARRAY['public.rr_gitlab_automation_lock(jsonb)',
    'public.rr_gitlab_automation_transition(jsonb,text,jsonb)', 'public.rr_gitlab_automation_fail(text,integer,text,uuid)',
    'public.rr_gitlab_inventory_rename(jsonb,timestamp without time zone,text,text,text,text)',
    'public.rr_gitlab_project_suspend(jsonb,timestamp without time zone)',
    'public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text)',
    'public.rr_gitlab_activation_publisher_ready(jsonb)',
    'public.rr_gitlab_rotation_candidates(text,integer)', 'public.rr_gitlab_rotation_read(jsonb)',
    'public.rr_gitlab_rotation_change(jsonb,text,jsonb)', 'public.rr_gitlab_managed_branch_update(jsonb,text,jsonb)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO reviewrouter', signature::regprocedure);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO reviewrouter_worker', signature::regprocedure);
  END LOOP;
END
$handoff$;
DO $check$
DECLARE signature text;
DECLARE dependency record;
BEGIN
  FOR dependency IN SELECT * FROM (VALUES
    ('public."GitLabProtectedReviewConfig"', 'requestId'),
    ('public."GitLabProtectedReviewConfig"', 'protectedBranch'),
    ('public."GitLabProtectedReviewConfig"', 'configSha'),
    ('public."GitLabProtectedReviewConfig"', 'runtimeImage'),
    ('public."GitLabProtectedReviewConfig"', 'configRefUri'),
    ('public."GitLabProtectedReviewConfig"', 'submittedPipelineId'),
    ('public."ReviewSchedulingPause"', 'workspaceId'),
    ('public."ReviewSchedulingPause"', 'scopeKey'),
    ('public."ReviewSchedulingPause"', 'repositoryConnectionId'),
    ('public."ReviewSchedulingPause"', 'paused')
  ) AS required(relation_name, column_name) LOOP
    IF NOT pg_catalog.has_column_privilege('reviewrouter', dependency.relation_name, dependency.column_name, 'SELECT') THEN
      RAISE EXCEPTION 'gitlab publication custody owner cannot read dependency';
    END IF;
  END LOOP;
  FOREACH signature IN ARRAY ARRAY['public.rr_gitlab_automation_lock(jsonb)',
    'public.rr_gitlab_automation_transition(jsonb,text,jsonb)', 'public.rr_gitlab_automation_fail(text,integer,text,uuid)',
    'public.rr_gitlab_inventory_rename(jsonb,timestamp without time zone,text,text,text,text)',
    'public.rr_gitlab_project_suspend(jsonb,timestamp without time zone)',
    'public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text)',
    'public.rr_gitlab_activation_publisher_ready(jsonb)',
    'public.rr_gitlab_rotation_candidates(text,integer)', 'public.rr_gitlab_rotation_read(jsonb)',
    'public.rr_gitlab_rotation_change(jsonb,text,jsonb)', 'public.rr_gitlab_managed_branch_update(jsonb,text,jsonb)'] LOOP
    IF NOT pg_catalog.has_function_privilege('reviewrouter_worker',signature,'EXECUTE')
      OR pg_catalog.has_function_privilege('public',signature,'EXECUTE')
      OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['reviewrouter_api','reviewrouter_web',
        'reviewrouter_codex_effect_authority','reviewrouter_comment_token_custody']) runtime(role_name)
        WHERE pg_catalog.has_function_privilege(runtime.role_name,signature,'EXECUTE')) THEN
      RAISE EXCEPTION 'gitlab automation custody ACL incompatible';
    END IF;
  END LOOP;
END
$check$;
COMMIT;
\endif
