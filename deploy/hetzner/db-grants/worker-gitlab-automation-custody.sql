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
    'public.rr_gitlab_rotation_change(jsonb,text,jsonb)', 'public.rr_gitlab_managed_branch_update(jsonb,text,jsonb)',
    'public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text,text)',
    'public.rr_gitlab_rotation_candidates(text,integer,text)',
    'public.rr_gitlab_automation_release(text,integer,text,uuid)',
    'public.rr_gitlab_worker_instance_urls()',
    'public.rr_gitlab_worker_instance_app(text)',
    'public.rr_gitlab_api_instance_urls()'] LOOP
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
    ('public.rr_gitlab_automation_lock(jsonb)', 'b0f1d4e377c98e301900796d220997204973804be5dc6f0b80e41c8074c25236'),
    ('public.rr_gitlab_automation_transition(jsonb,text,jsonb)', '358c8bb75009aafe88cf135b886649256c74f05faba824485dbcf35e68715570'),
    ('public.rr_gitlab_automation_fail(text,integer,text,uuid)', 'b944e3cc55f0f2ecebd1b4ac745e382e21a4317b42eec7f144d8547c8382538c'),
    ('public.rr_gitlab_inventory_rename(jsonb,timestamp without time zone,text,text,text,text)', '6085439efdd9b503b7f7607e17a2b394029ece6fe99028c22d3e5f3dd6a102db'),
    ('public.rr_gitlab_project_suspend(jsonb,timestamp without time zone)', '4415659248522962d4f8fa3fab5765fc43c4820d2ac5298706b38f5edb013f41'),
    ('public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text)', 'e37a74fd435643e3657f3804cdbd9f1fa5a5d1239fbd30173c49eac43cb648ab'),
    ('public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text,text)', '115d66edd6065596da0a332eb19c87c9d2d5445f21b8cfa53595e1a12ea9feb6'),
    ('public.rr_gitlab_activation_publisher_ready(jsonb)', 'aeb38931be926f7b542b29b30f43556860b148ca4061b1634ced543c7fb01b6f'),
    ('public.rr_gitlab_rotation_candidates(text,integer)', '3f9039ddf2943a54b7fb70a72546c1a90a24ab2e25ac8bf6eac084e8b24dedf3'),
    ('public.rr_gitlab_rotation_candidates(text,integer,text)', '83bad1ed73b5f098a6877eb4fe6a178ac91e439166a42623a805461bcf0ac4db'),
    ('public.rr_gitlab_rotation_read(jsonb)', 'd52035107fd7d7f7ebfc546e10b6943b09c47e437a75e0cbb48366beb4a2193c'),
    ('public.rr_gitlab_rotation_change(jsonb,text,jsonb)', '16c8b2d825ff16a396c33b61c9d2533a25493442b65698f88f705c805f694b43'),
    ('public.rr_gitlab_managed_branch_update(jsonb,text,jsonb)', 'd4adb442c7191b681f0153fd62cfabd7fe6fb9d4c662bcd87308beb52b3f40a3'),
    ('public.rr_gitlab_automation_release(text,integer,text,uuid)', '031c7caf4fa364067e4b801123479f451f9e1e07b17bbfee1037a46967798ac3'),
    ('public.rr_gitlab_worker_instance_urls()', '70ebfeaa4ce6280bc6f0fe5096c6f360c5ad220aa7861d9654ce086becc6a2cf'),
    ('public.rr_gitlab_worker_instance_app(text)', '1588b9adea484f8e6cb9cc5e8f1158d858eb84ffbf98bff17f1b310dbc00cd67'),
    ('public.rr_gitlab_api_instance_urls()', '7a3408cf1ce527943a9b8b08591e0a3eaf29626fc058bbdc5b0448b3db968b55')
  ) AS expected(signature, digest) LOOP
    target := pg_catalog.to_regprocedure(signature);
    IF target IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
      JOIN pg_catalog.pg_roles owner ON owner.oid = p.proowner JOIN pg_catalog.pg_language lang ON lang.oid = p.prolang
      WHERE p.oid = target AND p.prosecdef AND p.prokind = 'f' AND lang.lanname = 'plpgsql'
        AND p.proconfig = ARRAY['search_path=pg_catalog, pg_temp']::text[]
        AND owner.rolname IN ('reviewrouter_release_schema_owner','reviewrouter',session_user)
        AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc, 'UTF8')), 'hex') = expected_hash
        AND ((signature LIKE '%_release(%' AND NOT p.proretset AND p.prorettype = 'boolean'::regtype)
          OR (signature LIKE '%_instance_urls(%' AND p.proretset AND p.prorettype = 'text'::regtype)
          OR (signature LIKE '%_instance_app(%' AND p.proretset AND p.prorettype = 'record'::regtype)
          OR (signature LIKE '%_lock(%' AND p.proretset AND p.prorettype = 'public."GitLabUserAuthorization"'::regtype)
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
    'ReviewRunAuthorization','ReviewMutationAuthority','ReviewSchedulingPause','GitLabProtectedReviewConfig',
    'GitLabInstance','GitLabInstanceApp'] LOOP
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
GRANT SELECT ("instanceAppId") ON public."GitLabUserAuthorization" TO reviewrouter;
-- The client secret stays ciphertext and leaves only through the grant-bound routine.
GRANT SELECT ("id","baseUrl","disabledAt") ON public."GitLabInstance" TO reviewrouter;
GRANT SELECT ("id","instanceId","ownerUserId","clientId","encryptedClientSecret")
  ON public."GitLabInstanceApp" TO reviewrouter;
GRANT SELECT ("id","projectId","workspaceId","authorizationId","authorizationRevision","userId","phase","accountId","tokenId","rotationAttemptId","replacementTokenId","webhookCreatePending","webhookVerifiedAt","webhookConfigDigest","managedBranchName","managedBranchBaseSha","managedBranchCommitSha","managedBranchRuntimeImage","managedBranchBaseHasRootCi","managedBranchState","managedBranchTargetImage","sourceBaseUrl"),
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
    'public.rr_gitlab_rotation_change(jsonb,text,jsonb)', 'public.rr_gitlab_managed_branch_update(jsonb,text,jsonb)',
    'public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text,text)',
    'public.rr_gitlab_rotation_candidates(text,integer,text)',
    'public.rr_gitlab_automation_release(text,integer,text,uuid)',
    'public.rr_gitlab_worker_instance_urls()',
    'public.rr_gitlab_worker_instance_app(text)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO reviewrouter', signature::regprocedure);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO reviewrouter_worker', signature::regprocedure);
  END LOOP;
  -- The API reads the instance list to decide which ID token issuers it trusts.
  -- Granted here because the denial above removes every earlier grant.
  ALTER FUNCTION public.rr_gitlab_api_instance_urls() OWNER TO reviewrouter;
  GRANT EXECUTE ON FUNCTION public.rr_gitlab_api_instance_urls() TO reviewrouter_api;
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
    'public.rr_gitlab_rotation_change(jsonb,text,jsonb)', 'public.rr_gitlab_managed_branch_update(jsonb,text,jsonb)',
    'public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text,text)',
    'public.rr_gitlab_rotation_candidates(text,integer,text)',
    'public.rr_gitlab_automation_release(text,integer,text,uuid)',
    'public.rr_gitlab_worker_instance_urls()',
    'public.rr_gitlab_worker_instance_app(text)'] LOOP
    IF NOT pg_catalog.has_function_privilege('reviewrouter_worker',signature,'EXECUTE')
      OR pg_catalog.has_function_privilege('public',signature,'EXECUTE')
      OR pg_catalog.has_function_privilege('reviewrouter_api',signature,'EXECUTE')
      OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['reviewrouter_web',
        'reviewrouter_codex_effect_authority','reviewrouter_comment_token_custody']) runtime(role_name)
        WHERE pg_catalog.has_function_privilege(runtime.role_name,signature,'EXECUTE')) THEN
      RAISE EXCEPTION 'gitlab automation custody ACL incompatible';
    END IF;
  END LOOP;
  signature := 'public.rr_gitlab_api_instance_urls()';
  IF NOT pg_catalog.has_function_privilege('reviewrouter_api',signature,'EXECUTE')
    OR EXISTS (SELECT 1 FROM pg_catalog.unnest(ARRAY['public','reviewrouter_web','reviewrouter_worker',
      'reviewrouter_codex_effect_authority','reviewrouter_comment_token_custody']) runtime(role_name)
      WHERE pg_catalog.has_function_privilege(runtime.role_name,signature,'EXECUTE')) THEN
    RAISE EXCEPTION 'gitlab automation custody ACL incompatible';
  END IF;
END
$check$;
COMMIT;
\endif
