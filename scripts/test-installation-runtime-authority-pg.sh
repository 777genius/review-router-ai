#!/bin/bash
set -euo pipefail
repo_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
docker_run() { if [ "${REVIEW_TEST_DOCKER_SUDO:-0}" = 1 ]; then sudo -n docker "$@"; else docker "$@"; fi; }
name="TEST-rr-installation-acl-$(date +%s)-$$"
started=0
cleanup() { if [ "$started" = 1 ]; then docker_run rm -f "$name" >/dev/null 2>&1 || true; fi; }
trap cleanup EXIT
docker_run run -d --rm --name "$name" -e POSTGRES_PASSWORD=fixture-only postgres:17 >/dev/null
started=1
ready=0
for i in $(seq 1 40); do if docker_run exec "$name" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then ready=1; break; fi; sleep 0.5; done
[ "$ready" = 1 ] || exit 1
# Standalone installs use a database owner and do not provision SaaS roles.
docker_run exec "$name" createdb -U postgres rr_standalone_test
docker_run exec -i "$name" psql -v ON_ERROR_STOP=1 -U postgres -d rr_standalone_test <<'SQL'
CREATE SEQUENCE public."RepositoryInventoryGeneration" AS bigint;
CREATE TABLE public."GitHubInstallation" (
  id text PRIMARY KEY, "workspaceId" text NOT NULL, "inventoryGeneration" bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active', "updatedAt" timestamp(3) NOT NULL DEFAULT now()
);
CREATE TABLE public."RepositoryConnection" (
  id text PRIMARY KEY, "workspaceId" text NOT NULL, "installationId" text,
  "scmRepositoryIdentityId" text, "lifecycleResolutionMode" text NOT NULL DEFAULT 'legacy_open',
  "lifecycleResolutionActivatedAt" timestamp(3), "lifecycleResolutionActivationVersion" integer NOT NULL DEFAULT 0,
  "lifecycleResolutionWriterDigest" text, "lifecycleResolutionBootstrapJson" jsonb,
  selected boolean NOT NULL DEFAULT true, "updatedAt" timestamp(3) NOT NULL DEFAULT now()
);
INSERT INTO public."GitHubInstallation" (id,"workspaceId") VALUES ('i1','w1');
INSERT INTO public."RepositoryConnection" (id,"workspaceId","installationId") VALUES ('r1','w1','i1');
SQL
docker_run exec -i "$name" psql -v ON_ERROR_STOP=1 -U postgres -d rr_standalone_test < "$repo_root/packages/platform/db/prisma/migrations/000169_review_resolution_repository_lock/migration.sql"
docker_run exec -i "$name" psql -v ON_ERROR_STOP=1 -U postgres -d rr_standalone_test < "$repo_root/packages/platform/db/prisma/migrations/000170_installation_runtime_authority/migration.sql"
docker_run exec -i "$name" psql -v ON_ERROR_STOP=1 -U postgres -d rr_standalone_test <<'SQL'
SELECT nextval('public."RepositoryInventoryGeneration"');
DO $$ BEGIN
 IF (SELECT count(*) FROM public.rr_review_resolution_repository_lock('w1','r1')) <> 1 THEN RAISE EXCEPTION 'standalone resolution lock'; END IF;
 IF NOT public.rr_installation_inventory_advance('i1','w1',1) THEN RAISE EXCEPTION 'standalone advance'; END IF;
 UPDATE public."GitHubInstallation" SET status='removed' WHERE id='i1';
 IF public.rr_removed_installation_unselect_repositories('i1') <> 1 THEN RAISE EXCEPTION 'standalone removal'; END IF;
END $$;
SQL
docker_run exec -i "$name" psql -v ON_ERROR_STOP=1 -U postgres <<'SQL'
CREATE ROLE reviewrouter_release_schema_owner NOLOGIN;
CREATE ROLE test_api LOGIN PASSWORD 'fixture-only';
CREATE ROLE test_worker LOGIN PASSWORD 'fixture-only';
CREATE SEQUENCE public."RepositoryInventoryGeneration" AS bigint;
CREATE TABLE public."GitHubInstallation" (
  id text PRIMARY KEY, "workspaceId" text NOT NULL, "inventoryGeneration" bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active', "updatedAt" timestamp(3) NOT NULL DEFAULT now()
);
CREATE TABLE public."RepositoryConnection" (
  id text PRIMARY KEY, "installationId" text, "workspaceId" text NOT NULL,
  selected boolean NOT NULL DEFAULT true, "updatedAt" timestamp(3) NOT NULL DEFAULT now()
);
INSERT INTO public."GitHubInstallation" (id,"workspaceId") VALUES ('i1','w1'),('i2','w2');
INSERT INTO public."RepositoryConnection" (id,"installationId","workspaceId") VALUES ('r1','i1','w1'),('r2','i2','w2');
GRANT SELECT ON public."GitHubInstallation", public."RepositoryConnection" TO test_api, test_worker;
GRANT UPDATE (status,"updatedAt") ON public."GitHubInstallation" TO test_api;
GRANT USAGE ON SEQUENCE public."RepositoryInventoryGeneration" TO test_worker;
GRANT SELECT (id,"workspaceId","inventoryGeneration",status), UPDATE ("inventoryGeneration","updatedAt") ON public."GitHubInstallation" TO reviewrouter_release_schema_owner;
GRANT SELECT (id,"installationId"), UPDATE (selected,"updatedAt") ON public."RepositoryConnection" TO reviewrouter_release_schema_owner;
GRANT SELECT ON SEQUENCE public."RepositoryInventoryGeneration" TO reviewrouter_release_schema_owner;
SQL
docker_run exec -i "$name" psql -v ON_ERROR_STOP=1 -U postgres < "$repo_root/packages/platform/db/prisma/migrations/000170_installation_runtime_authority/migration.sql"
docker_run exec -i "$name" psql -v ON_ERROR_STOP=1 -U postgres <<'SQL'
GRANT EXECUTE ON FUNCTION public.rr_installation_inventory_advance(text,text,bigint) TO test_worker;
GRANT EXECUTE ON FUNCTION public.rr_removed_installation_unselect_repositories(text) TO test_api;
DO $$ BEGIN
 IF has_function_privilege('public','public.rr_installation_inventory_advance(text,text,bigint)','EXECUTE')
 OR has_function_privilege('public','public.rr_removed_installation_unselect_repositories(text)','EXECUTE')
 OR has_function_privilege('test_api','public.rr_installation_inventory_advance(text,text,bigint)','EXECUTE')
 OR has_function_privilege('test_worker','public.rr_removed_installation_unselect_repositories(text)','EXECUTE') THEN RAISE EXCEPTION 'unexpected EXECUTE'; END IF;
 IF has_column_privilege('test_worker','public."GitHubInstallation"','inventoryGeneration','UPDATE')
 OR has_column_privilege('test_api','public."RepositoryConnection"','selected','UPDATE') THEN RAISE EXCEPTION 'direct write allowed'; END IF;
END $$;
SQL
docker_run exec -e PGPASSWORD=fixture-only -i "$name" psql -h 127.0.0.1 -v ON_ERROR_STOP=1 -U test_worker -d postgres <<'SQL'
DO $$ BEGIN
 IF session_user <> 'test_worker' THEN RAISE EXCEPTION 'wrong login'; END IF;
 BEGIN PERFORM public.rr_installation_inventory_advance('i1','w1',1); RAISE EXCEPTION 'unissued generation';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
SELECT nextval('public."RepositoryInventoryGeneration"');
DO $$ BEGIN
 IF public.rr_installation_inventory_advance('i1','w2',1) THEN RAISE EXCEPTION 'cross workspace'; END IF;
 IF NOT public.rr_installation_inventory_advance('i1','w1',1) THEN RAISE EXCEPTION 'valid advance denied'; END IF;
 IF public.rr_installation_inventory_advance('i1','w1',1) THEN RAISE EXCEPTION 'nonmonotonic advance'; END IF;
 BEGIN PERFORM public.rr_installation_inventory_advance('i1','w1',2); RAISE EXCEPTION 'future generation';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN UPDATE public."GitHubInstallation" SET "workspaceId"='w2' WHERE id='i1'; RAISE EXCEPTION 'anchor mutation allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SQL
docker_run exec -e PGPASSWORD=fixture-only -i "$name" psql -h 127.0.0.1 -v ON_ERROR_STOP=1 -U test_api -d postgres <<'SQL'
DO $$ BEGIN
 IF session_user <> 'test_api' THEN RAISE EXCEPTION 'wrong login'; END IF;
 IF public.rr_removed_installation_unselect_repositories('i1') <> 0 THEN RAISE EXCEPTION 'active installation affected'; END IF;
 BEGIN UPDATE public."RepositoryConnection" SET selected=false WHERE id='r1'; RAISE EXCEPTION 'direct update allowed';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
BEGIN;
UPDATE public."GitHubInstallation" SET status='removed' WHERE id='i1';
DO $$ BEGIN
 IF public.rr_removed_installation_unselect_repositories('i1') <> 1 THEN RAISE EXCEPTION 'remove failed'; END IF;
 IF (SELECT selected FROM public."RepositoryConnection" WHERE id='r1') THEN RAISE EXCEPTION 'selected after removal'; END IF;
 IF NOT (SELECT selected FROM public."RepositoryConnection" WHERE id='r2') THEN RAISE EXCEPTION 'other installation affected'; END IF;
END $$;
ROLLBACK;
DO $$ BEGIN
 IF NOT (SELECT selected FROM public."RepositoryConnection" WHERE id='r1') THEN RAISE EXCEPTION 'rollback failed'; END IF;
END $$;
SQL
docker_run exec -i "$name" psql -v ON_ERROR_STOP=1 -U postgres <<'SQL' >/dev/null &
SET application_name='rr-installation-global-lock-fixture';
BEGIN;
SELECT pg_advisory_xact_lock(hashtextextended('2bfcfa2a4fc2694a76c0ba699e20fed14847c4960fa602dd24c18a1f84370d6e', 0));
SELECT pg_sleep(5);
COMMIT;
SQL
locker=$!
locked=0
for i in $(seq 1 40); do
  if [ "$(docker_run exec "$name" psql -U postgres -Atqc "SELECT count(*) FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE a.application_name='rr-installation-global-lock-fixture' AND l.locktype='advisory' AND l.granted")" = 1 ]; then locked=1; break; fi
  sleep 0.1
done
[ "$locked" = 1 ] || exit 1
set +e
result=$(docker_run exec -e PGPASSWORD=fixture-only -i "$name" psql -h 127.0.0.1 -v ON_ERROR_STOP=1 -U test_api -d postgres 2>&1 <<'SQL'
SET lock_timeout='1s';
SELECT public.rr_removed_installation_unselect_repositories('i1');
SQL
)
status=$?
set -e
wait "$locker"
if [ "$status" -eq 0 ] || [[ "$result" != *"canceling statement due to lock timeout"* ]]; then
  printf '%s\n' 'global transaction fence assertion failed'; exit 1
fi
printf '%s\n' 'PASS: scoped installation operations, real runtime logins, denied direct writes and transactional rollback'
