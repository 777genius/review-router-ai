\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'rr_transfer_test' OR current_setting('server_version_num')::integer/10000<>17
 THEN RAISE EXCEPTION 'disposable_pg17_required'; END IF;
END $$;
CREATE ROLE rr_r05_owner NOLOGIN;
CREATE ROLE reviewrouter_api NOLOGIN;
CREATE ROLE reviewrouter_web NOLOGIN;
CREATE ROLE reviewrouter_worker NOLOGIN;
ALTER TABLE "RepositoryConnection" OWNER TO rr_r05_owner;
GRANT CREATE ON SCHEMA public TO rr_r05_owner;
GRANT SELECT,UPDATE ON "RepositoryConnection" TO reviewrouter_api,reviewrouter_web,reviewrouter_worker;
INSERT INTO "Workspace"(id,name,slug,"updatedAt") VALUES ('r05','r05','r05',now()), ('r05-new','r05-new','r05-new',now());
INSERT INTO "ScmRepositoryIdentity"("scmRepositoryIdentityId",provider,"normalizedSourceBaseUrl","externalRepositoryId","createdAt") VALUES ('id','gitlab','https://a.example','42',now());
INSERT INTO "RepositoryConnection"(id,"workspaceId",provider,"sourceBaseUrl","externalRepositoryId", "scmRepositoryIdentityId",owner,name,"fullName","defaultBranch",visibility,"updatedAt") VALUES('a','r05','gitlab','https://a.example','42','id','x','a','x/a','main','private',now());
INSERT INTO "GitLabInstallation"(id,"workspaceId","namespacePath","sourceKind","sourceBaseUrl","updatedAt") VALUES
 ('ia','r05','x/a','project','https://a.example',now()),('ib','r05-new','x/a','project','https://a.example',now());
UPDATE "RepositoryConnection" SET "gitlabInstallationId"='ia' WHERE id='a';
ALTER FUNCTION rr_gitlab_inventory_apply(text,text,text,timestamp,jsonb,jsonb) OWNER TO rr_r05_owner;
GRANT EXECUTE ON FUNCTION rr_gitlab_inventory_apply(text,text,text,timestamp,jsonb,jsonb) TO reviewrouter_web;
GRANT SELECT, UPDATE ON "GitLabInstallation" TO rr_r05_owner;
INSERT INTO "ReviewHistoryPullRequest"(id,"workspaceId","scmRepositoryIdentityId","pullRequestNumber")
VALUES ('r05-history','r05','id',7);
GRANT SELECT ON "ReviewHistoryPullRequest" TO reviewrouter_web,reviewrouter_api,reviewrouter_worker;
SET ROLE rr_r05_owner;
SET LOCAL reviewrouter.transfer_cutover = 'retired-readers-drained';
\i scripts/gitlab-repository-transfer/enable.sql
SET LOCAL reviewrouter.retiring_repository_id='a';
UPDATE "RepositoryConnection" SET "retiredAt"=clock_timestamp(),selected=false WHERE id='a';
INSERT INTO "RepositoryConnection"(id,"workspaceId",provider,"sourceBaseUrl","externalRepositoryId", "scmRepositoryIdentityId",owner,name,"fullName","defaultBranch",visibility,"updatedAt") VALUES('b','r05-new','gitlab','https://a.example','42','id','x','a','x/a','main','private',now());
UPDATE "RepositoryConnection" SET "gitlabInstallationId"='ib' WHERE id='b';
RESET ROLE;
SET SESSION AUTHORIZATION reviewrouter_web;
DO $inventory$
DECLARE project jsonb := '[{"externalRepositoryId":"42","owner":"x","name":"a","fullName":"x/a","defaultBranch":"main","visibility":"private","setupStatus":"configured","archived":false}]';
BEGIN
 IF rr_gitlab_inventory_apply('r05-new','ib','https://a.example',localtimestamp,'["42"]',project) <> 1
 THEN RAISE EXCEPTION 'inventory did not apply'; END IF;
 BEGIN
  PERFORM rr_gitlab_inventory_apply('r05','ia','https://a.example',localtimestamp,'["42"]',project);
  RAISE EXCEPTION 'stale install succeeded';
 EXCEPTION WHEN SQLSTATE 'RRGL1' THEN RAISE NOTICE 'PASS inventory owner sees current only and rejects stale installation'; END;
END $inventory$;
RESET SESSION AUTHORIZATION;
DO $verify$
DECLARE r text; result text[];
BEGIN
FOREACH r IN ARRAY ARRAY['reviewrouter_web','reviewrouter_worker','reviewrouter_api'] LOOP
EXECUTE 'SET LOCAL ROLE ' || r;
IF NOT EXISTS (SELECT 1 FROM "ReviewHistoryPullRequest" WHERE "workspaceId"='r05' AND "scmRepositoryIdentityId"='id' AND "pullRequestNumber"=7)
THEN RAISE EXCEPTION 'history disappeared'; END IF;
SELECT array_agg(id) INTO result FROM "RepositoryConnection" WHERE provider='gitlab' AND "sourceBaseUrl"='https://a.example' AND "externalRepositoryId"='42';
IF result IS DISTINCT FROM ARRAY['b'] THEN RAISE EXCEPTION 'ambiguous legacy lookup'; END IF;
UPDATE "RepositoryConnection" SET selected=true WHERE id='a';
IF FOUND THEN RAISE EXCEPTION 'legacy writer resurrected'; END IF;
UPDATE "RepositoryConnection" SET selected=true WHERE id='b';
IF NOT FOUND THEN RAISE EXCEPTION 'current writer blocked'; END IF;
RAISE NOTICE 'PASS %: old lookup unambiguous, stale update ignored, current visible', r;
RESET ROLE;
END LOOP;
END $verify$;
ROLLBACK;
