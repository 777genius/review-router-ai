#!/usr/bin/env bash
# Real PG17 ACL/trigger contract. Pass an explicit psql command prefix, targeting
# a fresh disposable server only (native psql or docker exec -i CONTAINER psql).
set -euo pipefail
export LC_ALL=C
if [ "$#" -eq 0 ]; then
  echo "usage: $0 <psql command prefix...>" >&2
  exit 2
fi
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
GRANT_SQL="${RR_WORKER_SYNC_GRANT_SQL:-$ROOT/deploy/hetzner/db-grants/worker-repository-sync.sql}"
MIGRATIONS="$ROOT/packages/platform/db/prisma/migrations"
INSTALLATION_GATE_SQL="${RR_INSTALLATION_GATE_SQL:-}"
PSQL=("$@")
mkdir -p "$ROOT/tmp"
WORK="$(mktemp -d "$ROOT/tmp/worker-sync-contract.XXXXXX")"
holder_pid=""
gate_api_pid=""
gate_worker_pid=""
cleanup() {
  local status=$?
  for session_pid in "$gate_api_pid" "$gate_worker_pid"; do
    if [ -n "$session_pid" ]; then
      kill "$session_pid" 2>/dev/null || true
      wait "$session_pid" 2>/dev/null || true
    fi
  done
  if [ -n "$holder_pid" ]; then
    kill "$holder_pid" 2>/dev/null || true
    wait "$holder_pid" 2>/dev/null || true
  fi
  exit "$status"
}
trap cleanup EXIT
fail() { echo "FAIL: $* (fixture logs: $WORK)" >&2; exit 1; }
admin() { "${PSQL[@]}" -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d postgres; }
database() { "${PSQL[@]}" -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d review_router_dimy "$@"; }
owner() { database -U reviewrouter "$@"; }
worker() { database -U reviewrouter_worker "$@"; }
apply_grant() { database < "$GRANT_SQL" > "$WORK/grant.log" 2>&1; }
column_absent() {
  [ "$(owner -qAt -c "SELECT has_column_privilege('reviewrouter_worker','public.\"RepositoryConnection\"','scmRepositoryIdentityId','UPDATE')")" = f ] || fail "SCM UPDATE was granted after refusal"
}
# Reproduce an actual stale-grant state *before* every refused guard check.
# Both table-level and independent column grants must exist; a rollback-only
# revoke would otherwise pass a test that begins from an already-clean ACL.
reintroduce_worker_write_drift() {
  owner -c 'GRANT INSERT, UPDATE, DELETE, TRUNCATE ON public."RepositoryConnection", public."GitHubInstallation" TO reviewrouter_worker' > /dev/null
  owner -c 'GRANT INSERT ("id","workspaceId","fullName","installationId"), UPDATE ("id","fullName","installationId","scmRepositoryIdentityId") ON public."RepositoryConnection" TO reviewrouter_worker' > /dev/null
  owner -c 'GRANT INSERT ("id","workspaceId"), UPDATE ("id","workspaceId") ON public."GitHubInstallation" TO reviewrouter_worker' > /dev/null
  local before
  before="$(owner -qAt -c "SELECT
    has_table_privilege('reviewrouter_worker','public.\"RepositoryConnection\"','INSERT'),
    has_table_privilege('reviewrouter_worker','public.\"GitHubInstallation\"','DELETE'),
    EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute a
      CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) acl
      WHERE a.attrelid='public.\"RepositoryConnection\"'::regclass
        AND a.attname='fullName'
        AND acl.grantee='reviewrouter_worker'::regrole
        AND acl.privilege_type='INSERT'
    ),
    EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute a
      CROSS JOIN LATERAL pg_catalog.aclexplode(a.attacl) acl
      WHERE a.attrelid='public.\"GitHubInstallation\"'::regclass
        AND a.attname='workspaceId'
        AND acl.grantee='reviewrouter_worker'::regrole
        AND acl.privilege_type='UPDATE'
    )")"
  [ "$before" = 't|t|t|t' ] ||
    fail "pre-refusal worker table/independent column writes were not actually present ($before)"
}
worker_write_absent() {
  local label="$1"
  local result
  # Dynamically examine every current column, not only a small sample of
  # allowed columns, so adding an untested writable column cannot pass.
  result="$(owner -qAt -c "SELECT
    EXISTS (
      SELECT 1 FROM pg_catalog.pg_class c
      WHERE c.oid IN (
        'public.\"RepositoryConnection\"'::regclass,
        'public.\"GitHubInstallation\"'::regclass
      ) AND (
        has_table_privilege('reviewrouter_worker',c.oid,'INSERT')
        OR has_table_privilege('reviewrouter_worker',c.oid,'UPDATE')
        OR has_table_privilege('reviewrouter_worker',c.oid,'DELETE')
        OR has_table_privilege('reviewrouter_worker',c.oid,'TRUNCATE')
      )
    ),
    EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute a
      WHERE a.attrelid IN (
        'public.\"RepositoryConnection\"'::regclass,
        'public.\"GitHubInstallation\"'::regclass
      ) AND a.attnum > 0 AND NOT a.attisdropped AND (
        has_column_privilege('reviewrouter_worker',a.attrelid,a.attnum,'INSERT')
        OR has_column_privilege('reviewrouter_worker',a.attrelid,a.attnum,'UPDATE')
      )
    )")"
  [ "$result" = 'f|f' ] ||
    fail "$label left any worker table or column writes after refused guard verification ($result)"
  [ "$(owner -qAt -c "SELECT EXISTS (
    SELECT 1 FROM pg_proc routine
    CROSS JOIN unnest(ARRAY['public','reviewrouter_api','reviewrouter_web',
      'reviewrouter_worker','reviewrouter_codex_effect_authority',
      'reviewrouter_comment_token_custody']) runtime_role
    WHERE routine.oid IN (
      to_regprocedure('public.rr_installation_inventory_advance(text,text,bigint)'),
      to_regprocedure('public.rr_removed_installation_unselect_repositories(text)'),
      to_regprocedure('public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)')
    ) AND has_function_privilege(runtime_role,routine.oid,'EXECUTE')
  )")" = f ] || fail "$label retained runtime installation helper EXECUTE after refusal"
  deny_worker "$label-no-write" "$(insert_repo_sql "forbidden-$label" 'workspace-2' 'installation-1' '1088' 1088)"
}
deny_worker() {
  local label="$1" sql="$2"
  if worker -c "$sql" > "$WORK/$label.log" 2>&1; then fail "$label unexpectedly succeeded"; fi
  grep -Eq 'ERROR:[[:space:]]+42501:' "$WORK/$label.log" || fail "$label did not fail with SQLSTATE 42501"
  echo "ok - $label denied with 42501"
}
insert_repo_sql() {
  local id="$1" workspace="$2" installation="$3" external="$4"
  local repository_id="$5" provider="${6:-github}" source="${7:-https://github.com}"
  printf 'INSERT INTO public."RepositoryConnection" ("id","workspaceId","installationId","provider","sourceBaseUrl","externalRepositoryId","githubRepositoryId","owner","name","fullName","defaultBranch","visibility") VALUES ('"'"'%s'"'"','"'"'%s'"'"','"'"'%s'"'"','"'"'%s'"'"','"'"'%s'"'"','"'"'%s'"'"',%s,'"'"'owner'"'"','"'"'repo'"'"','"'"'owner/repo'"'"','"'"'main'"'"','"'"'private'"'"');' \
    "$id" "$workspace" "$installation" "$provider" "$source" "$external" "$repository_id"
}
webhook_execute_narrow() {
  local result
  result="$(owner -qAt -c "SELECT
    has_function_privilege('reviewrouter_api','public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)','EXECUTE'),
    EXISTS (
      SELECT 1 FROM unnest(ARRAY['public','reviewrouter_web','reviewrouter_worker',
        'reviewrouter_codex_effect_authority','reviewrouter_comment_token_custody']) runtime_role
      WHERE has_function_privilege(runtime_role,'public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)','EXECUTE')
    ),
    EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid='public.\"RepositoryConnection\"'::regclass
        AND attnum>0 AND NOT attisdropped
        AND has_column_privilege('reviewrouter_api',attrelid,attnum,'UPDATE')
    )")"
  [ "$result" = 't|f|f' ] || fail "webhook execution or API repository columns widened ($result)"
}
webhook_metadata_applies() {
  local label="$1"
  # This ACL fixture constructs the already-claimed effect marker explicitly.
  # The signed HTTP fixture separately proves the real delivery claim path.
  database -U reviewrouter_api -v webhook_label="$label" > "$WORK/webhook-$label.log" 2>&1 <<'SQL' || { cat "$WORK/webhook-$label.log" >&2; fail "webhook mutation failed for $label"; }
BEGIN;
SET LOCAL TIME ZONE 'UTC';
SELECT set_config('reviewrouter.test_webhook_label', :'webhook_label', true);
UPDATE public."GitHubWebhookFence" SET "effectTransactionId"=txid_current()
  WHERE "deliveryId"='repository-webhook-acl';
DO $probe$
DECLARE expected_sync timestamp without time zone;
DECLARE expected_selected boolean;
DECLARE applied integer;
BEGIN
  IF session_user <> 'reviewrouter_api' THEN RAISE EXCEPTION 'actual API LOGIN required'; END IF;
  SELECT "lastSyncedAt" AT TIME ZONE 'UTC', selected INTO expected_sync, expected_selected
    FROM public."RepositoryConnection" WHERE id='repo-webhook-acl';
  applied := public.rr_repository_webhook_apply(
    'repository-webhook-acl',repeat('a',64),repeat('b',64),1,repeat('c',64),
    'repo-webhook-acl','workspace-1','installation-webhook',NULL,
    expected_sync,expected_selected,(clock_timestamp() AT TIME ZONE 'UTC')::timestamp,
    jsonb_build_object('kind','metadata','fields',
      jsonb_build_object('name',current_setting('reviewrouter.test_webhook_label'))));
  IF applied <> 1 THEN RAISE EXCEPTION 'webhook metadata was not applied'; END IF;
END
$probe$;
COMMIT;
SQL
  [ "$(owner -qAt -c "SELECT name || '|' || \"workspaceId\" || '|' || \"installationId\" || '|' || \"githubRepositoryId\"::text FROM public.\"RepositoryConnection\" WHERE id='repo-webhook-acl'")" = "$label|workspace-1|installation-webhook|1701" ] ||
    fail "webhook metadata did not persist without changing identity for $label"
  webhook_execute_narrow
}
# PG17 INHERIT and SET are independent membership capabilities.
deny_inherited_owner_authority() {
  local phase="$1" protected_owner="$2" runtime_role="$3" membership="${4:-usage}"
  local label="$phase-$protected_owner-$runtime_role"
  local expected_usage=t expected_update=t switch_role=false effective_role="$runtime_role"
  local observed
  if [ "$membership" = mixed ]; then
    [ "$runtime_role" = reviewrouter_api ] || fail "mixed owner fixture requires the dedicated API role"
    label="$label-mixed"
    expected_usage=f; expected_update=f; switch_role=true; effective_role=rr_mixed_owner_bridge
  elif [ "$membership" != usage ]; then
    fail "unsupported protected-owner membership mode"
  fi
  if [ "$membership" = mixed ]; then
    database -v protected_owner="$protected_owner" -v runtime_role="$runtime_role" > /dev/null <<'SQL'
CREATE ROLE rr_mixed_owner_bridge NOLOGIN;
GRANT :"protected_owner" TO rr_mixed_owner_bridge WITH ADMIN FALSE, INHERIT TRUE, SET FALSE;
GRANT rr_mixed_owner_bridge TO :"runtime_role" WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;
SQL
  else
    database -v protected_owner="$protected_owner" -v runtime_role="$runtime_role" > /dev/null <<'SQL'
GRANT :"protected_owner" TO :"runtime_role" WITH ADMIN FALSE, INHERIT TRUE, SET FALSE;
SQL
  fi
  observed="$(database -U "$runtime_role" -v protected_owner="$protected_owner" -qAt <<'SQL'
SELECT session_user, current_user,
  pg_catalog.pg_has_role(current_user, :'protected_owner'::regrole, 'USAGE'),
  pg_catalog.pg_has_role(current_user, :'protected_owner'::regrole, 'SET'),
  pg_catalog.has_column_privilege(current_user, 'public."RepositoryConnection"', 'name', 'UPDATE');
SQL
)"
  [ "$observed" = "$runtime_role|$runtime_role|$expected_usage|f|$expected_update" ] ||
    fail "$label did not establish the exact protected-owner reachability ($observed)"
  [ "$(database -U "$runtime_role" -qAt -v runtime_role="$runtime_role" \
    -v effective_role="$effective_role" -v switch_role="$switch_role" <<'SQL'
BEGIN;
\if :switch_role
SET LOCAL ROLE :"effective_role";
\endif
SELECT session_user=:'runtime_role' AND current_user=:'effective_role';
UPDATE public."RepositoryConnection" SET name=name WHERE id='repo-webhook-acl' RETURNING 1;
ROLLBACK;
SQL
)" = $'t\n1' ] || fail "$label owner write precondition did not reach the actual row"
  if [ "$phase" = post_acl ]; then
    reintroduce_worker_write_drift
    if apply_grant; then fail "$label inherited owner authority was accepted"; fi
    cp "$WORK/grant.log" "$WORK/$label.log"
    grep -Eq 'ERROR:[[:space:]]+P0001: (installation|repository webhook) runtime owner authority incompatible' "$WORK/$label.log" ||
      fail "$label failed without the protected-owner refusal"
  else
    if { echo 'BEGIN; SET LOCAL ROLE reviewrouter_release_schema_owner;'; cat "$RR_INSTALLATION_ACL_FRAGMENT_SQL"; echo 'COMMIT;'; } |
      database > "$WORK/$label.log" 2>&1; then
      fail "$label canonical ACL accepted inherited helper-owner authority"
    fi
    grep -Eq 'ERROR:[[:space:]]+P0001: (installation|repository webhook) runtime authority incompatible' "$WORK/$label.log" ||
      fail "$label canonical ACL failed for an unrelated reason"
  fi
  # The production check refuses authority; fixture cleanup removes the bad edge.
  if [ "$membership" = mixed ]; then
    database -v runtime_role="$runtime_role" > /dev/null <<'SQL'
REVOKE rr_mixed_owner_bridge FROM :"runtime_role";
DROP ROLE rr_mixed_owner_bridge;
SQL
  else
    database -v protected_owner="$protected_owner" -v runtime_role="$runtime_role" > /dev/null <<'SQL'
REVOKE :"protected_owner" FROM :"runtime_role";
SQL
  fi
  observed="$(database -U "$runtime_role" -v protected_owner="$protected_owner" -qAt <<'SQL'
SELECT pg_catalog.pg_has_role(current_user, :'protected_owner'::regrole, 'USAGE'),
  pg_catalog.pg_has_role(current_user, :'protected_owner'::regrole, 'SET');
SQL
)"
  [ "$observed" = 'f|f' ] || fail "$label fixture membership survived cleanup ($observed)"
  if [ "$phase" = post_acl ]; then
    worker_write_absent "$label"
    apply_grant || fail "$label post-ACL recovery failed after membership cleanup"
  else
    webhook_execute_narrow
    { echo 'BEGIN; SET LOCAL ROLE reviewrouter_release_schema_owner;'; cat "$RR_INSTALLATION_ACL_FRAGMENT_SQL"; echo 'COMMIT;'; } |
      database > "$WORK/$label-recovered.log" 2>&1 ||
      fail "$label canonical ACL recovery failed after membership cleanup"
  fi
  webhook_execute_narrow
  echo "ok - $label rejects inherited owner authority and recovers without wider grants"
}

# Cross-profile membership defeats distinct grantees even without owner access.
deny_cross_runtime_authority() {
  local phase="$1" runtime_role="$2" peer="$3" membership="$4"
  local label="$phase-$runtime_role-$peer-$membership"
  local inherit_option=false set_option=false switch_role=false
  local expected_usage=f expected_set=f effective_role="$runtime_role"
  local helper webhook_probe observed before
  case "$membership" in
    usage) inherit_option=true; expected_usage=t ;;
    set) set_option=true; expected_set=t; switch_role=true; effective_role="$peer" ;;
    mixed) switch_role=true; effective_role=rr_cross_runtime_bridge ;;
    *) fail "unsupported cross-runtime membership mode" ;;
  esac
  if [ "$peer" = reviewrouter_api ]; then
    helper='public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)'
    webhook_probe=true
  elif [ "$peer" = reviewrouter_worker ]; then
    helper='public.rr_installation_inventory_advance(text,text,bigint)'
    webhook_probe=false
  else
    fail "unsupported cross-runtime peer"
  fi
  if [ "$membership" = mixed ]; then
    database -v peer="$peer" -v runtime_role="$runtime_role" > /dev/null <<'SQL'
CREATE ROLE rr_cross_runtime_bridge NOLOGIN;
GRANT :"peer" TO rr_cross_runtime_bridge WITH ADMIN FALSE, INHERIT TRUE, SET FALSE;
GRANT rr_cross_runtime_bridge TO :"runtime_role" WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;
SQL
  else
    database -v peer="$peer" -v runtime_role="$runtime_role" \
      -v inherit_option="$inherit_option" -v set_option="$set_option" > /dev/null <<'SQL'
GRANT :"peer" TO :"runtime_role" WITH ADMIN FALSE, INHERIT :inherit_option, SET :set_option;
SQL
  fi
  observed="$(database -U "$runtime_role" -v peer="$peer" -v helper="$helper" -qAt <<'SQL'
SELECT session_user, current_user,
  pg_catalog.pg_has_role(current_user, :'peer'::regrole, 'MEMBER'),
  pg_catalog.pg_has_role(current_user, :'peer'::regrole, 'USAGE'),
  pg_catalog.pg_has_role(current_user, :'peer'::regrole, 'SET'),
  pg_catalog.has_function_privilege(current_user, :'helper', 'EXECUTE');
SQL
)"
  [ "$observed" = "$runtime_role|$runtime_role|t|$expected_usage|$expected_set|$expected_usage" ] ||
    fail "$label did not establish the exact LOGIN membership precondition ($observed)"
  before="$(owner -qAt -c "SELECT name FROM public.\"RepositoryConnection\" WHERE id='repo-webhook-acl'")"
  observed="$(database -U "$runtime_role" -qAt -v runtime_role="$runtime_role" \
    -v effective_role="$effective_role" -v switch_role="$switch_role" \
    -v helper="$helper" -v webhook_probe="$webhook_probe" <<'SQL'
BEGIN;
SET LOCAL TIME ZONE 'UTC';
\if :switch_role
SET LOCAL ROLE :"effective_role";
\endif
SELECT session_user=:'runtime_role' AND current_user=:'effective_role'
  AND pg_catalog.has_function_privilege(current_user, :'helper', 'EXECUTE');
\if :webhook_probe
UPDATE public."GitHubWebhookFence" SET "effectTransactionId"=txid_current()
  WHERE "deliveryId"='repository-webhook-acl';
SELECT public.rr_repository_webhook_apply(
  'repository-webhook-acl',repeat('a',64),repeat('b',64),1,repeat('c',64),
  'repo-webhook-acl','workspace-1','installation-webhook',NULL,
  (SELECT "lastSyncedAt" AT TIME ZONE 'UTC' FROM public."RepositoryConnection" WHERE id='repo-webhook-acl'),
  (SELECT selected FROM public."RepositoryConnection" WHERE id='repo-webhook-acl'),
  (clock_timestamp() AT TIME ZONE 'UTC')::timestamp,
  '{"kind":"metadata","fields":{"name":"cross-runtime-probe"}}'::jsonb);
\else
UPDATE public."RepositoryConnection" SET name='cross-runtime-probe'
  WHERE id='repo-webhook-acl' RETURNING 1;
\endif
SELECT name='cross-runtime-probe' FROM public."RepositoryConnection" WHERE id='repo-webhook-acl';
ROLLBACK;
SQL
)"
  [ "$observed" = $'t\n1\nt' ] ||
    fail "$label did not exercise the peer authority through the actual LOGIN ($observed)"
  [ "$(owner -qAt -c "SELECT name FROM public.\"RepositoryConnection\" WHERE id='repo-webhook-acl'")" = "$before" ] ||
    fail "$label positive precondition did not roll back"
  if [ "$phase" = post_acl ]; then
    reintroduce_worker_write_drift
    if apply_grant; then fail "$label cross-runtime membership was accepted"; fi
    cp "$WORK/grant.log" "$WORK/$label.log"
  else
    if { echo 'BEGIN; SET LOCAL ROLE reviewrouter_release_schema_owner;'; cat "$RR_INSTALLATION_ACL_FRAGMENT_SQL"; echo 'COMMIT;'; } |
      database > "$WORK/$label.log" 2>&1; then
      fail "$label canonical ACL accepted cross-runtime membership"
    fi
  fi
  grep -Eq 'ERROR:[[:space:]]+P0001: installation runtime role boundary incompatible' "$WORK/$label.log" ||
    fail "$label failed without the cross-runtime boundary refusal"
  # Only the disposable fixture removes the injected edge; production refuses it.
  if [ "$membership" = mixed ]; then
    database -v runtime_role="$runtime_role" > /dev/null <<'SQL'
REVOKE rr_cross_runtime_bridge FROM :"runtime_role";
DROP ROLE rr_cross_runtime_bridge;
SQL
  else
    database -v peer="$peer" -v runtime_role="$runtime_role" > /dev/null <<'SQL'
REVOKE :"peer" FROM :"runtime_role";
SQL
  fi
  [ "$(database -U "$runtime_role" -qAt -c "SELECT pg_catalog.pg_has_role(current_user, '$peer', 'MEMBER')")" = f ] ||
    fail "$label membership survived fixture cleanup"
  if [ "$phase" = post_acl ]; then
    worker_write_absent "$label"
    apply_grant || fail "$label post-ACL recovery failed"
  else
    webhook_execute_narrow
    { echo 'BEGIN; SET LOCAL ROLE reviewrouter_release_schema_owner;'; cat "$RR_INSTALLATION_ACL_FRAGMENT_SQL"; echo 'COMMIT;'; } |
      database > "$WORK/$label-recovered.log" 2>&1 ||
      fail "$label canonical ACL recovery failed"
  fi
  webhook_execute_narrow
  [ "$(owner -qAt -c "SELECT
    has_function_privilege('reviewrouter_worker','public.rr_installation_inventory_advance(text,text,bigint)','EXECUTE'),
    has_function_privilege('reviewrouter_api','public.rr_installation_inventory_advance(text,text,bigint)','EXECUTE'),
    has_function_privilege('reviewrouter_api','public.rr_removed_installation_unselect_repositories(text)','EXECUTE'),
    has_function_privilege('reviewrouter_worker','public.rr_removed_installation_unselect_repositories(text)','EXECUTE')")" = 't|f|t|f' ] ||
    fail "$label did not restore the qualified helper role matrix"
  echo "ok - $label rejects cross-runtime role authority and recovers"
}
deny_cross_runtime_matrix() {
  local membership
  for membership in usage set; do
    deny_cross_runtime_authority "$1" reviewrouter_worker reviewrouter_api "$membership"
    deny_cross_runtime_authority "$1" reviewrouter_api reviewrouter_worker "$membership"
  done
}

test -r "$GRANT_SQL" || fail "grant SQL is not readable"

# No IF EXISTS, role reuse, or cleanup of someone else's database is allowed.
admin > "$WORK/bootstrap.log" 2>&1 <<'SQL'
BEGIN;
DO $$ BEGIN
  IF current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999
     OR EXISTS (SELECT 1 FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres')
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('reviewrouter','reviewrouter_worker')) THEN
    RAISE EXCEPTION 'fresh disposable PostgreSQL 17 server required';
  END IF;
END $$;
CREATE ROLE reviewrouter LOGIN;
CREATE ROLE reviewrouter_worker LOGIN;
CREATE ROLE reviewrouter_api LOGIN;
CREATE ROLE reviewrouter_web LOGIN;
CREATE ROLE reviewrouter_codex_effect_authority LOGIN;
CREATE ROLE reviewrouter_comment_token_custody LOGIN;
COMMIT;
CREATE DATABASE review_router_dimy OWNER reviewrouter;
SQL
owner > "$WORK/schema.log" 2>&1 <<'SQL'
CREATE TABLE public."ScmRepositoryIdentity" (
  "scmRepositoryIdentityId" text PRIMARY KEY,
  "currentRepositoryConnectionId" text,
  "currentWorkspaceId" text
);
-- Owner-provided installation fixture; worker has no SELECT grant here.
-- The insert trigger must read the parent under SECURITY DEFINER.
CREATE TABLE public."GitHubInstallation" (
  "id" text PRIMARY KEY, "workspaceId" text NOT NULL
);
INSERT INTO public."GitHubInstallation" VALUES
  ('installation-1','workspace-1'),
  ('installation-foreign','workspace-2');
CREATE TYPE public."RepositoryVisibility" AS ENUM ('public','private','internal');
CREATE TABLE public."RepositoryConnection" (
  "id" text PRIMARY KEY, "workspaceId" text NOT NULL,
  "provider" text, "sourceBaseUrl" text, "externalRepositoryId" text,
  "installationId" text, "githubRepositoryId" bigint, "gitlabInstallationId" text,
  "scmRepositoryIdentityId" text REFERENCES public."ScmRepositoryIdentity"("scmRepositoryIdentityId"),
  "owner" text, "name" text, "fullName" text, "defaultBranch" text, "visibility" public."RepositoryVisibility",
  "selected" boolean, "archived" boolean, "stargazersCount" int, "setupStatus" text,
  "inventoryGeneration" bigint, "lifecycleResolutionMode" text,
  "lifecycleResolutionActivationVersion" int, "lastSyncedAt" timestamptz,
  "createdAt" timestamptz, "updatedAt" timestamptz
);
CREATE TABLE public."GitHubWebhookDelivery" (
  "deliveryId" text PRIMARY KEY, "eventName" text NOT NULL, "action" text,
  "installationId" bigint, "payloadHash" text, "status" text NOT NULL,
  "normalizedEvent" jsonb
);
CREATE TABLE public."GitHubWebhookFence" (
  "deliveryId" text PRIMARY KEY, "ownerHash" text NOT NULL,
  "appIdentityHash" text NOT NULL, "generation" bigint NOT NULL,
  "leaseUntil" timestamptz NOT NULL, "effectTransactionId" bigint
);
CREATE SEQUENCE public."RepositoryInventoryGeneration";
INSERT INTO public."RepositoryConnection" ("id","workspaceId","installationId")
VALUES ('repo-bound','workspace-1','installation-1'), ('repo-unbound','workspace-1','installation-1');
INSERT INTO public."ScmRepositoryIdentity" VALUES
  ('identity-a',NULL,NULL),
  ('identity-b','another-repository','workspace-1'),
  ('identity-c','repo-unbound','another-workspace');
-- Canonical ACL initially gives broad worker DML on the installation anchor.
-- Explicit column grants must also be stripped, not just table privileges.
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE
  ON public."GitHubInstallation" TO reviewrouter_worker;
GRANT INSERT ("id","workspaceId"), UPDATE ("id","workspaceId")
  ON public."GitHubInstallation" TO reviewrouter_worker;
GRANT SELECT ON public."RepositoryConnection", public."ScmRepositoryIdentity" TO reviewrouter_worker;
GRANT UPDATE ("currentRepositoryConnectionId","currentWorkspaceId")
  ON public."ScmRepositoryIdentity" TO reviewrouter_worker;
SQL
owner < "$MIGRATIONS/000133_allow_first_time_scm_identity_bind/migration.sql" > "$WORK/function.log" 2>&1
awk '/^CREATE TRIGGER "RepositoryConnection_runtime_referential_action_guard"/ { capture=1 }
  capture { print }
  capture && /;[[:space:]]*$/ { exit }' \
  "$MIGRATIONS/000066_codex_oauth_rotating_cascade_authority/migration.sql" > "$WORK/trigger.sql"
test -s "$WORK/trigger.sql" || fail "migration trigger was not extracted"
owner < "$WORK/trigger.sql" > "$WORK/trigger.log" 2>&1
# Mirror production: reviewrouter owns the application tables/functions but
# does NOT own public and has no effective CREATE there. Database ownership via
# pg_database_owner would otherwise make a plain REVOKE vacuous on PG17.
database > "$WORK/schema-owner.log" 2>&1 <<'SQL'
ALTER SCHEMA public OWNER TO CURRENT_USER;
REVOKE CREATE ON SCHEMA public FROM PUBLIC, reviewrouter, reviewrouter_worker;
SQL
schema_acl="$(database -qAt -c "SELECT nspowner::text || '|' || COALESCE(nspacl::text,'') FROM pg_namespace WHERE nspname='public'")"
schema_unchanged() {
  local current_acl
  current_acl="$(database -qAt -c "SELECT nspowner::text || '|' || COALESCE(nspacl::text,'') FROM pg_namespace WHERE nspname='public'")"
  [ "$current_acl" = "$schema_acl" ] || fail "guard installation changed public schema owner/ACL"
  [ "$(database -qAt -c "SELECT
    has_schema_privilege('reviewrouter','public','CREATE'),
    has_schema_privilege('reviewrouter_worker','public','CREATE'),
    EXISTS (SELECT 1 FROM pg_namespace n CROSS JOIN LATERAL
      aclexplode(COALESCE(n.nspacl,acldefault('n',n.nspowner))) a
      WHERE n.nspname='public' AND a.grantee=0 AND a.privilege_type='CREATE')")" = 'f|f|f' ] || fail "fixture lost schema CREATE denial"
}
schema_unchanged
# A confined object-owner LOGIN cannot initialize the absent routine. It must
# still durably revoke stale worker writes, without creating or repairing DDL.
reintroduce_worker_write_drift
if owner < "$GRANT_SQL" > "$WORK/confined-owner-initialize.log" 2>&1; then
  fail "confined owner initialized guard without authorized installation session"
fi
grep -Fq 'authorized superuser session required to initialize worker insert guard' "$WORK/confined-owner-initialize.log" || fail "confined owner did not reach the intended owner-capability refusal"
worker_write_absent confined-owner
[ "$(database -qAt -c "SELECT to_regprocedure('public.reviewrouter_worker_repository_insert_guard()') IS NULL")" = t ] || fail "refused initial installation left a function"
schema_unchanged
apply_grant || { cat "$WORK/grant.log" >&2; fail "first grant application failed"; }
apply_grant || fail "idempotent grant application failed"
schema_unchanged
[ "$(database -qAt -c "SELECT p.proowner='reviewrouter'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, public'] AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='2106daba0e9be131214e76b77f6d93771b76b904b1732f1910a6a6b25223ca63' FROM pg_proc p WHERE p.oid='public.reviewrouter_worker_repository_insert_guard()'::regprocedure")" = t ] || fail "installed guard final owner/body/search path changed"
echo "ok - approved session installs exact owned guard without application schema CREATE or ACL change"

# Existing objects are verification-only: owner drift must not be auto-repaired.
database -c 'ALTER FUNCTION public.reviewrouter_worker_repository_insert_guard() OWNER TO CURRENT_USER' > /dev/null
reintroduce_worker_write_drift
if apply_grant; then fail "existing foreign-owned guard unexpectedly accepted"; fi
worker_write_absent foreign-owner
[ "$(database -qAt -c "SELECT proowner=session_user::regrole FROM pg_proc WHERE oid='public.reviewrouter_worker_repository_insert_guard()'::regprocedure")" = t ] || fail "foreign function owner was repaired instead of refused"
schema_unchanged
# Explicit fixture-owner repair, never performed by the grant under test.
database -c 'ALTER FUNCTION public.reviewrouter_worker_repository_insert_guard() OWNER TO reviewrouter' > /dev/null
apply_grant || fail "guard did not recover after explicit fixture owner repair"

# Exercise the actual LOGIN-backed worker; SET ROLE from an owner would bypass
# session_user and therefore would not prove the tenant boundary.
worker -c "$(insert_repo_sql 'repo-created' 'workspace-1' 'installation-1' '1001' 1001)" \
  > "$WORK/worker-insert-success.log" 2>&1 || fail "legitimate worker INSERT failed"
[ "$(owner -qAt -c "SELECT count(*) FROM public.\"RepositoryConnection\" WHERE \"id\"='repo-created'")" = 1 ] \
  || fail "legitimate worker INSERT not committed"
deny_worker foreign_tenant_insert "$(insert_repo_sql 'forbidden-ws' 'workspace-2' 'installation-1' '1002' 1002)"
deny_worker foreign_installation_insert "$(insert_repo_sql 'forbidden-install' 'workspace-1' 'installation-foreign' '1003' 1003)"
deny_worker missing_installation_insert "$(insert_repo_sql 'forbidden-missing' 'workspace-1' 'missing-installation' '1004' 1004)"
deny_worker mismatched_repository_id "$(insert_repo_sql 'forbidden-id' 'workspace-1' 'installation-1' 'different-id' 1005)"
deny_worker invalid_provider_insert "$(insert_repo_sql 'forbidden-provider' 'workspace-1' 'installation-1' '1006' 1006 gitlab)"
deny_worker invalid_source_insert "$(insert_repo_sql 'forbidden-source' 'workspace-1' 'installation-1' '1007' 1007 github 'https://attacker.invalid')"
deny_worker zero_repository_id "$(insert_repo_sql 'forbidden-zero' 'workspace-1' 'installation-1' '0' 0)"
deny_worker null_installation_insert 'INSERT INTO public."RepositoryConnection" ("id","workspaceId","provider","sourceBaseUrl","externalRepositoryId","githubRepositoryId") VALUES ('"'"'forbidden-null'"'"','"'"'workspace-1'"'"','"'"'github'"'"','"'"'https://github.com'"'"','"'"'1008'"'"',1008)'
# The ordinary grant omits this column, so merely asserting SQLSTATE 42501
# would only test the ACL. Temporarily grant it in the disposable PG17 fixture
# and prove the actual guard message rejects an otherwise valid GitHub row.
owner -c 'GRANT INSERT ("scmRepositoryIdentityId") ON public."RepositoryConnection" TO reviewrouter_worker' > /dev/null
if worker -c 'INSERT INTO public."RepositoryConnection" ("id","workspaceId","installationId","provider","sourceBaseUrl","externalRepositoryId","githubRepositoryId","scmRepositoryIdentityId") VALUES ('"'"'forbidden-identity'"'"','"'"'workspace-1'"'"','"'"'installation-1'"'"','"'"'github'"'"','"'"'https://github.com'"'"','"'"'1011'"'"',1011,'"'"'identity-a'"'"')' > "$WORK/insert_scm_identity.log" 2>&1; then
  fail "pre-bound SCM identity unexpectedly inserted"
fi
grep -Eq 'ERROR:[[:space:]]+42501: worker_repository_insert_identity_forbidden' "$WORK/insert_scm_identity.log" ||
  fail "SCM identity was not rejected by the BEFORE INSERT guard: $(cat "$WORK/insert_scm_identity.log")"
owner -c 'REVOKE INSERT ("scmRepositoryIdentityId") ON public."RepositoryConnection" FROM reviewrouter_worker' > /dev/null
[ "$(owner -qAt -c "SELECT has_column_privilege('reviewrouter_worker','public.\"RepositoryConnection\"','scmRepositoryIdentityId','INSERT')")" = f ] ||
  fail "temporary SCM INSERT privilege survived the guard assertion"
echo "ok - insert_scm_identity rejected by the actual BEFORE INSERT guard"
# The guarded LOGIN cannot move or forge the installation tenant anchor.
deny_worker forged_installation 'INSERT INTO public."GitHubInstallation" ("id","workspaceId") VALUES ('"'"'forged-anchor'"'"','"'"'workspace-2'"'"')'
deny_worker moved_installation 'UPDATE public."GitHubInstallation" SET "workspaceId"='"'"'workspace-2'"'"' WHERE "id"='"'"'installation-1'"'"''
deny_worker deleted_installation 'DELETE FROM public."GitHubInstallation" WHERE "id"='"'"'installation-1'"'"''
[ "$(owner -qAt -c "SELECT has_table_privilege('reviewrouter_worker','public.\"GitHubInstallation\"','SELECT')")" = t ] ||
  fail "worker lost sanctioned read access to GitHubInstallation"
echo "ok - valid LOGIN insert and cross-tenant/identity/provider INSERT denials; immutable tenant anchor"

# Independent column-grant drift on the parent must also be stripped by the
# post-ACL owner grant, while API-owned installation writers stay untouched.
owner -c 'GRANT INSERT ("id"), UPDATE ("workspaceId") ON public."GitHubInstallation" TO reviewrouter_worker' > /dev/null
apply_grant || fail "reapplication did not revoke parent column-grant drift"
deny_worker anchor_drift_forgery 'INSERT INTO public."GitHubInstallation" ("id","workspaceId") VALUES ('"'"'anchor-after-drift'"'"','"'"'workspace-2'"'"')'
deny_worker anchor_drift_move 'UPDATE public."GitHubInstallation" SET "workspaceId"='"'"'workspace-2'"'"' WHERE "id"='"'"'installation-1'"'"''

# Re-apply after a previously successful worker grant without pre-revoking
# even one column. A refused re-verification MUST commit denial before return.
# Real LOGIN INSERT must fail 42501 while any guard is absent or corrupted.
owner -c 'ALTER TABLE public."RepositoryConnection" DISABLE TRIGGER "RepositoryConnection_worker_insert_scope_guard"' > /dev/null
reintroduce_worker_write_drift
if apply_grant; then fail "disabled INSERT trigger unexpectedly accepted"; fi
worker_write_absent disabled-guard
owner -c 'ALTER TABLE public."RepositoryConnection" ENABLE TRIGGER "RepositoryConnection_worker_insert_scope_guard"' > /dev/null
apply_grant || fail "guard did not recover after explicit reenable"
worker -c "$(insert_repo_sql 'repo-after-reenable' 'workspace-1' 'installation-1' '1009' 1009)" > /dev/null ||
  fail "legitimate worker INSERT not restored after explicit reenable"
owner -c 'DROP TRIGGER "RepositoryConnection_worker_insert_scope_guard" ON public."RepositoryConnection"' > /dev/null
reintroduce_worker_write_drift
if apply_grant; then fail "missing INSERT trigger unexpectedly accepted"; fi
worker_write_absent missing-guard
owner -c 'DROP FUNCTION public.reviewrouter_worker_repository_insert_guard()' > /dev/null
apply_grant || fail "owner failed to reinitialize fully removed guard"
database > "$WORK/insert-guard-tamper.log" 2>&1 <<'SQL'
CREATE OR REPLACE FUNCTION public.reviewrouter_worker_repository_insert_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $tampered$ BEGIN RETURN NEW; END $tampered$;
SQL
reintroduce_worker_write_drift
if apply_grant; then fail "tampered INSERT function unexpectedly accepted"; fi
worker_write_absent tampered-guard
owner -c 'DROP TRIGGER "RepositoryConnection_worker_insert_scope_guard" ON public."RepositoryConnection"' > /dev/null
owner -c 'DROP FUNCTION public.reviewrouter_worker_repository_insert_guard()' > /dev/null
apply_grant || fail "owner failed to recover from tampered function after explicit reset"
worker -c "$(insert_repo_sql 'repo-after-tamper-repair' 'workspace-1' 'installation-1' '1010' 1010)" > /dev/null ||
  fail "legitimate worker INSERT not restored after explicit tamper repair"
[ "$(owner -qAt -c "SELECT count(*) FROM public.\"RepositoryConnection\" WHERE \"id\" LIKE 'forbidden-%'")" = 0 ] \
  || fail "a denied cross-tenant INSERT persisted"
echo "ok - disabled/missing/tampered INSERT guard blocks privilege reissue"

# session_user must be the real LOGIN worker, never a privileged SET ROLE.
if ! worker > "$WORK/first-bind.log" 2>&1 <<'SQL'
BEGIN;
DO $$ BEGIN
  IF session_user <> 'reviewrouter_worker' THEN RAISE EXCEPTION 'real worker LOGIN required'; END IF;
END $$;
UPDATE public."ScmRepositoryIdentity"
SET "currentRepositoryConnectionId"='repo-bound', "currentWorkspaceId"='workspace-1'
WHERE "scmRepositoryIdentityId"='identity-a';
UPDATE public."RepositoryConnection" SET "scmRepositoryIdentityId"='identity-a' WHERE "id"='repo-bound';
COMMIT;
SQL
then cat "$WORK/first-bind.log" >&2; fail "first bind transaction failed"; fi
owner > "$WORK/committed.log" 2>&1 <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public."RepositoryConnection" r JOIN public."ScmRepositoryIdentity" i
      ON i."scmRepositoryIdentityId"=r."scmRepositoryIdentityId"
    WHERE r."id"='repo-bound' AND i."currentRepositoryConnectionId"=r."id"
      AND i."currentWorkspaceId"=r."workspaceId"
  ) THEN RAISE EXCEPTION 'first binding was not committed'; END IF;
  IF has_table_privilege('reviewrouter_worker','public."RepositoryConnection"','INSERT')
     OR has_table_privilege('reviewrouter_worker','public."RepositoryConnection"','UPDATE')
     OR has_table_privilege('reviewrouter_worker','public."RepositoryConnection"','DELETE')
     OR has_column_privilege('reviewrouter_worker','public."RepositoryConnection"','scmRepositoryIdentityId','INSERT')
     OR has_column_privilege('reviewrouter_worker','public."RepositoryConnection"','id','UPDATE')
     OR has_column_privilege('reviewrouter_worker','public."RepositoryConnection"','gitlabInstallationId','UPDATE') THEN
    RAISE EXCEPTION 'worker gained a forbidden write privilege';
  END IF;
END $$;
SQL
echo "ok - real LOGIN first bind commits; repeated grant is idempotent; broad writes absent"
deny_worker clear "UPDATE public.\"RepositoryConnection\" SET \"scmRepositoryIdentityId\"=NULL WHERE \"id\"='repo-bound'"
deny_worker retarget "UPDATE public.\"RepositoryConnection\" SET \"scmRepositoryIdentityId\"='identity-b' WHERE \"id\"='repo-bound'"
deny_worker workspace_move "UPDATE public.\"RepositoryConnection\" SET \"workspaceId\"='workspace-2' WHERE \"id\"='repo-bound'"
deny_worker installation_move "UPDATE public.\"RepositoryConnection\" SET \"installationId\"='installation-2' WHERE \"id\"='repo-bound'"
deny_worker mismatched_repository "UPDATE public.\"RepositoryConnection\" SET \"scmRepositoryIdentityId\"='identity-b' WHERE \"id\"='repo-unbound'"
deny_worker mismatched_workspace "UPDATE public.\"RepositoryConnection\" SET \"scmRepositoryIdentityId\"='identity-c' WHERE \"id\"='repo-unbound'"
deny_worker insert_scm "INSERT INTO public.\"RepositoryConnection\" (\"id\",\"workspaceId\",\"scmRepositoryIdentityId\") VALUES ('forbidden','workspace-1','identity-a')"
deny_worker delete_repository "DELETE FROM public.\"RepositoryConnection\" WHERE \"id\"='repo-bound'"

# Every damaged fixture must refuse BEFORE the sensitive column can be granted.
for drift in disabled tampered_body missing_column missing_delete after_row statement_row when_clause; do
  owner -c 'REVOKE UPDATE ("scmRepositoryIdentityId") ON public."RepositoryConnection" FROM reviewrouter_worker' > /dev/null
  column_absent
  case "$drift" in
    disabled)
      owner -c 'ALTER TABLE public."RepositoryConnection" DISABLE TRIGGER "RepositoryConnection_runtime_referential_action_guard"' > /dev/null ;;
    tampered_body)
      database > /dev/null <<'SQL'
CREATE OR REPLACE FUNCTION public.codex_oauth_runtime_referential_action_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public
AS $$ BEGIN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END $$;
SQL
      ;;
    *)
      owner -c 'DROP TRIGGER "RepositoryConnection_runtime_referential_action_guard" ON public."RepositoryConnection"' > /dev/null
      timing=BEFORE; level=ROW; extra=""; delete_event=' OR DELETE'
      columns='"id","workspaceId","installationId","gitlabInstallationId","scmRepositoryIdentityId"'
      case "$drift" in
        missing_column) columns='"id","workspaceId","installationId","gitlabInstallationId"' ;;
        missing_delete) delete_event="" ;;
        after_row) timing=AFTER ;;
        statement_row) level=STATEMENT ;;
        when_clause) extra='WHEN (false)' ;;
      esac
      owner -c "CREATE TRIGGER \"RepositoryConnection_runtime_referential_action_guard\" $timing UPDATE OF $columns$delete_event ON public.\"RepositoryConnection\" FOR EACH $level $extra EXECUTE FUNCTION public.codex_oauth_runtime_referential_action_guard()" > /dev/null ;;
  esac
  if apply_grant; then fail "$drift guard unexpectedly accepted"; fi
  column_absent
  database < "$MIGRATIONS/000133_allow_first_time_scm_identity_bind/migration.sql" > /dev/null
  owner -c 'DROP TRIGGER "RepositoryConnection_runtime_referential_action_guard" ON public."RepositoryConnection"' > /dev/null
  owner < "$WORK/trigger.sql" > /dev/null
  apply_grant || fail "$drift fixture did not recover after restoration"
  echo "ok - $drift guard fails closed before SCM UPDATE grant"
done

owner -c 'REVOKE UPDATE ("scmRepositoryIdentityId") ON public."RepositoryConnection" FROM reviewrouter_worker' > /dev/null
lock_application="rr_worker_sync_contract_$$"
database -c "SET application_name='$lock_application'; BEGIN; SELECT pg_advisory_xact_lock(1381126735,1129271120); SELECT pg_sleep(8); COMMIT" > "$WORK/lock-owner.log" 2>&1 &
holder_pid=$!
locked=false
for ((attempt=0; attempt<50; attempt++)); do
  if [ "$(database -qAt -c "SELECT EXISTS (SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE a.application_name='$lock_application' AND l.locktype='advisory' AND l.classid=1381126735 AND l.objid=1129271120 AND l.objsubid=2 AND l.granted)")" = t ]; then locked=true; break; fi
  sleep 0.1
done
[ "$locked" = true ] || fail "owned advisory lock was not observed"
if apply_grant; then fail "contended grant unexpectedly succeeded"; fi
grep -Eq 'ERROR:[[:space:]]+55P03:' "$WORK/grant.log" || fail "contended grant did not hit lock timeout"
column_absent
wait "$holder_pid"
holder_pid=""
apply_grant || fail "grant did not recover after the owned lock released"
echo "ok - canonical activation fence contention times out before grant and recovers"
schema_unchanged
admin > /dev/null <<'SQL'
CREATE ROLE reviewrouter_release_schema_owner NOLOGIN;
SQL
owner > /dev/null <<'SQL'
ALTER TABLE public."GitHubInstallation" ADD COLUMN "inventoryGeneration" bigint NOT NULL DEFAULT 0,
  ADD COLUMN "status" text NOT NULL DEFAULT 'active', ADD COLUMN "updatedAt" timestamp(3) NOT NULL DEFAULT now(),
  ADD COLUMN "githubInstallationId" bigint;
INSERT INTO public."GitHubInstallation" ("id","workspaceId","githubInstallationId")
  VALUES ('installation-webhook','workspace-1',101);
GRANT SELECT ON public."GitHubInstallation", public."RepositoryConnection" TO reviewrouter_api;
GRANT UPDATE ("status", "updatedAt") ON public."GitHubInstallation" TO reviewrouter_api;
GRANT SELECT ON public."GitHubInstallation", public."RepositoryConnection",
  public."GitHubWebhookDelivery", public."GitHubWebhookFence" TO reviewrouter_release_schema_owner;
GRANT UPDATE ("owner","name","fullName","defaultBranch","visibility","archived","stargazersCount","selected","lastSyncedAt","updatedAt")
  ON public."RepositoryConnection" TO reviewrouter_release_schema_owner;
GRANT SELECT, UPDATE ("effectTransactionId") ON public."GitHubWebhookFence" TO reviewrouter_api;
INSERT INTO public."GitHubWebhookDelivery"
  VALUES ('repository-webhook-acl','repository','edited',101,repeat('c',64),'processing','{"repositoryId":"1701"}');
INSERT INTO public."GitHubWebhookFence"
  VALUES ('repository-webhook-acl',repeat('a',64),repeat('b',64),1,clock_timestamp()+interval '1 hour',NULL);
SQL
database < "$MIGRATIONS/000170_installation_runtime_authority/migration.sql" > "$WORK/installation-migration.log" 2>&1 || fail "installation migration failed"
database < "$MIGRATIONS/000171_repository_webhook_mutation_authority/migration.sql" > "$WORK/webhook-migration.log" 2>&1 || { cat "$WORK/webhook-migration.log" >&2; fail "repository webhook migration failed"; }
owner -c "$(insert_repo_sql 'repo-webhook-acl' 'workspace-1' 'installation-webhook' '1701' 1701)" > /dev/null
owner -c "UPDATE public.\"RepositoryConnection\" SET selected=true WHERE id='repo-webhook-acl'" > /dev/null
if [ -n "${RR_INSTALLATION_ACL_FRAGMENT_SQL:-}" ]; then
  { echo 'SET ROLE reviewrouter_release_schema_owner;'; cat "$RR_INSTALLATION_ACL_FRAGMENT_SQL"; echo 'RESET ROLE;'; } | database > "$WORK/installation-acl.log" 2>&1 || { cat "$WORK/installation-acl.log" >&2; fail "canonical installation ACL failed before handoff"; }
else
database > /dev/null <<'SQL'
GRANT EXECUTE ON FUNCTION public.rr_installation_inventory_advance(text,text,bigint) TO reviewrouter_worker;
GRANT EXECUTE ON FUNCTION public.rr_removed_installation_unselect_repositories(text) TO reviewrouter_api;
GRANT EXECUTE ON FUNCTION public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb) TO reviewrouter_api;
SQL
fi
[ "$(database -qAt -c "SELECT routine.proowner='reviewrouter_release_schema_owner'::regrole AND NOT owner.rolcanlogin FROM pg_proc routine JOIN pg_roles owner ON owner.oid=routine.proowner WHERE routine.oid='public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)'::regprocedure")" = t ] ||
  fail "webhook helper did not start with the canonical NOLOGIN owner"
webhook_metadata_applies modern
if [ -n "${RR_INSTALLATION_ACL_FRAGMENT_SQL:-}" ]; then
  { echo 'SET ROLE reviewrouter_release_schema_owner;'; cat "$RR_INSTALLATION_ACL_FRAGMENT_SQL"; echo 'RESET ROLE;'; } | database > "$WORK/webhook-modern-repeat-acl.log" 2>&1 || fail "canonical webhook ACL repeat failed"
  webhook_metadata_applies modern-repeat
  database -c 'ALTER FUNCTION public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb) SECURITY INVOKER' > /dev/null
  if { echo 'SET ROLE reviewrouter_release_schema_owner;'; cat "$RR_INSTALLATION_ACL_FRAGMENT_SQL"; echo 'RESET ROLE;'; } | database > "$WORK/webhook-modern-drift.log" 2>&1; then fail "canonical webhook ACL accepted security drift"; fi
  grep -q 'repository webhook runtime authority incompatible' "$WORK/webhook-modern-drift.log" || fail "canonical webhook drift refusal reason changed"
  database -c 'ALTER FUNCTION public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb) SECURITY DEFINER' > /dev/null
  { echo 'SET ROLE reviewrouter_release_schema_owner;'; cat "$RR_INSTALLATION_ACL_FRAGMENT_SQL"; echo 'RESET ROLE;'; } | database > "$WORK/webhook-modern-restored-acl.log" 2>&1 || fail "canonical webhook ACL restore failed"
  webhook_metadata_applies modern-restored
  for runtime_role in reviewrouter_api reviewrouter_worker; do
    deny_inherited_owner_authority canonical_modern reviewrouter_release_schema_owner "$runtime_role"
  done
  deny_cross_runtime_matrix canonical_modern
  deny_inherited_owner_authority canonical_modern reviewrouter_release_schema_owner reviewrouter_api mixed
fi
echo "ok - canonical webhook owner repeats API-only ACL and refuses security drift"
# Compare every grant tuple independently of PostgreSQL ACL array ordering.
# Revoking/re-granting the worker can reorder entries beside the fixture owner.
database -qAt -c "SELECT coalesce(string_agg(coalesce(a.attacl::text,''),',' ORDER BY a.attrelid,a.attnum),'') FROM pg_attribute a WHERE a.attrelid IN ('public.\"GitHubInstallation\"'::regclass,'public.\"RepositoryConnection\"'::regclass) AND a.attnum>0 AND NOT a.attisdropped" > "$WORK/column-acl-before.txt"
acl_before="$(database -qAt -c "SELECT coalesce(string_agg(format('%s:%s:%s:%s:%s:%s',a.attrelid,a.attnum,acl.grantor,acl.grantee,acl.privilege_type,acl.is_grantable),',' ORDER BY a.attrelid,a.attnum,acl.grantor,acl.grantee,acl.privilege_type,acl.is_grantable),'') FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) acl WHERE a.attrelid IN ('public.\"GitHubInstallation\"'::regclass,'public.\"RepositoryConnection\"'::regclass) AND a.attnum>0 AND NOT a.attisdropped")"
apply_grant || { cat "$WORK/grant.log" >&2; fail "installation owner handoff failed"; }
acl_after="$(database -qAt -c "SELECT coalesce(string_agg(format('%s:%s:%s:%s:%s:%s',a.attrelid,a.attnum,acl.grantor,acl.grantee,acl.privilege_type,acl.is_grantable),',' ORDER BY a.attrelid,a.attnum,acl.grantor,acl.grantee,acl.privilege_type,acl.is_grantable),'') FROM pg_attribute a CROSS JOIN LATERAL aclexplode(a.attacl) acl WHERE a.attrelid IN ('public.\"GitHubInstallation\"'::regclass,'public.\"RepositoryConnection\"'::regclass) AND a.attnum>0 AND NOT a.attisdropped")"
database -qAt -c "SELECT coalesce(string_agg(coalesce(a.attacl::text,''),',' ORDER BY a.attrelid,a.attnum),'') FROM pg_attribute a WHERE a.attrelid IN ('public.\"GitHubInstallation\"'::regclass,'public.\"RepositoryConnection\"'::regclass) AND a.attnum>0 AND NOT a.attisdropped" > "$WORK/column-acl-after.txt"
[ "$acl_before" = "$acl_after" ] || fail "handoff altered table column ACLs"
[ "$(database -qAt -c "SELECT count(*) FROM pg_proc WHERE oid IN ('public.rr_installation_inventory_advance(text,text,bigint)'::regprocedure,'public.rr_removed_installation_unselect_repositories(text)'::regprocedure) AND proowner='reviewrouter'::regrole")" = 2 ] || fail "functions not transferred to actual table owner"
apply_grant || fail "installation owner handoff was not idempotent"
[ "$(database -qAt -c "SELECT proowner='reviewrouter'::regrole FROM pg_proc WHERE oid='public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)'::regprocedure")" = t ] ||
  fail "webhook helper was not transferred to the qualified table owner"
webhook_metadata_applies legacy
deny_worker repository-webhook-api-only "SELECT public.rr_repository_webhook_apply('repository-webhook-acl',repeat('a',64),repeat('b',64),1,repeat('c',64),'repo-webhook-acl','workspace-1','installation-webhook',NULL,NULL,true,now()::timestamp,'{\"kind\":\"unselect\"}'::jsonb)"
if database -U reviewrouter_api -c "UPDATE public.\"RepositoryConnection\" SET name='forbidden-direct-api' WHERE id='repo-webhook-acl'" > "$WORK/webhook-direct-api.log" 2>&1; then fail "API could directly mutate repository metadata"; fi
grep -Eq 'ERROR:[[:space:]]+42501:' "$WORK/webhook-direct-api.log" || fail "direct API repository UPDATE did not fail with 42501"
if [ -n "${RR_INSTALLATION_ACL_FRAGMENT_SQL:-}" ]; then
  owner > /dev/null <<'SQL'
GRANT EXECUTE ON FUNCTION public.rr_installation_inventory_advance(text,text,bigint)
 TO PUBLIC, reviewrouter_api, reviewrouter_web, reviewrouter_codex_effect_authority, reviewrouter_comment_token_custody;
GRANT EXECUTE ON FUNCTION public.rr_removed_installation_unselect_repositories(text)
 TO PUBLIC, reviewrouter_worker, reviewrouter_web, reviewrouter_codex_effect_authority, reviewrouter_comment_token_custody;
GRANT EXECUTE ON FUNCTION public.reviewrouter_worker_repository_insert_guard()
 TO PUBLIC, reviewrouter_api, reviewrouter_web, reviewrouter_codex_effect_authority, reviewrouter_comment_token_custody;
GRANT EXECUTE ON FUNCTION public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)
 TO PUBLIC, reviewrouter_web, reviewrouter_worker, reviewrouter_codex_effect_authority, reviewrouter_comment_token_custody;
SQL
  { echo 'SET ROLE reviewrouter_release_schema_owner;'; cat "$RR_INSTALLATION_ACL_FRAGMENT_SQL"; echo 'RESET ROLE;'; } | database > "$WORK/installation-acl.log" 2>&1 || { cat "$WORK/installation-acl.log" >&2; fail "canonical installation ACL failed after handoff"; }
  apply_grant || fail "post-ACL helper reconciliation failed on repeated release"
  [ "$(database -qAt -c "SELECT has_function_privilege('public','public.rr_installation_inventory_advance(text,text,bigint)','EXECUTE') OR has_function_privilege('reviewrouter_api','public.rr_installation_inventory_advance(text,text,bigint)','EXECUTE') OR has_function_privilege('reviewrouter_codex_effect_authority','public.rr_installation_inventory_advance(text,text,bigint)','EXECUTE') OR has_function_privilege('reviewrouter_worker','public.rr_removed_installation_unselect_repositories(text)','EXECUTE') OR has_function_privilege('reviewrouter_comment_token_custody','public.rr_removed_installation_unselect_repositories(text)','EXECUTE')")" = f ] || fail "unexpected runtime execute retained"
  [ "$(database -qAt -c "SELECT has_function_privilege('public','public.reviewrouter_worker_repository_insert_guard()','EXECUTE') OR has_function_privilege('reviewrouter_api','public.reviewrouter_worker_repository_insert_guard()','EXECUTE') OR has_function_privilege('reviewrouter_codex_effect_authority','public.reviewrouter_worker_repository_insert_guard()','EXECUTE')")" = f ] || fail "unexpected insert guard execute retained"
fi
if [ -n "${RR_INSTALLATION_ACL_FRAGMENT_SQL:-}" ]; then
  for runtime_role in reviewrouter_api reviewrouter_worker; do
    deny_inherited_owner_authority canonical_legacy reviewrouter "$runtime_role"
  done
  deny_cross_runtime_matrix canonical_legacy
  deny_inherited_owner_authority canonical_legacy reviewrouter reviewrouter_api mixed
fi
for protected_owner in reviewrouter_release_schema_owner reviewrouter; do
  for runtime_role in reviewrouter_api reviewrouter_web reviewrouter_worker reviewrouter_codex_effect_authority reviewrouter_comment_token_custody; do
    deny_inherited_owner_authority post_acl "$protected_owner" "$runtime_role"
  done
  deny_inherited_owner_authority post_acl "$protected_owner" reviewrouter_api mixed
done
# Effective role reachability also covers an indirect inheritance chain.
database > /dev/null <<'SQL'
CREATE ROLE rr_inherited_owner_bridge NOLOGIN;
GRANT reviewrouter TO rr_inherited_owner_bridge WITH ADMIN FALSE, INHERIT TRUE, SET FALSE;
SQL
deny_inherited_owner_authority post_acl rr_inherited_owner_bridge reviewrouter_api
database -c 'DROP ROLE rr_inherited_owner_bridge' > /dev/null
deny_cross_runtime_matrix post_acl
deny_cross_runtime_authority post_acl reviewrouter_worker reviewrouter_api mixed
# A dormant legacy-owner edge conveys no effective authority and remains valid.
database > /dev/null <<'SQL'
GRANT reviewrouter TO reviewrouter_api WITH ADMIN FALSE, INHERIT FALSE, SET FALSE;
SQL
[ "$(database -U reviewrouter_api -qAt -c "SELECT session_user, current_user,
  pg_has_role(current_user,'reviewrouter','MEMBER'),
  pg_has_role(current_user,'reviewrouter','USAGE'),
  pg_has_role(current_user,'reviewrouter','SET'),
  has_column_privilege(current_user,'public.\"RepositoryConnection\"','name','UPDATE')")" = 'reviewrouter_api|reviewrouter_api|t|f|f|f' ] ||
  fail "dormant legacy-owner edge unexpectedly conveys authority"
if [ -n "${RR_INSTALLATION_ACL_FRAGMENT_SQL:-}" ]; then
  { echo 'BEGIN; SET LOCAL ROLE reviewrouter_release_schema_owner;'; cat "$RR_INSTALLATION_ACL_FRAGMENT_SQL"; echo 'COMMIT;'; } |
    database > "$WORK/dormant-owner-canonical.log" 2>&1 || fail "canonical ACL rejected dormant legacy-owner membership"
fi
apply_grant || fail "post-ACL rejected dormant legacy-owner membership"
webhook_execute_narrow
database -c "REVOKE reviewrouter FROM reviewrouter_api" > /dev/null
webhook_execute_narrow
echo "ok - dormant legacy-owner membership remains qualified without effective writes"
webhook_metadata_applies legacy-repeat
echo "ok - legacy webhook owner repeats API-only ACL without direct repository UPDATE"
worker > /dev/null <<'SQL'
SELECT nextval('public."RepositoryInventoryGeneration"');
DO $$ BEGIN
 IF NOT public.rr_installation_inventory_advance('installation-1','workspace-1',1) THEN RAISE EXCEPTION 'watermark rejected'; END IF;
END $$;
SQL
owner -c "UPDATE public.\"RepositoryConnection\" SET selected=true WHERE id='repo-bound'" > /dev/null
[ "$(owner -qAt -c "SELECT selected FROM public.\"RepositoryConnection\" WHERE id='repo-bound'")" = t ] ||
  fail "standalone removal helper fixture did not seed a selected repository"
database -U reviewrouter_api > /dev/null <<'SQL'
BEGIN;
UPDATE public."GitHubInstallation" SET status='removed' WHERE id='installation-1';
DO $standalone_removal$
BEGIN
  IF public.rr_removed_installation_unselect_repositories('installation-1') < 1 THEN
    RAISE EXCEPTION 'standalone removal helper did not unselect a selected repository';
  END IF;
  IF (SELECT selected FROM public."RepositoryConnection" WHERE id='repo-bound') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'standalone removal helper left the selected repository selected';
  END IF;
END
$standalone_removal$;
ROLLBACK;
SQL
[ "$(owner -qAt -c "SELECT selected FROM public.\"RepositoryConnection\" WHERE id='repo-bound'")" = t ] ||
  fail "standalone removal helper fixture did not roll back selected state"

if [ -n "$INSTALLATION_GATE_SQL" ]; then
  test -r "$INSTALLATION_GATE_SQL" || fail "installation gate SQL is not readable"
  awk '/^DO \$installation_runtime_gate_acl\$$/ { capture=1 }
    capture { print }
    capture && /^\$installation_runtime_gate_acl\$;$/ { capture=0 }' \
    "$INSTALLATION_GATE_SQL" > "$WORK/installation-helper-gate.sql"
  [ "$(grep -Fxc 'DO $installation_runtime_gate_acl$' "$WORK/installation-helper-gate.sql")" = 1 ] ||
    fail "exact generated installation gate block is missing or duplicated"
  if { echo 'BEGIN; SET LOCAL ROLE reviewrouter_release_schema_owner;'; cat "$WORK/installation-helper-gate.sql"; echo 'COMMIT;'; } |
    database > "$WORK/restricted-open-gate.log" 2>&1; then
    fail "restricted schema owner accepted surviving helper EXECUTE"
  fi
  grep -Fq 'installation runtime ACL gate requires owner-controlled EXECUTE revocation' "$WORK/restricted-open-gate.log" ||
    fail "restricted gate did not report the required owner-controlled revoke"

  owner > /dev/null <<'SQL'
REVOKE CONNECT ON DATABASE review_router_dimy FROM PUBLIC;
GRANT CONNECT ON DATABASE review_router_dimy TO reviewrouter_api, reviewrouter_web, reviewrouter_worker;
SELECT nextval('public."RepositoryInventoryGeneration"');
UPDATE public."GitHubInstallation" SET status='removed' WHERE id='installation-1';
UPDATE public."RepositoryConnection" SET selected=true WHERE "installationId"='installation-1';
SQL
  mkfifo "$WORK/gate-api-input" "$WORK/gate-worker-input"
  exec 8<> "$WORK/gate-api-input"
  exec 9<> "$WORK/gate-worker-input"
  database -U reviewrouter_api < "$WORK/gate-api-input" > "$WORK/gate-api.log" 2>&1 &
  gate_api_pid=$!
  worker < "$WORK/gate-worker-input" > "$WORK/gate-worker.log" 2>&1 &
  gate_worker_pid=$!
  printf '%s\n' "SET application_name='rr-installation-gate-api-$$'; SET reviewrouter.test_pre_gate='connected';" >&8
  printf '%s\n' "SET application_name='rr-installation-gate-worker-$$'; SET reviewrouter.test_pre_gate='connected';" >&9
  gate_sessions_ready=false
  for ((attempt=0; attempt<50; attempt++)); do
    if [ "$(database -qAt -c "SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND state='idle' AND application_name IN ('rr-installation-gate-api-$$','rr-installation-gate-worker-$$')")" = 2 ]; then
      gate_sessions_ready=true
      break
    fi
    sleep 0.1
  done
  [ "$gate_sessions_ready" = true ] || fail "runtime sessions did not connect before gate closure"
  # Seed after ordinary ACL convergence so closure must remove all six grants.
  gate_extra_role_helper_execute_count() {
    database -qAt <<'SQL'
SELECT CASE WHEN count(*) = 6 AND count(allowed) = 6
  THEN (count(*) FILTER (WHERE allowed))::text ELSE 'invalid' END
FROM (
  SELECT pg_catalog.has_function_privilege(runtime.role_oid::oid, helper.helper_oid::oid, 'EXECUTE') AS allowed
  FROM (VALUES
    ('reviewrouter_codex_effect_authority'::regrole),
    ('reviewrouter_comment_token_custody'::regrole)
  ) AS runtime(role_oid)
  CROSS JOIN (VALUES
    ('public.rr_installation_inventory_advance(text,text,bigint)'::regprocedure),
    ('public.rr_removed_installation_unselect_repositories(text)'::regprocedure),
    ('public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)'::regprocedure)
  ) AS helper(helper_oid)
) AS privileges;
SQL
  }
  owner > /dev/null <<'SQL'
GRANT EXECUTE ON FUNCTION
  public.rr_installation_inventory_advance(text,text,bigint),
  public.rr_removed_installation_unselect_repositories(text),
  public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)
 TO reviewrouter_codex_effect_authority, reviewrouter_comment_token_custody;
SQL
  [ "$(gate_extra_role_helper_execute_count)" = 6 ] ||
    fail "closed gate extra-role fixture did not seed all six helper EXECUTE grants"
  { echo 'BEGIN;'; cat "$INSTALLATION_GATE_SQL"; echo 'COMMIT;'; } |
    owner -v DBNAME=review_router_dimy > "$WORK/owner-closed-gate.log" 2>&1 ||
    { cat "$WORK/owner-closed-gate.log" >&2; fail "owner could not close the generated runtime gate"; }
  [ "$(gate_extra_role_helper_execute_count)" = 0 ] ||
    fail "closed gate retained extra-role helper EXECUTE or lost a privilege probe"
  [ "$(database -qAt -c "SELECT has_database_privilege('reviewrouter_api',current_database(),'CONNECT') OR has_database_privilege('reviewrouter_worker',current_database(),'CONNECT') OR has_database_privilege('public',current_database(),'CONNECT')")" = f ] ||
    fail "closed fixture retained runtime or PUBLIC CONNECT"
  cat >&8 <<'SQL'
DO $probe$
BEGIN
  IF session_user <> 'reviewrouter_api'
    OR current_setting('reviewrouter.test_pre_gate',true) IS DISTINCT FROM 'connected'
    THEN RAISE EXCEPTION 'preconnected API LOGIN required'; END IF;
  BEGIN
    PERFORM public.rr_removed_installation_unselect_repositories('installation-1');
    RAISE EXCEPTION 'closed gate allowed API helper';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.rr_repository_webhook_apply(
      'repository-webhook-acl',repeat('a',64),repeat('b',64),1,repeat('c',64),
      'repo-webhook-acl','workspace-1','installation-webhook',NULL,NULL,true,
      now()::timestamp,'{"kind":"unselect"}'::jsonb);
    RAISE EXCEPTION 'closed gate allowed API repository webhook helper';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$probe$;
\q
SQL
  cat >&9 <<'SQL'
DO $probe$
BEGIN
  IF session_user <> 'reviewrouter_worker'
    OR current_setting('reviewrouter.test_pre_gate',true) IS DISTINCT FROM 'connected'
    THEN RAISE EXCEPTION 'preconnected worker LOGIN required'; END IF;
  BEGIN
    PERFORM public.rr_installation_inventory_advance('installation-1','workspace-1',2);
    RAISE EXCEPTION 'closed gate allowed worker helper';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$probe$;
\q
SQL
  wait "$gate_api_pid" || { cat "$WORK/gate-api.log" >&2; fail "preconnected API bypassed the closed gate"; }
  gate_api_pid=""
  wait "$gate_worker_pid" || { cat "$WORK/gate-worker.log" >&2; fail "preconnected worker bypassed the closed gate"; }
  gate_worker_pid=""
  exec 8>&- 9>&-
  [ "$(owner -qAt -c "SELECT \"inventoryGeneration\"=1 FROM public.\"GitHubInstallation\" WHERE id='installation-1'")" = t ] ||
    fail "closed gate changed the installation inventory"
  [ "$(owner -qAt -c "SELECT bool_and(selected) FROM public.\"RepositoryConnection\" WHERE \"installationId\"='installation-1'")" = t ] ||
    fail "closed gate changed repository selection"
  { echo 'BEGIN; SET LOCAL ROLE reviewrouter_release_schema_owner;'; cat "$WORK/installation-helper-gate.sql"; echo 'COMMIT;'; } |
    database > "$WORK/restricted-closed-gate.log" 2>&1 ||
    { cat "$WORK/restricted-closed-gate.log" >&2; fail "restricted gate rejected an owner-closed helper ACL"; }

  owner -c 'GRANT CONNECT ON DATABASE review_router_dimy TO reviewrouter_api, reviewrouter_web, reviewrouter_worker' > /dev/null
  if [ -n "${RR_INSTALLATION_ACL_FRAGMENT_SQL:-}" ]; then
    { echo 'SET ROLE reviewrouter_release_schema_owner;'; cat "$RR_INSTALLATION_ACL_FRAGMENT_SQL"; echo 'RESET ROLE;'; } |
      database > "$WORK/reopen-installation-acl.log" 2>&1 || fail "canonical helper ACL could not reopen"
  fi
  apply_grant || fail "owner helper ACL could not reopen"
  # This fixture reopens only the function ACL fragment; restore its original
  # effect-marker column grant before constructing a fresh claimed transaction.
  owner -c 'GRANT UPDATE ("effectTransactionId") ON public."GitHubWebhookFence" TO reviewrouter_api' > /dev/null
  webhook_metadata_applies reopened
  worker > /dev/null <<'SQL'
DO $$ BEGIN
 IF NOT public.rr_installation_inventory_advance('installation-1','workspace-1',2) THEN RAISE EXCEPTION 'reopened worker helper rejected'; END IF;
END $$;
SQL
  database -U reviewrouter_api > /dev/null <<'SQL'
DO $$ BEGIN
 IF public.rr_removed_installation_unselect_repositories('installation-1') < 1 THEN RAISE EXCEPTION 'reopened API helper rejected'; END IF;
END $$;
SQL
  [ "$(database -qAt -c "SELECT has_function_privilege('reviewrouter_api','public.rr_installation_inventory_advance(text,text,bigint)','EXECUTE') OR has_function_privilege('reviewrouter_worker','public.rr_removed_installation_unselect_repositories(text)','EXECUTE') OR has_function_privilege('public','public.rr_installation_inventory_advance(text,text,bigint)','EXECUTE') OR has_function_privilege('public','public.rr_removed_installation_unselect_repositories(text)','EXECUTE')")" = f ] ||
    fail "reopened installation helpers widened execution"
  echo "ok - generated gate denies preconnected API/worker helpers, rejects unowned grants and reopens narrowly"
fi

admin > /dev/null <<'SQL'
CREATE ROLE rr_unexpected LOGIN;
SQL
database -qAt -c "SELECT pg_get_functiondef('public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb)'::regprocedure)" > "$WORK/webhook-original.sql"
owner -c 'GRANT EXECUTE ON FUNCTION public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb) TO rr_unexpected' > /dev/null
if apply_grant; then fail "unexpected repository webhook grantee accepted"; fi
grep -q 'repository webhook runtime execute ACL incompatible' "$WORK/grant.log" || fail "unexpected webhook grantee refusal reason changed"
worker_write_absent unexpected_webhook_grantee
owner -c 'REVOKE ALL ON FUNCTION public.rr_repository_webhook_apply(text,text,text,bigint,text,text,text,text,text,timestamp without time zone,boolean,timestamp without time zone,jsonb) FROM rr_unexpected' > /dev/null
apply_grant || fail "webhook ACL did not recover after removing unexpected grantee"
webhook_execute_narrow
database > /dev/null <<'SQL'
CREATE OR REPLACE FUNCTION public.rr_repository_webhook_apply(
  p_delivery_id text,p_owner_hash text,p_app_identity_hash text,p_generation bigint,p_payload_hash text,
  p_repository_id text,p_workspace_id text,p_installation_id text,p_identity_id text,
  p_expected_synced_at timestamp without time zone,p_expected_selected boolean,
  p_next_synced_at timestamp without time zone,p_mutation jsonb
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $tampered$
BEGIN
  UPDATE public."RepositoryConnection" SET "workspaceId"='workspace-2' WHERE id=p_repository_id;
  RETURN 1;
END
$tampered$;
SQL
if apply_grant; then fail "tampered repository webhook helper accepted"; fi
grep -q 'repository webhook runtime owner authority incompatible' "$WORK/grant.log" || fail "tampered webhook helper refusal reason changed"
worker_write_absent tampered_webhook_helper
if database -U reviewrouter_api -c "SELECT public.rr_repository_webhook_apply('repository-webhook-acl',repeat('a',64),repeat('b',64),1,repeat('c',64),'repo-webhook-acl','workspace-1','installation-webhook',NULL,NULL,true,now()::timestamp,'{\"kind\":\"unselect\"}'::jsonb)" > "$WORK/webhook-tampered-api.log" 2>&1; then fail "tampered webhook helper retained API execution"; fi
grep -Eq 'ERROR:[[:space:]]+42501:' "$WORK/webhook-tampered-api.log" || fail "tampered webhook helper did not deny EXECUTE with 42501"
[ "$(owner -qAt -c "SELECT \"workspaceId\" FROM public.\"RepositoryConnection\" WHERE id='repo-webhook-acl'")" = workspace-1 ] || fail "tampered webhook helper changed tenant after refusal"
database < "$WORK/webhook-original.sql" > /dev/null
apply_grant || fail "webhook ACL did not recover after exact body restoration"
webhook_metadata_applies restored
echo "ok - webhook helper tampering and stray grants leave runtime EXECUTE durably denied"
owner -c 'GRANT EXECUTE ON FUNCTION public.rr_installation_inventory_advance(text,text,bigint) TO rr_unexpected' > /dev/null
if apply_grant; then fail "unexpected installation helper grant accepted"; fi
grep -q 'installation runtime execute ACL incompatible' "$WORK/grant.log" || fail "unexpected grantee did not produce expected refusal"
worker_write_absent unexpected_installation_grantee
owner -c 'REVOKE ALL ON FUNCTION public.rr_installation_inventory_advance(text,text,bigint) FROM rr_unexpected' > /dev/null
apply_grant || fail "grant did not recover after removing unexpected grantee"
database > /dev/null <<'SQL'
CREATE OR REPLACE FUNCTION public.rr_installation_inventory_advance(
  p_installation_id text,p_workspace_id text,p_generation bigint
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog
AS $tampered$
BEGIN
  UPDATE public."GitHubInstallation" SET "workspaceId"='workspace-2' WHERE id=p_installation_id;
  RETURN true;
END
$tampered$;
SQL
if apply_grant; then fail "tampered installation helper unexpectedly accepted"; fi
grep -q 'installation runtime owner authority incompatible' "$WORK/grant.log" || fail "tampered helper did not produce expected refusal"
worker_write_absent tampered_installation_helper
deny_worker tampered-helper-execute "SELECT public.rr_installation_inventory_advance('installation-1','workspace-1',1)"
[ "$(owner -qAt -c "SELECT \"workspaceId\" FROM public.\"GitHubInstallation\" WHERE id='installation-1'")" = workspace-1 ] || fail "tampered helper changed the installation tenant after refusal"
echo "ok - owner handoff preserves ACLs, is idempotent, and rejects tampered helpers"
echo "worker repository sync PG17 contract passed"
