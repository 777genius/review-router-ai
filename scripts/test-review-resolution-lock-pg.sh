#!/bin/bash
set -euo pipefail
repo_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
docker_run() { if [ "${REVIEW_TEST_DOCKER_SUDO:-0}" = 1 ]; then sudo -n docker "$@"; else docker "$@"; fi; }
name="TEST-rr-resolution-lock-$(date +%s)-$$"
started=0
cleanup() { if [ "$started" = 1 ]; then docker_run rm -f "$name" >/dev/null 2>&1 || true; fi; }
trap cleanup EXIT
docker_run run -d --rm --name "$name" -e POSTGRES_PASSWORD=fixture-only postgres:17 >/dev/null
started=1
ready=0
for i in $(seq 1 40); do if docker_run exec "$name" pg_isready -U postgres >/dev/null 2>&1; then ready=1; break; fi; sleep 0.5; done
[ "$ready" = 1 ] || exit 1
docker_run exec -i "$name" psql -v ON_ERROR_STOP=1 -U postgres <<'SQL'
CREATE ROLE reviewrouter_release_schema_owner NOLOGIN;
CREATE ROLE test_api LOGIN PASSWORD 'fixture-only';
CREATE ROLE test_worker LOGIN PASSWORD 'fixture-only';
CREATE TABLE public."RepositoryConnection" (
 "id" text PRIMARY KEY, "workspaceId" text NOT NULL,
 "scmRepositoryIdentityId" text, "lifecycleResolutionMode" text NOT NULL DEFAULT 'legacy_open',
 "lifecycleResolutionActivatedAt" timestamp(3), "lifecycleResolutionActivationVersion" integer NOT NULL DEFAULT 0,
 "lifecycleResolutionWriterDigest" text, "lifecycleResolutionBootstrapJson" jsonb
);
INSERT INTO public."RepositoryConnection" ("id", "workspaceId") VALUES ('repo-a','workspace-a'),('repo-b','workspace-b');
GRANT SELECT, UPDATE("id") ON public."RepositoryConnection" TO reviewrouter_release_schema_owner;
GRANT SELECT ON public."RepositoryConnection" TO test_api, test_worker;
SET ROLE test_api;
DO $$ BEGIN
  BEGIN
    PERFORM 1 FROM public."RepositoryConnection" WHERE id='repo-a' FOR UPDATE;
    RAISE EXCEPTION 'unfixed query unexpectedly allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
SQL
docker_run exec -i "$name" psql -v ON_ERROR_STOP=1 -U postgres < "$repo_root/packages/platform/db/prisma/migrations/000169_review_resolution_repository_lock/migration.sql"
docker_run exec -i "$name" psql -v ON_ERROR_STOP=1 -U postgres <<'SQL'
GRANT EXECUTE ON FUNCTION public.rr_review_resolution_repository_lock(text,text) TO test_api;
DO $$ BEGIN
 IF has_function_privilege('public', 'public.rr_review_resolution_repository_lock(text,text)', 'EXECUTE') THEN RAISE EXCEPTION 'public execute'; END IF;
 IF has_function_privilege('test_worker', 'public.rr_review_resolution_repository_lock(text,text)', 'EXECUTE') THEN RAISE EXCEPTION 'worker execute'; END IF;
 IF has_table_privilege('test_api','public."RepositoryConnection"','UPDATE') THEN RAISE EXCEPTION 'table update'; END IF;
 IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public."RepositoryConnection"'::regclass AND attnum>0 AND NOT attisdropped AND has_column_privilege('test_api',attrelid,attnum,'UPDATE')) THEN RAISE EXCEPTION 'column update'; END IF;
END $$;
SET ROLE test_api;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.rr_review_resolution_repository_lock('workspace-a','repo-a')) <> 1 THEN RAISE EXCEPTION 'own scope'; END IF;
 IF (SELECT count(*) FROM public.rr_review_resolution_repository_lock('workspace-b','repo-a')) <> 0 THEN RAISE EXCEPTION 'cross scope'; END IF;
 BEGIN
   UPDATE public."RepositoryConnection" SET "workspaceId"='workspace-b' WHERE id='repo-a';
   RAISE EXCEPTION 'unexpected update permission';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
END $$;
RESET ROLE;
SQL
docker_run exec -e PGPASSWORD=fixture-only -i "$name" psql -h 127.0.0.1 -v ON_ERROR_STOP=1 -U test_api -d postgres <<'SQL'
DO $$ BEGIN
 IF session_user <> 'test_api' THEN RAISE EXCEPTION 'wrong login'; END IF;
 IF (SELECT count(*) FROM public.rr_review_resolution_repository_lock('workspace-a','repo-a')) <> 1 THEN RAISE EXCEPTION 'login scope'; END IF;
END $$;
SQL
docker_run exec -i "$name" psql -v ON_ERROR_STOP=1 -U postgres <<'SQL' >/dev/null &
SET application_name='rr-resolution-lock-fixture';
BEGIN;
SET ROLE test_api;
SELECT * FROM public.rr_review_resolution_repository_lock('workspace-a','repo-a');
SELECT pg_sleep(8);
COMMIT;
SQL
locker=$!
locked=0
for i in $(seq 1 60); do
  if [ "$(docker_run exec "$name" psql -U postgres -Atqc "SELECT count(*) FROM pg_stat_activity WHERE application_name='rr-resolution-lock-fixture' AND wait_event='PgSleep'")" = 1 ]; then locked=1; break; fi
  sleep 0.1
done
[ "$locked" = 1 ] || { printf '%s\n' 'locker did not acquire its row lock'; exit 1; }
set +e
result=$(docker_run exec -i "$name" psql -v ON_ERROR_STOP=1 -U postgres 2>&1 <<'SQL'
SET lock_timeout = '1s';
UPDATE public."RepositoryConnection" SET "lifecycleResolutionMode"='guarded' WHERE id='repo-a';
SQL
)
status=$?
set -e
wait "$locker"
if [ "$status" -eq 0 ] || [[ "$result" != *"canceling statement due to lock timeout"* ]]; then printf '%s\n' 'exclusive lock assertion failed'; exit 1; fi
printf '%s\n' 'PASS: scoped read, ACL, denied writes and exclusive lock under PostgreSQL 17'
