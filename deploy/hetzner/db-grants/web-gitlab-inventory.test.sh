#!/usr/bin/env bash
# Real PG17 contract for web-gitlab-inventory.sql. Pass an explicit psql command
# prefix that targets a fresh disposable server only (native psql or
# docker exec -i CONTAINER psql), as the bootstrap superuser.
#
# It replays every real migration (migration 000175 installs the routine after
# the production owner topology exists, as on production), then the canonical
# runtime ACL, the worker grant and this grant in the order
# deploy/hetzner/release.sh uses, and drives the routine through the actual
# LOGIN roles, never through SET ROLE. A separate disposable database runs the
# real canonical function revoke under the restricted schema owner.
set -euo pipefail
export LC_ALL=C
if [ "$#" -eq 0 ]; then
  echo "usage: $0 <psql command prefix...>" >&2
  exit 2
fi
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
GRANT_SQL="$ROOT/deploy/hetzner/db-grants/web-gitlab-inventory.sql"
WORKER_GRANT_SQL="$ROOT/deploy/hetzner/db-grants/worker-repository-sync.sql"
GITLAB_WEBHOOK_SCOPE_SQL="$ROOT/deploy/hetzner/db-grants/api-gitlab-webhook-scope.sql"
GITLAB_AUTOMATION_CUSTODY_SQL="$ROOT/deploy/hetzner/db-grants/worker-gitlab-automation-custody.sql"
MIGRATIONS="$ROOT/packages/platform/db/prisma/migrations"
ROUTINE_MIGRATION=000175_gitlab_inventory_apply
SIGNATURE='public.rr_gitlab_inventory_apply(text,text,text,timestamp without time zone,jsonb,jsonb)'
PSQL=("$@")
mkdir -p "$ROOT/tmp"
WORK="$(mktemp -d "$ROOT/tmp/web-gitlab-inventory-contract.XXXXXX")"
fail() { echo "FAIL: $* (fixture logs: $WORK)" >&2; exit 1; }
admin() { "${PSQL[@]}" -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d postgres; }
database() { "${PSQL[@]}" -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d review_router_dimy "$@"; }
owner() { database -U reviewrouter; }
web() { database -U reviewrouter_web "$@"; }
scalar() { database -qAt -c "$1"; }
routine_state() {
  scalar "SELECT coalesce(proacl::text, '') || '|' || proowner::regrole::text
    FROM pg_proc WHERE oid = '$SIGNATURE'::regprocedure"
}
replay() { # replay <migration directory>
  database -q < "$1/migration.sql" > "$WORK/migration.log" 2>&1 ||
    fail "migration $(basename "$1") failed: $(tail -5 "$WORK/migration.log")"
}
canonical_acl() {
  database < "$WORK/canonical-runtime-acl.sql" > "$WORK/canonical-acl.log" 2>&1 ||
    fail "canonical runtime ACL failed"
}
worker_grant() {
  database < "$WORKER_GRANT_SQL" > "$WORK/worker-grant.log" 2>&1 ||
    fail "worker repository sync grant failed"
}
pre_deny() {
  database -v inventory_deny_only=true < "$GRANT_SQL" > "$WORK/pre-deny.log" 2>&1 ||
    fail "pre-ACL denial failed: $(cat "$WORK/pre-deny.log")"
}
apply_grant() { database < "$GRANT_SQL" > "$WORK/grant.log" 2>&1; }
apply_grant_ok() { apply_grant || fail "$1: $(cat "$WORK/grant.log")"; }
refuse_grant() {
  local label="$1" message="$2"
  if apply_grant; then fail "$label: grant unexpectedly succeeded"; fi
  cp "$WORK/grant.log" "$WORK/$label.log"
  grep -Fq "$message" "$WORK/$label.log" || fail "$label: refused for another reason"
  [ "$(scalar "SELECT coalesce(has_function_privilege('reviewrouter_web',
    to_regprocedure('$SIGNATURE'),'EXECUTE'), false)")" = f ] ||
    fail "$label: web kept EXECUTE after a refused verification"
  echo "ok - $label refused and web EXECUTE stays revoked"
}

# JSON for one project; owner/name come from the path like the web adapter.
project() {
  local id="$1" full="$2" visibility="${3:-private}" status="${4:-configured}"
  local branch="${5:-main}"
  printf '{"externalRepositoryId":"%s","owner":"%s","name":"%s","fullName":"%s","defaultBranch":"%s","visibility":"%s","archived":false,"setupStatus":"%s"}' \
    "$id" "${full%/*}" "${full##*/}" "$full" "$branch" "$visibility" "$status"
}
apply_sql() {
  local workspace="$1" installation="$2" source="$3" selected="$4" projects="$5"
  printf "SELECT public.rr_gitlab_inventory_apply('%s','%s','%s',(statement_timestamp() AT TIME ZONE 'UTC'),'%s'::jsonb,'%s'::jsonb);" \
    "$workspace" "$installation" "$source" "$selected" "$projects"
}
expect_applied() {
  local label="$1" expected="$2" sql="$3" result
  result="$(web -qAt -c "$sql" 2> "$WORK/$label.log")" || fail "$label: $(cat "$WORK/$label.log")"
  [ "$result" = "$expected" ] || fail "$label returned $result instead of $expected"
  echo "ok - $label"
}
expect_error() {
  local label="$1" role="$2" state="$3" message="$4" sql="$5"
  if database -U "$role" -c "$sql" > "$WORK/$label.log" 2>&1; then
    fail "$label unexpectedly succeeded"
  fi
  grep -Eq "ERROR:[[:space:]]+$state: $message" "$WORK/$label.log" ||
    fail "$label did not fail with $state $message: $(cat "$WORK/$label.log")"
  echo "ok - $label rejected with $state"
}
github_rows() {
  scalar "SELECT md5(string_agg(row_to_json(r)::text, ',' ORDER BY r.id))
    FROM public.\"RepositoryConnection\" r WHERE r.provider = 'github'"
}
gitlab_rows() {
  scalar "SELECT coalesce(md5(string_agg(row_to_json(r)::text, ',' ORDER BY r.id)), 'none')
    FROM public.\"RepositoryConnection\" r WHERE r.provider = 'gitlab'"
}
schema_acl() {
  scalar "SELECT nspowner::regrole::text || '|' || coalesce(nspacl::text, '') ||
    '|' || has_schema_privilege('reviewrouter', 'public', 'CREATE')::text
    FROM pg_namespace WHERE nspname = 'public'"
}

test -r "$GRANT_SQL" || fail "grant SQL is not readable"

# No IF EXISTS, role reuse, or cleanup of someone else's database is allowed.
admin > "$WORK/bootstrap.log" 2>&1 <<'SQL' || fail "fresh disposable PostgreSQL 17 server required"
BEGIN;
DO $$ BEGIN
  IF current_setting('server_version_num')::int NOT BETWEEN 170000 AND 179999
     OR NOT (SELECT rolsuper FROM pg_roles WHERE rolname = current_user)
     OR EXISTS (SELECT 1 FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres')
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname LIKE 'reviewrouter%') THEN
    RAISE EXCEPTION 'fresh disposable PostgreSQL 17 server required';
  END IF;
END $$;
CREATE ROLE reviewrouter LOGIN;
COMMIT;
CREATE DATABASE review_router_dimy OWNER reviewrouter;
SQL

# Every real migration before the routine, in the Prisma order, as the
# bootstrap superuser. The ledger table is Prisma's own DDL; the canonical ACL
# revokes access to it.
database > "$WORK/ledger.log" 2>&1 <<'SQL' || fail "migration ledger failed"
CREATE TABLE public."_prisma_migrations" (
  "id" VARCHAR(36) PRIMARY KEY NOT NULL,
  "checksum" VARCHAR(64) NOT NULL,
  "finished_at" TIMESTAMPTZ,
  "migration_name" VARCHAR(255) NOT NULL,
  "logs" TEXT,
  "rolled_back_at" TIMESTAMPTZ,
  "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "applied_steps_count" INTEGER NOT NULL DEFAULT 0
);
SQL
test -r "$MIGRATIONS/$ROUTINE_MIGRATION/migration.sql" || fail "routine migration is missing"
replayed=0
for migration in "$MIGRATIONS"/*/; do
  migration="${migration%/}"
  [[ "$(basename "$migration")" < "$ROUTINE_MIGRATION" ]] || continue
  replay "$migration"
  replayed=$((replayed + 1))
done

# Mirror production: reviewrouter owns the application objects but neither
# owns public nor has CREATE there; runtime profiles are separate LOGIN roles.
database > "$WORK/topology.log" 2>&1 <<'SQL' || fail "production-like owner topology failed"
CREATE ROLE reviewrouter_api LOGIN;
CREATE ROLE reviewrouter_web LOGIN;
CREATE ROLE reviewrouter_worker LOGIN;
CREATE ROLE reviewrouter_codex_effect_authority LOGIN;
CREATE ROLE reviewrouter_comment_token_custody LOGIN;
DO $$ BEGIN
  IF to_regrole('reviewrouter_release_schema_owner') IS NULL THEN
    CREATE ROLE reviewrouter_release_schema_owner NOLOGIN;
  END IF;
END $$;
DO $handoff$
DECLARE object record;
BEGIN
  FOR object IN
    SELECT c.oid, c.relkind FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relowner = current_user::regrole
      AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid
          AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')
      )
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO reviewrouter',
      CASE object.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW'
        WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, object.oid::regclass);
  END LOOP;
  FOR object IN
    SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proowner = current_user::regrole
  LOOP
    EXECUTE format('ALTER ROUTINE %s OWNER TO reviewrouter', object.oid::regprocedure);
  END LOOP;
  FOR object IN
    SELECT t.oid FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typowner = current_user::regrole
      AND t.typrelid = 0 AND t.typelem = 0
  LOOP
    EXECUTE format('ALTER TYPE %s OWNER TO reviewrouter', object.oid::regtype);
  END LOOP;
END
$handoff$;
ALTER SCHEMA public OWNER TO CURRENT_USER;
REVOKE CREATE ON SCHEMA public FROM PUBLIC, reviewrouter;
SQL

# The routine migration and every later one run like production's release
# migrate step: as the administrator session, on the reviewrouter-owned schema.
schema_before_migration="$(scalar "SELECT coalesce(nspacl::text, '') FROM pg_namespace WHERE nspname = 'public'")"
for migration in "$MIGRATIONS"/*/; do
  migration="${migration%/}"
  [[ "$(basename "$migration")" < "$ROUTINE_MIGRATION" ]] && continue
  replay "$migration"
  replayed=$((replayed + 1))
done
echo "ok - replayed $replayed real migrations"
# These tables are migration-owned on production, not owned by the eventual
# SECURITY DEFINER owner. Preserve that topology so missing owner grants fail.
database -c 'ALTER TABLE public."ReviewSchedulingPause" OWNER TO CURRENT_USER; ALTER TABLE public."GitLabProtectedReviewConfig" OWNER TO CURRENT_USER; ALTER FUNCTION public.initialize_review_scheduling_pause() OWNER TO CURRENT_USER' > /dev/null
[ "$(scalar "SELECT coalesce(nspacl::text, '') FROM pg_namespace WHERE nspname = 'public'")" = "$schema_before_migration" ] ||
  fail "routine migration left a schema ACL change behind"
[ "$(scalar "SELECT has_schema_privilege('reviewrouter_release_schema_owner', 'public', 'CREATE')")" = f ] ||
  fail "routine migration left the schema owner with CREATE"
# The migration hands the routine to the NOLOGIN schema owner and grants no one
# EXECUTE; the production owner handoff is this grant's job.
[ "$(routine_state)" = '{reviewrouter_release_schema_owner=X/reviewrouter_release_schema_owner}|reviewrouter_release_schema_owner' ] ||
  fail "unexpected routine state after the migration: $(routine_state)"
echo "ok - migration installs the routine for the schema owner, without runtime EXECUTE"

# The canonical ACL exactly as release.sh generates and applies it.
(cd "$ROOT" && node --import tsx --input-type=module -e "import{runtimeGrantSql}from'./scripts/run-codex-rotating-release-migration.mjs';process.stdout.write(runtimeGrantSql({roles:[{role:'api',username:'reviewrouter_api'},{role:'web',username:'reviewrouter_web'},{role:'worker',username:'reviewrouter_worker'},{role:'comment-token-custody',username:'reviewrouter_comment_token_custody'},{role:'effect-authority',username:'reviewrouter_codex_effect_authority'}]}))") \
  > "$WORK/canonical-runtime-acl.sql" || fail "canonical runtime ACL generation failed"
canonical_acl
worker_grant
database < "$GITLAB_WEBHOOK_SCOPE_SQL" > "$WORK/gitlab-webhook-scope-grant.log" 2>&1 ||
  fail "GitLab webhook scope grant failed: $(tail -8 "$WORK/gitlab-webhook-scope-grant.log")"
database < "$GITLAB_AUTOMATION_CUSTODY_SQL" > "$WORK/gitlab-automation-grant.log" 2>&1 ||
  fail "GitLab automation custody grant failed: $(tail -8 "$WORK/gitlab-automation-grant.log")"
[ "$(scalar "SELECT has_function_privilege('reviewrouter_worker','public.rr_gitlab_automation_lock(jsonb)','EXECUTE') AND has_function_privilege('reviewrouter_worker','public.rr_gitlab_inventory_rename(jsonb,timestamp without time zone,text,text,text,text)','EXECUTE') AND NOT has_function_privilege('reviewrouter_api','public.rr_gitlab_automation_lock(jsonb)','EXECUTE') AND NOT has_function_privilege('reviewrouter_api','public.rr_gitlab_inventory_rename(jsonb,timestamp without time zone,text,text,text,text)','EXECUTE') AND NOT has_function_privilege('public','public.rr_gitlab_automation_lock(jsonb)','EXECUTE') AND NOT has_column_privilege('reviewrouter_worker','public.\"GitLabUserAuthorization\"','encryptedRefreshToken','SELECT')")" = t ] ||
  fail "GitLab automation custody role matrix is invalid"
[ "$(scalar "SELECT has_function_privilege('reviewrouter_worker','public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text)','EXECUTE') AND NOT has_function_privilege('reviewrouter_api','public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text)','EXECUTE') AND NOT has_function_privilege('public','public.rr_gitlab_publication_credential(text,text,text,text,text,bigint,text)','EXECUTE') AND NOT has_column_privilege('reviewrouter_worker','public.\"GitLabProjectPublisherCredential\"','ciphertext','SELECT')")" = t ] ||
  fail "GitLab publication custody role matrix is invalid"
# An empty result still compiles and checks every table dependency with the
# actual function owner, catching 42501 even before a real review is seeded.
for purpose in mutate reconcile_only; do
  [ "$(database -U reviewrouter_worker -qAt -c "SELECT count(*) FROM public.rr_gitlab_publication_credential('missing','missing','missing','missing','missing',1,'$purpose')")" = 0 ] ||
    fail "GitLab publication custody cannot read its fenced dependencies for $purpose"
done
[ "$(scalar "SELECT has_function_privilege('reviewrouter_worker','public.rr_gitlab_activation_publisher_ready(jsonb)','EXECUTE') AND NOT has_function_privilege('reviewrouter_api','public.rr_gitlab_activation_publisher_ready(jsonb)','EXECUTE') AND NOT has_function_privilege('public','public.rr_gitlab_activation_publisher_ready(jsonb)','EXECUTE') AND NOT has_column_privilege('reviewrouter_worker','public.\"GitLabProjectPublisherCredential\"','ciphertext','SELECT') AND NOT has_column_privilege('reviewrouter_worker','public.\"GitLabProjectProvisioning\"','webhookConfigDigest','SELECT')")" = t ] ||
  fail "GitLab activation publisher readiness role matrix is invalid"
[ "$(scalar "SELECT has_function_privilege('reviewrouter_worker','public.rr_gitlab_rotation_change(jsonb,text,jsonb)','EXECUTE') AND has_function_privilege('reviewrouter_worker','public.rr_gitlab_rotation_read(jsonb)','EXECUTE') AND NOT has_function_privilege('reviewrouter_api','public.rr_gitlab_rotation_read(jsonb)','EXECUTE') AND NOT has_function_privilege('public','public.rr_gitlab_rotation_change(jsonb,text,jsonb)','EXECUTE') AND NOT has_table_privilege('reviewrouter_worker','public.\"GitLabProjectPublisherCredential\"','SELECT,INSERT,UPDATE,DELETE')")" = t ] ||
  fail "GitLab publisher rotation role matrix is invalid"
[ "$(scalar "SELECT has_function_privilege('reviewrouter_worker','public.rr_gitlab_managed_branch_update(jsonb,text,jsonb)','EXECUTE') AND NOT has_function_privilege('reviewrouter_web','public.rr_gitlab_managed_branch_update(jsonb,text,jsonb)','EXECUTE') AND NOT has_function_privilege('public','public.rr_gitlab_managed_branch_update(jsonb,text,jsonb)','EXECUTE') AND NOT has_column_privilege('reviewrouter_worker','public.\"GitLabProjectProvisioning\"','managedBranchState','UPDATE')")" = t ] ||
  fail "GitLab managed branch update role matrix is invalid"
database -c 'ALTER FUNCTION public.rr_gitlab_automation_transition(jsonb,text,jsonb) SET search_path = public' > /dev/null
if database < "$GITLAB_AUTOMATION_CUSTODY_SQL" > "$WORK/gitlab-automation-tamper.log" 2>&1; then
  fail "tampered GitLab automation custody was accepted"
fi
[ "$(scalar "SELECT NOT has_function_privilege('reviewrouter_worker','public.rr_gitlab_automation_lock(jsonb)','EXECUTE') AND NOT has_function_privilege('reviewrouter_worker','public.rr_gitlab_automation_transition(jsonb,text,jsonb)','EXECUTE') AND NOT has_function_privilege('reviewrouter_worker','public.rr_gitlab_automation_fail(text,integer,text,uuid)','EXECUTE')")" = t ] ||
  fail "worker retained custody access after integrity failure"
database -c 'ALTER FUNCTION public.rr_gitlab_automation_transition(jsonb,text,jsonb) SET search_path = pg_catalog, pg_temp' > /dev/null
database < "$GITLAB_AUTOMATION_CUSTODY_SQL" > "$WORK/gitlab-automation-recovery.log" 2>&1 ||
  fail "GitLab automation custody grant did not recover after tamper repair"
database -c 'ALTER FUNCTION public.rr_gitlab_rotation_change(jsonb,text,jsonb) SET search_path = public' > /dev/null
if database < "$GITLAB_AUTOMATION_CUSTODY_SQL" > "$WORK/gitlab-rotation-tamper.log" 2>&1; then
  fail "tampered GitLab rotation custody was accepted"
fi
[ "$(scalar "SELECT NOT has_function_privilege('reviewrouter_worker','public.rr_gitlab_rotation_change(jsonb,text,jsonb)','EXECUTE') AND NOT has_function_privilege('reviewrouter_worker','public.rr_gitlab_rotation_read(jsonb)','EXECUTE') AND NOT has_function_privilege('reviewrouter_worker','public.rr_gitlab_rotation_candidates(text,integer)','EXECUTE')")" = t ] ||
  fail "worker retained rotation access after integrity failure"
database -c 'ALTER FUNCTION public.rr_gitlab_rotation_change(jsonb,text,jsonb) SET search_path = pg_catalog, pg_temp' > /dev/null
database < "$GITLAB_AUTOMATION_CUSTODY_SQL" > "$WORK/gitlab-rotation-recovery.log" 2>&1 ||
  fail "GitLab rotation custody grant did not recover after tamper repair"
database -c 'ALTER FUNCTION public.rr_gitlab_automation_lock(jsonb) OWNER TO reviewrouter_worker' > /dev/null
if database < "$GITLAB_AUTOMATION_CUSTODY_SQL" > "$WORK/gitlab-automation-owner-tamper.log" 2>&1; then
  fail "untrusted GitLab automation custody owner was accepted"
fi
[ "$(scalar "SELECT NOT has_function_privilege('reviewrouter_worker','public.rr_gitlab_automation_lock(jsonb)','EXECUTE') AND NOT has_function_privilege('reviewrouter_worker','public.rr_gitlab_automation_transition(jsonb,text,jsonb)','EXECUTE') AND NOT has_function_privilege('reviewrouter_worker','public.rr_gitlab_automation_fail(text,integer,text,uuid)','EXECUTE')")" = t ] ||
  fail "untrusted worker owner retained custody access after denial"
database -c 'ALTER FUNCTION public.rr_gitlab_automation_lock(jsonb) OWNER TO reviewrouter' > /dev/null
database < "$GITLAB_AUTOMATION_CUSTODY_SQL" > "$WORK/gitlab-automation-owner-recovery.log" 2>&1 ||
  fail "GitLab automation custody grant did not recover after owner repair"
database -v gitlab_automation_deny_only=true < "$GITLAB_AUTOMATION_CUSTODY_SQL" > "$WORK/gitlab-automation-pre-deny.log" 2>&1 ||
  fail "GitLab automation custody pre-denial failed"
[ "$(scalar "SELECT NOT has_function_privilege('reviewrouter_worker','public.rr_gitlab_automation_lock(jsonb)','EXECUTE')")" = t ] ||
  fail "pre-denial retained worker custody access"
database < "$GITLAB_AUTOMATION_CUSTODY_SQL" > "$WORK/gitlab-automation-post-deny.log" 2>&1 ||
  fail "GitLab automation custody grant did not recover after pre-denial"
[ "$(scalar "SELECT has_function_privilege('reviewrouter_api','public.rr_gitlab_webhook_scope(text)','EXECUTE') AND NOT has_function_privilege('reviewrouter_worker','public.rr_gitlab_webhook_scope(text)','EXECUTE') AND NOT has_function_privilege('public','public.rr_gitlab_webhook_scope(text)','EXECUTE')")" = t ] ||
  fail "GitLab webhook scope routine granted to an unexpected role"
[ "$(database -U reviewrouter_api -qAt -c "SELECT state FROM public.rr_gitlab_webhook_scope('123')")" = absent ] ||
  fail "API cannot read an absent GitLab webhook scope"
database -c 'ALTER FUNCTION public.rr_gitlab_webhook_scope(text) SET search_path = public' > /dev/null
if database < "$GITLAB_WEBHOOK_SCOPE_SQL" > "$WORK/gitlab-webhook-tamper.log" 2>&1; then
  fail "tampered GitLab webhook scope was accepted"
fi
[ "$(scalar "SELECT has_function_privilege('reviewrouter_api','public.rr_gitlab_webhook_scope(text)','EXECUTE')")" = f ] ||
  fail "API retained GitLab webhook scope access after integrity failure"
database -c 'ALTER FUNCTION public.rr_gitlab_webhook_scope(text) SET search_path = pg_catalog, pg_temp' > /dev/null
database < "$GITLAB_WEBHOOK_SCOPE_SQL" > "$WORK/gitlab-webhook-recovery.log" 2>&1 ||
  fail "GitLab webhook scope grant did not recover after tamper repair"
database -c 'ALTER FUNCTION public.rr_gitlab_webhook_scope(text) OWNER TO reviewrouter_api' > /dev/null
if database < "$GITLAB_WEBHOOK_SCOPE_SQL" > "$WORK/gitlab-webhook-owner-tamper.log" 2>&1; then
  fail "untrusted GitLab webhook scope owner was accepted"
fi
[ "$(scalar "SELECT has_function_privilege('reviewrouter_api','public.rr_gitlab_webhook_scope(text)','EXECUTE')")" = f ] ||
  fail "untrusted API owner retained access after denial"
database -c 'ALTER FUNCTION public.rr_gitlab_webhook_scope(text) OWNER TO reviewrouter' > /dev/null
database < "$GITLAB_WEBHOOK_SCOPE_SQL" > "$WORK/gitlab-webhook-owner-recovery.log" 2>&1 ||
  fail "GitLab webhook scope grant did not recover after owner repair"
# API can check whether a grant is live without reading either OAuth token.
[ "$(scalar "SELECT has_column_privilege('reviewrouter_api','public.\"GitLabUserAuthorization\"','status','SELECT') AND has_column_privilege('reviewrouter_api','public.\"GitLabUserAuthorization\"','accessTokenExpiresAt','SELECT') AND NOT has_column_privilege('reviewrouter_api','public.\"GitLabUserAuthorization\"','encryptedAccessToken','SELECT') AND NOT has_column_privilege('reviewrouter_api','public.\"GitLabUserAuthorization\"','encryptedRefreshToken','SELECT') AND NOT has_table_privilege('reviewrouter_api','public.\"GitLabUserAuthorization\"','SELECT,UPDATE') AND has_column_privilege('reviewrouter_worker','public.\"GitLabUserAuthorization\"','revision','SELECT') AND has_column_privilege('reviewrouter_worker','public.\"GitLabProjectProvisioning\"','phase','SELECT') AND NOT has_column_privilege('reviewrouter_worker','public.\"GitLabUserAuthorization\"','encryptedAccessToken','SELECT') AND NOT has_column_privilege('reviewrouter_worker','public.\"GitLabUserAuthorization\"','encryptedRefreshToken','SELECT') AND NOT has_table_privilege('reviewrouter_worker','public.\"GitLabProjectProvisioning\"','SELECT,UPDATE')")" = t ] ||
  fail "GitLab authorization-state grants are missing or expose credentials"
# Migration 180's custody ACL must survive the canonical blanket regrant.
[ "$(scalar "SELECT has_table_privilege('reviewrouter_web','public.\"GitLabProjectPublisherCredential\"','SELECT') AND has_table_privilege('reviewrouter_web','public.\"GitLabProjectPublisherCredential\"','INSERT') AND has_table_privilege('reviewrouter_web','public.\"GitLabProjectPublisherCredential\"','DELETE') AND NOT has_table_privilege('reviewrouter_web','public.\"GitLabProjectPublisherCredential\"','UPDATE') AND has_table_privilege('reviewrouter_api','public.\"GitLabProjectPublisherCredential\"','SELECT') AND NOT has_table_privilege('reviewrouter_api','public.\"GitLabProjectPublisherCredential\"','INSERT,UPDATE,DELETE') AND NOT has_table_privilege('reviewrouter_worker','public.\"GitLabProjectPublisherCredential\"','SELECT,INSERT,UPDATE,DELETE')")" = t ] ||
  fail "canonical ACL widened encrypted GitLab publisher credential access"
# This grant must never change the schema; the canonical ACL owns its USAGE.
schema_before="$(schema_acl)"
case "$schema_before" in *'|false') ;; *) fail "fixture owner kept schema CREATE ($schema_before)" ;; esac

[ "$(scalar "SELECT has_function_privilege('reviewrouter_web', '$SIGNATURE', 'EXECUTE')")" = f ] ||
  fail "web can execute the routine before its grant"
echo "ok - before this grant web cannot execute the routine"

# A confined object-owner LOGIN cannot complete the owner handoff.
routine_before_confined="$(routine_state)"
if owner < "$GRANT_SQL" > "$WORK/confined-owner.log" 2>&1; then
  fail "confined owner completed the handoff without the installation session"
fi
grep -Fq 'authorized superuser session required for gitlab inventory routine denial' "$WORK/confined-owner.log" ||
  fail "confined owner failed for another reason: $(cat "$WORK/confined-owner.log")"
[ "$(routine_state)" = "$routine_before_confined" ] || fail "refused handoff changed the routine"
echo "ok - confined owner cannot complete the owner handoff"

apply_grant_ok "first grant application failed"
acl_after_first="$(routine_state)"
apply_grant_ok "repeated grant application failed"
[ "$(routine_state)" = "$acl_after_first" ] || fail "repeated grant changed the routine ACL or owner"
[ "$acl_after_first" = '{reviewrouter=X/reviewrouter,reviewrouter_web=X/reviewrouter}|reviewrouter' ] ||
  fail "unexpected routine ACL $acl_after_first"
[ "$(schema_acl)" = "$schema_before" ] || fail "grant changed the public schema owner or ACL"
echo "ok - hands off to reviewrouter once, repeats idempotently, EXECUTE only for web"

[ "$(scalar "SELECT string_agg(r || '=' || has_function_privilege(r, '$SIGNATURE', 'EXECUTE')::text, ',' ORDER BY r)
  FROM unnest(ARRAY['public','reviewrouter_api','reviewrouter_codex_effect_authority',
    'reviewrouter_comment_token_custody','reviewrouter_web','reviewrouter_worker']) r")" = \
  'public=false,reviewrouter_api=false,reviewrouter_codex_effect_authority=false,reviewrouter_comment_token_custody=false,reviewrouter_web=true,reviewrouter_worker=false' ] ||
  fail "routine EXECUTE matrix is not web-only"
echo "ok - EXECUTE matrix is web-only"

# Fixture data. The web LOGIN writes GitLab installations itself, as the wizard does.
database > "$WORK/seed.log" 2>&1 <<'SQL' || fail "seed failed"
INSERT INTO public."Workspace" (id, slug, name, "updatedAt") VALUES
  ('workspace-1', 'workspace-1', 'Workspace 1', now()),
  ('workspace-2', 'workspace-2', 'Workspace 2', now());
INSERT INTO public."GitHubInstallation"
  (id, "workspaceId", "githubInstallationId", "accountLogin", "accountType", "repositorySelection", "updatedAt")
  VALUES ('github-installation-1', 'workspace-1', 9001, 'team', 'Organization', 'selected', now());
-- A GitHub row with the same project id and path the GitLab snapshot uses, and
-- a malformed GitHub row bound to the GitLab installation. Neither may change.
INSERT INTO public."RepositoryConnection"
  (id, "workspaceId", provider, "sourceBaseUrl", "externalRepositoryId", "installationId",
   "githubRepositoryId", owner, name, "fullName", "defaultBranch", visibility, "updatedAt")
  VALUES ('github-repository-101', 'workspace-1', 'github', 'https://github.com', '101',
    'github-installation-1', 101, 'team', 'repository-101', 'team/repository-101', 'main', 'private', now());
SQL
web > "$WORK/seed-web.log" 2>&1 <<'SQL' || fail "web could not write its GitLab installations: $(cat "$WORK/seed-web.log")"
INSERT INTO public."GitLabInstallation" (id, "workspaceId", "sourceBaseUrl", "namespacePath", "sourceKind", status, "updatedAt") VALUES
  ('gitlab-installation-1', 'workspace-1', 'https://gitlab.com', 'team', 'group', 'active', now()),
  ('gitlab-installation-1b', 'workspace-1', 'https://gitlab.com', 'team/sub', 'group', 'active', now()),
  ('gitlab-installation-2', 'workspace-2', 'https://gitlab.com', 'team', 'group', 'active', now());
SQL
database > "$WORK/seed-forged.log" 2>&1 <<'SQL' || fail "forged GitHub row seed failed"
INSERT INTO public."RepositoryConnection"
  (id, "workspaceId", provider, "sourceBaseUrl", "externalRepositoryId", "installationId",
   "gitlabInstallationId", "githubRepositoryId", owner, name, "fullName", "defaultBranch", visibility, "updatedAt")
  VALUES ('github-repository-777', 'workspace-1', 'github', 'https://github.com', '777',
    'github-installation-1', 'gitlab-installation-1', 777, 'team', 'github-777', 'team/github-777', 'main', 'private', now());
SQL
github_before="$(github_rows)"

for statement in \
  "INSERT INTO public.\"RepositoryConnection\" (id, \"workspaceId\", provider, \"sourceBaseUrl\", \"externalRepositoryId\", \"gitlabInstallationId\", owner, name, \"fullName\", \"defaultBranch\", visibility, \"updatedAt\") VALUES ('direct', 'workspace-1', 'gitlab', 'https://gitlab.com', '999', 'gitlab-installation-1', 'team', 'direct', 'team/direct', 'main', 'private', now())" \
  "UPDATE public.\"RepositoryConnection\" SET selected = false WHERE id = 'github-repository-101'" \
  "DELETE FROM public.\"RepositoryConnection\" WHERE id = 'github-repository-101'"; do
  if web -c "$statement" > "$WORK/direct-write.log" 2>&1; then fail "web wrote RepositoryConnection directly"; fi
  grep -Eq 'ERROR:[[:space:]]+42501:' "$WORK/direct-write.log" || fail "direct web write failed for another reason"
done
echo "ok - web has no direct RepositoryConnection writes"

expect_applied create 2 "$(apply_sql workspace-1 gitlab-installation-1 https://gitlab.com \
  '["101","102"]' "[$(project 101 team/repository-101),$(project 102 team/repository-102)]")"
[ "$(scalar "SELECT string_agg(concat_ws('|', \"externalRepositoryId\", \"workspaceId\", \"gitlabInstallationId\",
    selected, \"setupStatus\", \"fullName\", owner, name, (id ~ '^c[0-9a-f]{24}\$'),
    \"installationId\" IS NULL AND \"githubRepositoryId\" IS NULL AND \"scmRepositoryIdentityId\" IS NULL,
    \"lifecycleResolutionMode\", \"inventoryGeneration\", \"lastSyncedAt\" IS NOT NULL), ',' ORDER BY \"externalRepositoryId\")
  FROM public.\"RepositoryConnection\" WHERE provider = 'gitlab'")" = \
  '101|workspace-1|gitlab-installation-1|t|configured|team/repository-101|team|repository-101|t|t|legacy_open|0|t,102|workspace-1|gitlab-installation-1|t|configured|team/repository-102|team|repository-102|t|t|legacy_open|0|t' ] ||
  fail "created GitLab rows have unexpected columns"
first_id="$(scalar "SELECT id FROM public.\"RepositoryConnection\" WHERE provider = 'gitlab' AND \"externalRepositoryId\" = '101'")"

# Full replacement: 103 was selected but not provisioned, so it is not created
# and is not deselected either; 102 is no longer selected.
expect_applied replace 1 "$(apply_sql workspace-1 gitlab-installation-1 https://gitlab.com \
  '["101","103"]' "[$(project 101 team/renamed-101 internal setup_pr_open trunk)]")"
[ "$(scalar "SELECT string_agg(concat_ws('|', id = '$first_id' OR \"externalRepositoryId\" <> '101', \"externalRepositoryId\", selected,
    \"fullName\", \"defaultBranch\", visibility, \"setupStatus\", \"gitlabInstallationId\"), ',' ORDER BY \"externalRepositoryId\")
  FROM public.\"RepositoryConnection\" WHERE provider = 'gitlab'")" = \
  't|101|t|team/renamed-101|trunk|internal|setup_pr_open|gitlab-installation-1,t|102|f|team/repository-102|main|private|configured|gitlab-installation-1' ] ||
  fail "replacement snapshot did not update and deselect exactly"
gitlab_after_replace="$(gitlab_rows)"

expect_error foreign_workspace reviewrouter_web RRGL1 gitlab_repository_already_owned \
  "$(apply_sql workspace-2 gitlab-installation-2 https://gitlab.com '["100","101"]' \
    "[$(project 100 team/repository-100),$(project 101 team/repository-101)]")"
expect_error other_installation reviewrouter_web RRGL2 gitlab_repository_installation_conflict \
  "$(apply_sql workspace-1 gitlab-installation-1b https://gitlab.com '["101"]' "[$(project 101 team/renamed-101)]")"
expect_error full_name_conflict reviewrouter_web RRGL3 gitlab_repository_full_name_conflict \
  "$(apply_sql workspace-1 gitlab-installation-1 https://gitlab.com '["101","104"]' \
    "[$(project 101 team/renamed-101),$(project 104 team/repository-102)]")"
expect_error installation_of_other_workspace reviewrouter_web 42501 gitlab_inventory_installation_forbidden \
  "$(apply_sql workspace-1 gitlab-installation-2 https://gitlab.com '["105"]' "[$(project 105 team/repository-105)]")"
expect_error installation_other_source reviewrouter_web 42501 gitlab_inventory_installation_forbidden \
  "$(apply_sql workspace-1 gitlab-installation-1 https://gitlab.example '["105"]' "[$(project 105 team/repository-105)]")"
expect_error missing_installation reviewrouter_web 42501 gitlab_inventory_installation_forbidden \
  "$(apply_sql workspace-1 gitlab-installation-missing https://gitlab.com '["105"]' "[$(project 105 team/repository-105)]")"
invalid=0
for case in \
  "workspace-1|https://github.com|[\"105\"]|[$(project 105 team/repository-105)]" \
  "workspace-1|https://gitlab.com|[\"105\"]|[$(project 105 team/repository-105 secret)]" \
  "workspace-1|https://gitlab.com|[\"105\"]|[$(project 105 team/repository-105 private not_configured)]" \
  "workspace-1|https://gitlab.com|[\"105\"]|[$(project 106 team/repository-106)]" \
  "workspace-1|https://gitlab.com|[\"10x\"]|[]" \
  "workspace-1|https://gitlab.com|[\"105\",\"105\"]|[]" \
  "workspace-1|https://gitlab.com|[]|[]" \
  "workspace-1|https://gitlab.com|[\"105\"]|{}" \
  "workspace-1|https://gitlab.com|[\"105\"]|[{\"externalRepositoryId\":\"105\"}]" \
  "workspace-1|https://gitlab.com|[\"105\"]|[$(project 105 team/repository-105 | sed 's/"archived":false/"archived":false,"installationId":"x"/')]" \
  "workspace-1|https://gitlab.com|[\"105\"]|[$(project 105 ' ')]" \
  "workspace-1 |https://gitlab.com|[\"105\"]|[]"; do
  IFS='|' read -r workspace source selected projects <<< "$case"
  invalid=$((invalid + 1))
  expect_error "invalid_input_$invalid" reviewrouter_web 22023 gitlab_inventory_input_invalid \
    "$(apply_sql "$workspace" gitlab-installation-1 "$source" "$selected" "$projects")"
done
[ "$(gitlab_rows)" = "$gitlab_after_replace" ] || fail "a refused snapshot changed GitLab rows"
[ "$(scalar "SELECT count(*) FROM public.\"RepositoryConnection\" WHERE \"workspaceId\" = 'workspace-2'")" = 0 ] ||
  fail "a refused foreign snapshot left rows behind"
[ "$(github_rows)" = "$github_before" ] || fail "a GitLab snapshot changed a GitHub row"
echo "ok - refused snapshots are atomic and GitHub rows never change"

expect_error api_execute reviewrouter_api 42501 'permission denied for function rr_gitlab_inventory_apply' \
  "$(apply_sql workspace-1 gitlab-installation-1 https://gitlab.com '["101"]' '[]')"
expect_error worker_execute reviewrouter_worker 42501 'permission denied for function rr_gitlab_inventory_apply' \
  "$(apply_sql workspace-1 gitlab-installation-1 https://gitlab.com '["101"]' '[]')"

# Repeat release order, including the committed denial before canonical checks.
pre_deny
[ "$(scalar "SELECT has_function_privilege('reviewrouter_web', '$SIGNATURE', 'EXECUTE')")" = f ] ||
  fail "pre-ACL denial left web EXECUTE"
canonical_acl
[ "$(routine_state)" = "$acl_after_first" ] || fail "canonical ACL failed to preserve web-only EXECUTE"
worker_grant
apply_grant_ok "grant after reapplied canonical ACL failed"
[ "$(routine_state)" = "$acl_after_first" ] || fail "grant after canonical ACL restored a different ACL"
expect_applied after_release_cycle 1 "$(apply_sql workspace-1 gitlab-installation-1 https://gitlab.com \
  '["101","102"]' "[$(project 102 team/repository-102)]")"
echo "ok - canonical ACL, worker grant and this grant converge on every release"

# The routine is verified only; drift is refused, never repaired or replaced.
database > /dev/null <<'SQL'
CREATE OR REPLACE FUNCTION public.rr_gitlab_inventory_apply(
  p_workspace_id text, p_gitlab_installation_id text, p_source_base_url text,
  p_snapshot_at timestamp without time zone, p_selected_project_ids jsonb, p_projects jsonb
) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $tampered$ BEGIN RETURN 0; END $tampered$;
SQL
database -c "CREATE ROLE unexpected_inventory_grantee" \
  -c "GRANT EXECUTE ON FUNCTION $SIGNATURE TO unexpected_inventory_grantee WITH GRANT OPTION" \
  -c "GRANT unexpected_inventory_grantee TO reviewrouter_worker" > /dev/null
pre_deny
if database < "$WORK/canonical-runtime-acl.sql" > "$WORK/canonical-tampered.log" 2>&1; then
  fail "canonical activation unexpectedly accepted a changed body"
fi
grep -Fq "gitlab inventory runtime authority incompatible" "$WORK/canonical-tampered.log" ||
  fail "canonical activation failed for another reason: $(tail -8 "$WORK/canonical-tampered.log")"
[ "$(scalar "SELECT has_function_privilege('reviewrouter_web', '$SIGNATURE', 'EXECUTE')
  OR has_function_privilege('reviewrouter_worker', '$SIGNATURE', 'EXECUTE')")" = f ] ||
  fail "failed canonical activation restored runtime access"
refuse_grant tampered_body 'gitlab inventory routine integrity failed'
[ "$(scalar "SELECT has_function_privilege('unexpected_inventory_grantee', '$SIGNATURE', 'EXECUTE')
  OR has_function_privilege('reviewrouter_worker', '$SIGNATURE', 'EXECUTE')")" = f ] ||
  fail "an unexpected grantee retained EXECUTE after refused verification"
database -c "DROP ROLE unexpected_inventory_grantee" > /dev/null
database -c "DROP FUNCTION $SIGNATURE" > /dev/null
refuse_grant missing_routine 'gitlab inventory routine missing: run migrations first'
# The operator's repair is the reviewed migration itself.
replay "$MIGRATIONS/$ROUTINE_MIGRATION"
apply_grant_ok "grant did not accept the reinstalled migration routine"
[ "$(routine_state)" = "$acl_after_first" ] || fail "reinstalled routine has a different ACL"
database -c "ALTER FUNCTION $SIGNATURE OWNER TO CURRENT_USER" > /dev/null
refuse_grant superuser_owner 'gitlab inventory routine integrity failed'
[ "$(scalar "SELECT proowner = session_user::regrole FROM pg_proc WHERE oid = '$SIGNATURE'::regprocedure")" = t ] ||
  fail "a foreign routine owner was repaired instead of refused"
database -c "ALTER FUNCTION $SIGNATURE OWNER TO reviewrouter_api" > /dev/null
refuse_grant runtime_owner 'gitlab inventory routine integrity failed'
database -c "ALTER FUNCTION $SIGNATURE OWNER TO reviewrouter" > /dev/null
database -c "ALTER FUNCTION $SIGNATURE SET search_path = pg_catalog, public, pg_temp" > /dev/null
refuse_grant changed_search_path 'gitlab inventory routine integrity failed'
database -c "ALTER FUNCTION $SIGNATURE SET search_path = pg_catalog, pg_temp" > /dev/null
database -c "GRANT reviewrouter_web TO reviewrouter_api" > /dev/null
refuse_grant shared_web_membership 'gitlab inventory runtime role boundary incompatible'
database -c "REVOKE reviewrouter_web FROM reviewrouter_api" > /dev/null
database -c "GRANT reviewrouter TO reviewrouter_worker" > /dev/null
refuse_grant runtime_reaches_owner 'gitlab inventory routine owner authority incompatible'
database -c "REVOKE reviewrouter FROM reviewrouter_worker" > /dev/null
apply_grant_ok "grant did not recover after explicit fixture repair"
expect_applied after_recovery 1 "$(apply_sql workspace-1 gitlab-installation-1 https://gitlab.com \
  '["101","102"]' "[$(project 101 team/renamed-101)]")"
[ "$(github_rows)" = "$github_before" ] || fail "a GitLab snapshot changed a GitHub row"
[ "$(schema_acl)" = "$schema_before" ] || fail "a grant application changed the public schema owner or ACL"

# Activation path: the real canonical function revoke loop, unchanged, run
# under the restricted NOLOGIN schema owner in a separate disposable database
# whose only public routine is this one, as the migration and this grant leave it.
"${PSQL[@]}" -X -q -v ON_ERROR_STOP=1 -d postgres -c 'CREATE DATABASE rr_activation_probe' > /dev/null
probe() { "${PSQL[@]}" -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -d rr_activation_probe "$@"; }
awk '/^DO \$revoke_runtime_functions\$$/ { capture=1 } capture { print } /^\$revoke_runtime_functions\$;$/ { capture=0 }' \
  "$WORK/canonical-runtime-acl.sql" > "$WORK/canonical-function-revoke.sql"
revoke_block_start="DO \$revoke_runtime_functions\$"
[ "$(grep -cF "$revoke_block_start" "$WORK/canonical-function-revoke.sql")" = 6 ] ||
  fail "canonical function revoke blocks not found"
{
  echo 'CREATE TYPE public."ScmProvider" AS ENUM ('"'github'"', '"'gitlab'"');'
  echo 'CREATE TYPE public."RepositoryVisibility" AS ENUM ('"'public'"', '"'private'"', '"'internal'"');'
  echo 'CREATE TYPE public."RepositorySetupStatus" AS ENUM ('"'not_configured'"', '"'setup_pr_open'"', '"'configured'"', '"'needs_attention'"');'
  awk '/^CREATE FUNCTION public.rr_gitlab_inventory_apply\($/ { capture=1 } capture { print } /^\$gitlab_inventory_apply_body\$;$/ { capture=0 }' \
    "$MIGRATIONS/$ROUTINE_MIGRATION/migration.sql"
  echo 'GRANT CREATE ON SCHEMA public TO reviewrouter_release_schema_owner;'
  echo "ALTER FUNCTION $SIGNATURE OWNER TO reviewrouter_release_schema_owner;"
  echo 'REVOKE CREATE ON SCHEMA public FROM reviewrouter_release_schema_owner;'
  echo "GRANT EXECUTE ON FUNCTION $SIGNATURE TO reviewrouter_web;"
} | probe > "$WORK/activation-probe-setup.log" 2>&1 || fail "activation probe setup failed"
activation_revoke() {
  { echo 'SET ROLE reviewrouter_release_schema_owner;'; cat "$WORK/canonical-function-revoke.sql"; } |
    probe > "$WORK/$1.log" 2>&1
}
activation_revoke activation-schema-owner || fail "canonical revoke under the schema owner failed: $(cat "$WORK/activation-schema-owner.log")"
[ "$(probe -qAt -c "SELECT has_function_privilege('reviewrouter_web', '$SIGNATURE', 'EXECUTE')")" = f ] ||
  fail "canonical revoke under the schema owner left web EXECUTE"
echo "ok - activation revoke under the schema owner covers the migration-owned routine"
probe -q -c "ALTER FUNCTION $SIGNATURE OWNER TO reviewrouter" -c "GRANT EXECUTE ON FUNCTION $SIGNATURE TO reviewrouter_web" > /dev/null
activation_revoke activation-handed-off || fail "restricted canonical revoke failed after handoff"
[ "$(probe -qAt -c "SELECT has_function_privilege('reviewrouter_web', '$SIGNATURE', 'EXECUTE')")" = t ] ||
  fail "restricted revoke changed the owner-controlled grant"
awk '/^DO \$gitlab_inventory_runtime_acl\$$/ { capture=1 } capture { print } /^\$gitlab_inventory_runtime_acl\$;$/ { capture=0 }' \
  "$WORK/canonical-runtime-acl.sql" > "$WORK/canonical-inventory-acl.sql"
[ -s "$WORK/canonical-inventory-acl.sql" ] || fail "canonical inventory block not found"
probe -q <<'SQL'
CREATE TABLE public."RepositoryConnection" (id text PRIMARY KEY);
CREATE TABLE public."GitLabInstallation" (id text PRIMARY KEY);
ALTER TABLE public."RepositoryConnection" OWNER TO reviewrouter;
ALTER TABLE public."GitLabInstallation" OWNER TO reviewrouter;
SQL
restricted_grant() {
  { echo 'SET ROLE reviewrouter_release_schema_owner;'; cat "$WORK/canonical-inventory-acl.sql"; } |
    probe > "$WORK/$1.log" 2>&1
}
restricted_grant activation-legacy || fail "restricted activation failed to verify owner-controlled grant"
probe -q -c "REVOKE EXECUTE ON FUNCTION $SIGNATURE FROM reviewrouter_web" > /dev/null
if restricted_grant activation-missing; then fail "restricted activation accepted a missing web grant"; fi
grep -Fq 'gitlab inventory runtime execute ACL incompatible' "$WORK/activation-missing.log" ||
  fail "missing web grant rejected for another reason"
probe -q <<SQL
ALTER TABLE public."RepositoryConnection" OWNER TO reviewrouter_release_schema_owner;
ALTER TABLE public."GitLabInstallation" OWNER TO reviewrouter_release_schema_owner;
ALTER FUNCTION $SIGNATURE OWNER TO reviewrouter_release_schema_owner;
SQL
restricted_grant activation-modern || fail "schema owner failed to activate web on its tables"
[ "$(probe -qAt -c "SELECT has_function_privilege('reviewrouter_web', '$SIGNATURE', 'EXECUTE')
  AND NOT has_function_privilege('reviewrouter_api', '$SIGNATURE', 'EXECUTE')
  AND NOT has_function_privilege('reviewrouter_worker', '$SIGNATURE', 'EXECUTE')")" = t ] ||
  fail "modern activation failed to establish a web-only grant"
echo "ok - restricted activation verifies transferred ownership and grants on the modern topology"
"${PSQL[@]}" -X -q -d postgres -c 'DROP DATABASE rr_activation_probe' > /dev/null
# The release cycle above reapplied the canonical ACL; release.sh requalifies
# the GitLab scope routine after that step as well.
database < "$GITLAB_WEBHOOK_SCOPE_SQL" > "$WORK/gitlab-webhook-release-recovery.log" 2>&1 ||
  fail "GitLab webhook scope grant did not recover after the canonical release cycle"
database < "$GITLAB_AUTOMATION_CUSTODY_SQL" > "$WORK/gitlab-automation-release-recovery.log" 2>&1 ||
  fail "GitLab automation custody grant did not recover after the canonical release cycle"
# Exercise the real function owner and API LOGIN against an active tenant, not
# only an absent project or a superuser-owned test function.
database > "$WORK/gitlab-webhook-active-seed.log" 2>&1 <<'SQL' || fail "GitLab webhook active seed failed: $(tail -8 "$WORK/gitlab-webhook-active-seed.log")"
INSERT INTO public."User" (id, "updatedAt") VALUES ('scope-user', now());
INSERT INTO public."Workspace" (id, slug, name, "updatedAt") VALUES ('scope-workspace', 'scope-workspace', 'Scope', now());
INSERT INTO public."WorkspaceMember" (id, "workspaceId", "userId", role, "updatedAt") VALUES ('scope-member', 'scope-workspace', 'scope-user', 'admin', now());
INSERT INTO public."GitLabInstallation" (id, "workspaceId", "sourceBaseUrl", "namespacePath", "sourceKind", status, "installedByUserId", "updatedAt") VALUES ('scope-installation', 'scope-workspace', 'https://gitlab.com', 'scope/project', 'project', 'active', 'scope-user', now());
INSERT INTO public."RepositoryConnection" (id, "workspaceId", provider, "sourceBaseUrl", "externalRepositoryId", "gitlabInstallationId", owner, name, "fullName", "defaultBranch", visibility, selected, archived, "updatedAt") VALUES ('scope-repository', 'scope-workspace', 'gitlab', 'https://gitlab.com', '7654321', 'scope-installation', 'scope', 'project', 'scope/project', 'main', 'private', true, false, now());
BEGIN;
INSERT INTO public."ScmRepositoryIdentity" ("scmRepositoryIdentityId", provider, "normalizedSourceBaseUrl", "externalRepositoryId", version, "currentWorkspaceId", "currentRepositoryConnectionId", "createdAt", "boundAt") VALUES ('scope-identity', 'gitlab', 'https://gitlab.com', '7654321', 1, 'scope-workspace', 'scope-repository', now(), now());
UPDATE public."RepositoryConnection" SET "scmRepositoryIdentityId" = 'scope-identity' WHERE id = 'scope-repository';
COMMIT;
INSERT INTO public."GitLabUserAuthorization" (id, "userId", "sourceBaseUrl", "clientId", "externalUserId", login, scope, revision, status, "encryptedAccessToken", "encryptedRefreshToken", "accessTokenExpiresAt", "createdAt", "updatedAt") VALUES ('scope-auth', 'scope-user', 'https://gitlab.com', 'client', '987654', 'scope-user', 'api', 1, 'active', 'fixture', 'fixture', now()+interval '1 hour', now(), now());
INSERT INTO public."GitLabProjectProvisioning" (id, "userId", "workspaceId", "authorizationId", "authorizationRevision", "projectId", username, phase, "accountId", "tokenId", "updatedAt") VALUES ('147f7ae7-4166-4244-9dcc-3306d1e77f76', 'scope-user', 'scope-workspace', 'scope-auth', 1, '7654321', 'reviewrouter_147f7ae7416642449dcc3306d1e77f76', 'completed', '57', '88', now());
INSERT INTO public."GitLabProjectPublisherCredential" ("provisioningId", "accountId", "tokenId", ciphertext, "expiresAt") VALUES ('147f7ae7-4166-4244-9dcc-3306d1e77f76', '57', '88', 'synthetic-fixture-ciphertext', now()+interval '1 hour');
SQL
activation_scope='{"purpose":"inventory","projectId":"7654321","workspaceId":"scope-workspace","repositoryConnectionId":"scope-repository","scmRepositoryIdentityId":"scope-identity","authorizationId":"scope-auth","userId":"scope-user","externalUserId":"987654","clientId":"client","authorizationRevision":1,"bindingVersion":1,"webhookConfigDigest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}'
rotation_scope='{"purpose":"inventory","projectId":"7654321","workspaceId":"scope-workspace","repositoryConnectionId":"scope-repository","scmRepositoryIdentityId":"scope-identity","authorizationId":"scope-auth","userId":"scope-user","externalUserId":"987654","clientId":"client","authorizationRevision":1,"bindingVersion":1,"fullName":"scope/project","installationId":"scope-installation","attemptId":"147f7ae7-4166-4244-9dcc-3306d1e77f76","accountId":"57","tokenId":"88","credentialHash":"16815c9118e6841189afe673d152e57ca4f056f5afce45d04e7469ede937d33d"}'
rotation_claim='{"rotationAttemptId":"147f7ae7-4166-4244-9dcc-3306d1e77f77"}'
rotation_replacement='{"rotationAttemptId":"147f7ae7-4166-4244-9dcc-3306d1e77f77","replacementTokenId":"89"}'
[ "$(database -U reviewrouter_worker -qAt -c "SELECT id FROM public.rr_gitlab_rotation_candidates('',10)")" = 'scope-repository' ] ||
  fail "worker did not find the due project publisher"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT \"tokenId\" FROM public.rr_gitlab_rotation_read('$rotation_scope'::jsonb)")" = '88' ] ||
  fail "worker could not read the exact due publisher"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_rotation_change(jsonb_set('$rotation_scope'::jsonb,'{bindingVersion}','2'::jsonb),'claim','$rotation_claim'::jsonb)")" = f ] ||
  fail "stale binding could claim publisher rotation"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_rotation_change(jsonb_set('$rotation_scope'::jsonb,'{workspaceId}',to_jsonb('other-workspace'::text)),'claim','$rotation_claim'::jsonb)")" = f ] ||
  fail "another workspace could claim publisher rotation"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_rotation_change(jsonb_set('$rotation_scope'::jsonb,'{credentialHash}',to_jsonb('stale'::text)),'claim','$rotation_claim'::jsonb)")" = f ] ||
  fail "a changed publisher credential could be rotated"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_rotation_change('$rotation_scope'::jsonb,'claim','$rotation_claim'::jsonb)")" = t ] ||
  fail "worker could not claim publisher rotation"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_rotation_change('$rotation_scope'::jsonb,'check','$rotation_claim'::jsonb)")" = t ] ||
  fail "worker could not validate its rotation claim"
# A project Maintainer may connect a project without any workspace role.
database -c "DELETE FROM public.\"WorkspaceMember\" WHERE id='scope-member'" > /dev/null
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_rotation_change('$rotation_scope'::jsonb,'check','$rotation_claim'::jsonb)")" = t ] ||
  fail "rotation claim depended on a workspace role"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_rotation_change('$rotation_scope'::jsonb,'token','$rotation_replacement'::jsonb)")" = t ] ||
  fail "worker could not journal the replacement token"
rotation_cipher='{"rotationAttemptId":"147f7ae7-4166-4244-9dcc-3306d1e77f77","replacementTokenId":"89","ciphertext":"synthetic-replacement-ciphertext","expiresAt":"2099-01-01T00:00:00Z"}'
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_rotation_change('$rotation_scope'::jsonb,'replace','$rotation_cipher'::jsonb)")" = f ] ||
  fail "publisher rotation accepted an excessive token expiry"
rotation_cipher=$(database -qAt -c "SELECT jsonb_build_object('rotationAttemptId','147f7ae7-4166-4244-9dcc-3306d1e77f77','replacementTokenId','89','ciphertext','synthetic-replacement-ciphertext','expiresAt',clock_timestamp()+interval '20 days')")
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_rotation_change('$rotation_scope'::jsonb,'replace','$rotation_cipher'::jsonb)")" = t ] ||
  fail "worker could not persist the replacement publisher"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_rotation_change('$rotation_scope'::jsonb,'stored','$rotation_replacement'::jsonb)")" = t ] ||
  fail "worker could not advance publisher custody"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_rotation_change('$rotation_scope'::jsonb,'complete','$rotation_replacement'::jsonb)")" = t ] ||
  fail "worker could not complete publisher rotation"
[ "$(scalar "SELECT p.phase || '|' || p.\"tokenId\" || '|' || c.\"tokenId\" FROM public.\"GitLabProjectProvisioning\" p JOIN public.\"GitLabProjectPublisherCredential\" c ON c.\"provisioningId\"=p.id WHERE p.\"projectId\"='7654321'")" = 'completed|89|89' ] ||
  fail "publisher rotation did not commit the matching identity"
database -c "UPDATE public.\"GitLabProjectProvisioning\" SET \"tokenId\"='88' WHERE \"projectId\"='7654321'; UPDATE public.\"GitLabProjectPublisherCredential\" SET \"tokenId\"='88', ciphertext='synthetic-fixture-ciphertext', \"expiresAt\"=now()+interval '1 hour'" > /dev/null
if [ -n "${GITLAB_ROTATION_TEST_WORKER_URL:-}" ] || [ -n "${GITLAB_ROTATION_TEST_ADMIN_URL:-}" ]; then
  (cd "$ROOT" && pnpm exec vitest run apps/worker/src/gitlab-publisher-rotation.postgres.test.ts) ||
    fail "automatic publisher rotation failed under the real worker role"
  (cd "$ROOT" && pnpm exec vitest run apps/worker/src/gitlab-managed-branch-update.postgres.test.ts) ||
    fail "automatic managed branch update failed under the real worker role"
fi
if [ -n "${GITLAB_ROTATION_LIVE_OAUTH_BUNDLE:-}" ]; then
  (cd "$ROOT" && pnpm exec vitest run apps/worker/src/gitlab-publisher-rotation.live.postgres.test.ts) ||
    fail "live GitLab publisher rotation failed under the real worker role"
fi
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_activation_publisher_ready('$activation_scope'::jsonb)")" = f ] ||
  fail "unverified webhook was accepted for GitLab activation"
database -c "UPDATE public.\"GitLabProjectProvisioning\" SET \"webhookVerifiedAt\"=now(), \"webhookConfigDigest\"=repeat('a',64), \"webhookCreatePending\"=false WHERE \"projectId\"='7654321'" > /dev/null
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_activation_publisher_ready('$activation_scope'::jsonb)")" = t ] ||
  fail "worker could not verify the scoped publisher is present"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_activation_publisher_ready(jsonb_set('$activation_scope'::jsonb,'{webhookConfigDigest}',to_jsonb(repeat('b',64))))")" = f ] ||
  fail "a webhook receipt for another configuration was accepted"
database -c 'UPDATE public."GitLabProjectProvisioning" SET "webhookCreatePending" = true WHERE "projectId" = '\''7654321'\''' > /dev/null
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_activation_publisher_ready('$activation_scope'::jsonb)")" = f ] ||
  fail "a pending webhook was accepted for GitLab activation"
database -c 'UPDATE public."GitLabProjectProvisioning" SET "webhookCreatePending" = false WHERE "projectId" = '\''7654321'\''' > /dev/null
database -c 'UPDATE public."GitLabProjectPublisherCredential" SET "expiresAt" = now()' > /dev/null
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_activation_publisher_ready('$activation_scope'::jsonb)")" = f ] ||
  fail "expired publisher was accepted for GitLab activation"
database -c 'UPDATE public."GitLabProjectPublisherCredential" SET "expiresAt" = now()+interval '\''1 hour'\''' > /dev/null
if [ -n "${GITLAB_ACTIVATION_TEST_DATABASE_URL:-}" ]; then
  (cd "$ROOT" && pnpm exec vitest run apps/worker/src/gitlab-direct-activation.postgres.test.ts) ||
    fail "GitLab direct activation failed under the real worker role"
fi
[ "$(database -U reviewrouter_api -qAt -c "SELECT state || '|' || workspace_id || '|' || repository_id FROM public.rr_gitlab_webhook_scope('7654321')")" = 'active|scope-workspace|scope-repository' ] ||
  fail "restricted API could not lock an active GitLab webhook scope"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT p.\"projectId\" || '|' || u.\"revision\"::text FROM public.\"GitLabProjectProvisioning\" p JOIN public.\"GitLabUserAuthorization\" u ON u.id = p.\"authorizationId\" AND u.\"userId\" = p.\"userId\" WHERE p.\"projectId\" = '7654321' AND p.phase = 'completed' AND u.status = 'active'")" = '7654321|1' ] ||
  fail "worker cannot resolve non-secret GitLab authorization scope"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT id FROM public.rr_gitlab_automation_lock('{\"purpose\":\"ingress\",\"projectId\":\"7654321\",\"workspaceId\":\"scope-workspace\",\"repositoryConnectionId\":\"scope-repository\",\"scmRepositoryIdentityId\":\"scope-identity\",\"authorizationId\":\"scope-auth\",\"userId\":\"scope-user\",\"externalUserId\":\"987654\",\"clientId\":\"client\"}'::jsonb)")" = 'scope-auth' ] ||
  fail "worker cannot lease the exact scoped GitLab grant"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_inventory_rename('{\"purpose\":\"inventory\",\"projectId\":\"7654321\",\"workspaceId\":\"scope-workspace\",\"repositoryConnectionId\":\"scope-repository\",\"scmRepositoryIdentityId\":\"scope-identity\",\"authorizationId\":\"scope-auth\",\"userId\":\"scope-user\",\"externalUserId\":\"987654\",\"clientId\":\"client\",\"fullName\":\"scope/project\",\"authorizationRevision\":1,\"bindingVersion\":1}'::jsonb,NULL,'renamed/sub/project','Project','main','private')")" = t ] ||
  fail "worker could not synchronize a GitLab project rename"
[ "$(scalar "SELECT r.\"fullName\" || '|' || g.\"namespacePath\" FROM public.\"RepositoryConnection\" r JOIN public.\"GitLabInstallation\" g ON g.id=r.\"gitlabInstallationId\" WHERE r.id='scope-repository'")" = 'renamed/sub/project|renamed/sub/project' ] ||
  fail "GitLab project rename did not move both inventory anchors"
automation_scope='{"purpose":"ingress","projectId":"7654321","workspaceId":"scope-workspace","repositoryConnectionId":"scope-repository","scmRepositoryIdentityId":"scope-identity","authorizationId":"scope-auth","userId":"scope-user","externalUserId":"987654","clientId":"client"}'
database -c "UPDATE public.\"GitLabUserAuthorization\" SET \"accessTokenExpiresAt\"=clock_timestamp() WHERE id='scope-auth'" > /dev/null
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_automation_transition('$automation_scope'::jsonb,'begin','{\"revision\":1,\"attemptId\":\"11111111-1111-4111-8111-111111111111\"}'::jsonb)")" = t ] ||
  fail "worker could not claim a scoped GitLab refresh"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_automation_transition('$automation_scope'::jsonb,'commit','{\"revision\":1,\"attemptId\":\"11111111-1111-4111-8111-111111111111\",\"externalUserId\":\"987654\",\"login\":\"scope-user\",\"encryptedAccessToken\":\"synthetic-new-access\",\"encryptedRefreshToken\":\"synthetic-new-refresh\",\"expiresAt\":\"2099-01-01T00:00:00.000Z\"}'::jsonb)")" = t ] ||
  fail "worker could not commit a scoped GitLab refresh"
database -c "UPDATE public.\"GitLabUserAuthorization\" SET \"accessTokenExpiresAt\"=clock_timestamp() WHERE id='scope-auth'" > /dev/null
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_automation_transition('$automation_scope'::jsonb,'begin','{\"revision\":2,\"attemptId\":\"22222222-2222-4222-8222-222222222222\"}'::jsonb)")" = t ] ||
  fail "worker could not claim the next scoped GitLab refresh"
database -c "UPDATE public.\"RepositoryConnection\" SET selected = false WHERE id = 'scope-repository'" > /dev/null
[ "$(database -U reviewrouter_api -qAt -c "SELECT state FROM public.rr_gitlab_webhook_scope('7654321')")" = inactive ] ||
  fail "GitLab webhook scope did not detect a deselected project"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT count(*) FROM public.rr_gitlab_automation_lock('{\"purpose\":\"ingress\",\"projectId\":\"7654321\",\"workspaceId\":\"scope-workspace\",\"repositoryConnectionId\":\"scope-repository\",\"scmRepositoryIdentityId\":\"scope-identity\",\"authorizationId\":\"scope-auth\",\"userId\":\"scope-user\",\"externalUserId\":\"987654\",\"clientId\":\"client\"}'::jsonb)")" = 0 ] ||
  fail "worker obtained GitLab grant for a deselected project"
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_automation_fail('scope-auth',2,'987654','22222222-2222-4222-8222-222222222222'::uuid)")" = t ] ||
  fail "worker could not invalidate an uncertain refresh after revocation"
[ "$(scalar "SELECT u.status || '|' || p.phase FROM public.\"GitLabUserAuthorization\" u JOIN public.\"GitLabProjectProvisioning\" p ON p.\"authorizationId\"=u.id WHERE u.id='scope-auth'")" = 'reconnect-required|suspended' ] ||
  fail "uncertain refresh did not suspend the managed GitLab project"
database > /dev/null <<'SQL'
UPDATE public."RepositoryConnection" SET selected=true WHERE id='scope-repository';
UPDATE public."GitLabUserAuthorization" SET status='active', "encryptedAccessToken"='fixture', "encryptedRefreshToken"='fixture',
  "accessTokenExpiresAt"=clock_timestamp()+interval '1 hour' WHERE id='scope-auth';
UPDATE public."GitLabProjectProvisioning" SET phase='completed' WHERE "authorizationId"='scope-auth';
UPDATE public."RepositoryConnection" SET "lastSyncedAt"=NULL WHERE id='scope-repository';
SQL
[ "$(database -U reviewrouter_worker -qAt -c "SELECT public.rr_gitlab_project_suspend('{\"purpose\":\"inventory\",\"projectId\":\"7654321\",\"workspaceId\":\"scope-workspace\",\"repositoryConnectionId\":\"scope-repository\",\"scmRepositoryIdentityId\":\"scope-identity\",\"authorizationId\":\"scope-auth\",\"userId\":\"scope-user\",\"externalUserId\":\"987654\",\"clientId\":\"client\",\"authorizationRevision\":2,\"bindingVersion\":1}'::jsonb,NULL)")" = t ] ||
  fail "worker could not suspend a selected GitLab project after permission loss"
[ "$(scalar "SELECT p.phase || '|' || r.\"setupStatus\"::text FROM public.\"GitLabProjectProvisioning\" p JOIN public.\"RepositoryConnection\" r ON r.\"externalRepositoryId\"=p.\"projectId\" WHERE p.\"authorizationId\"='scope-auth'")" = 'suspended|needs_attention' ] ||
  fail "GitLab permission loss did not update the project state"
# Two GitLab instances repeat project, user, account and token ids. Bind the
# second one into the same workspace, the hardest case for every join.
other=https://gitlab.acme.example
database > "$WORK/gitlab-instance-seed.log" 2>&1 <<SQL || fail "second GitLab instance seed failed: $(tail -8 "$WORK/gitlab-instance-seed.log")"
UPDATE public."GitLabProjectProvisioning" SET phase='completed', "webhookVerifiedAt"=NULL WHERE "authorizationId"='scope-auth';
UPDATE public."GitLabUserAuthorization" SET status='active', revision=2, "accessTokenExpiresAt"=clock_timestamp()+interval '1 hour' WHERE id='scope-auth';
UPDATE public."RepositoryConnection" SET selected=true, archived=false, "lastSyncedAt"=NULL WHERE id='scope-repository';
INSERT INTO public."GitLabInstallation" (id, "workspaceId", "sourceBaseUrl", "namespacePath", "sourceKind", status, "installedByUserId", "updatedAt") VALUES ('b-installation', 'scope-workspace', '$other', 'b/project', 'project', 'active', 'scope-user', now());
INSERT INTO public."RepositoryConnection" (id, "workspaceId", provider, "sourceBaseUrl", "externalRepositoryId", "gitlabInstallationId", owner, name, "fullName", "defaultBranch", visibility, selected, archived, "updatedAt") VALUES ('b-repository', 'scope-workspace', 'gitlab', '$other', '7654321', 'b-installation', 'b', 'project', 'b/project', 'main', 'private', true, false, now());
BEGIN;
INSERT INTO public."ScmRepositoryIdentity" ("scmRepositoryIdentityId", provider, "normalizedSourceBaseUrl", "externalRepositoryId", version, "currentWorkspaceId", "currentRepositoryConnectionId", "createdAt", "boundAt") VALUES ('b-identity', 'gitlab', '$other', '7654321', 1, 'scope-workspace', 'b-repository', now(), now());
UPDATE public."RepositoryConnection" SET "scmRepositoryIdentityId" = 'b-identity' WHERE id = 'b-repository';
COMMIT;
INSERT INTO public."GitLabUserAuthorization" (id, "userId", "sourceBaseUrl", "clientId", "externalUserId", login, scope, revision, status, "encryptedAccessToken", "encryptedRefreshToken", "accessTokenExpiresAt", "createdAt", "updatedAt") VALUES ('b-auth', 'scope-user', '$other', 'client', '987654', 'scope-user', 'api', 2, 'active', 'fixture', 'fixture', now()+interval '1 hour', now(), now());
INSERT INTO public."GitLabProjectProvisioning" (id, "userId", "workspaceId", "authorizationId", "authorizationRevision", "sourceBaseUrl", "projectId", username, phase, "accountId", "tokenId", "updatedAt") VALUES ('247f7ae7-4166-4244-9dcc-3306d1e77f76', 'scope-user', 'scope-workspace', 'b-auth', 2, '$other', '7654321', 'reviewrouter_247f7ae7416642449dcc3306d1e77f76', 'completed', '57', '88', now());
INSERT INTO public."GitLabProjectPublisherCredential" ("provisioningId", "accountId", "tokenId", ciphertext, "expiresAt") VALUES ('247f7ae7-4166-4244-9dcc-3306d1e77f76', '57', '88', 'synthetic-fixture-ciphertext', now()+interval '1 hour');
SQL
if database -c "INSERT INTO public.\"GitLabProjectProvisioning\" (id, \"userId\", \"workspaceId\", \"authorizationId\", \"authorizationRevision\", \"sourceBaseUrl\", \"projectId\", username, phase, \"updatedAt\") VALUES ('347f7ae7-4166-4244-9dcc-3306d1e77f76', 'scope-user', 'scope-workspace', 'b-auth', 2, '$other', '7654321', 'reviewrouter_347f7ae7416642449dcc3306d1e77f76', 'installing', now())" > /dev/null 2>&1; then
  fail "one instance accepted two publisher journals for a project"
fi
a_url=https://gitlab.com
scope_a=$(scalar "SELECT jsonb_set('$rotation_scope'::jsonb,'{authorizationRevision}','2') || '{\"fullName\":\"renamed/sub/project\"}'::jsonb")
scope_b=$(scalar "SELECT '$scope_a'::jsonb || jsonb_build_object('sourceBaseUrl','$other','repositoryConnectionId','b-repository','scmRepositoryIdentityId','b-identity','authorizationId','b-auth','fullName','b/project','installationId','b-installation','attemptId','247f7ae7-4166-4244-9dcc-3306d1e77f76')")
worker() { database -U reviewrouter_worker -qAt -c "$1"; }
locked() { worker "SELECT coalesce(string_agg(id, ','), '') FROM public.rr_gitlab_automation_lock('$1'::jsonb || '{\"purpose\":\"inventory\"}'::jsonb)"; }
phases() { scalar "SELECT string_agg(\"sourceBaseUrl\" || '=' || phase, ',' ORDER BY \"sourceBaseUrl\") FROM public.\"GitLabProjectProvisioning\" WHERE \"projectId\"='7654321'"; }
[ "$(database -U reviewrouter_api -qAt -c "SELECT repository_id FROM public.rr_gitlab_webhook_scope('7654321')")" = scope-repository ] &&
  [ "$(scalar "SELECT repository_id FROM public.rr_gitlab_webhook_scope('7654321','$a_url')")" = scope-repository ] &&
  [ "$(database -U reviewrouter_api -qAt -c "SELECT repository_id FROM public.rr_gitlab_webhook_scope('7654321','$other')")" = b-repository ] &&
  [ "$(scalar "SELECT state FROM public.rr_gitlab_webhook_scope('7654321','https://gitlab.third.example')")" = absent ] ||
  fail "webhook scope crossed GitLab instances"
[ "$(locked "$scope_a")" = scope-auth ] && [ "$(locked "$scope_b")" = b-auth ] ||
  fail "an instance could not lease its own grant"
for crossed in \
  "'$scope_b'::jsonb - 'sourceBaseUrl'" \
  "'$scope_b'::jsonb || '{\"sourceBaseUrl\":\"$a_url\"}'::jsonb" \
  "'$scope_a'::jsonb || '{\"sourceBaseUrl\":\"$other\"}'::jsonb" \
  "'$scope_a'::jsonb || '{\"authorizationId\":\"b-auth\"}'::jsonb" \
  "'$scope_b'::jsonb || '{\"authorizationId\":\"scope-auth\"}'::jsonb"; do
  [ "$(locked "$(scalar "SELECT $crossed")")" = '' ] || fail "a grant was leased across instances: $crossed"
done
[ "$(worker "SELECT string_agg(id, ',' ORDER BY id) FROM public.rr_gitlab_rotation_candidates('',10)")" = 'scope-repository' ] &&
  [ "$(scalar "SELECT string_agg(id, ',') FROM public.rr_gitlab_rotation_candidates('',10,'$other')")" = b-repository ] ||
  fail "rotation candidates did not keep the instances separate"
[ "$(worker "SELECT string_agg(id, ',') FROM public.rr_gitlab_rotation_candidates('',10,'$other')")" = b-repository ] ||
  fail "worker could not list the publishers of one instance"
[ "$(worker "SELECT string_agg(\"provisioningId\", ',') FROM public.rr_gitlab_rotation_read('$scope_b'::jsonb)")" = 247f7ae7-4166-4244-9dcc-3306d1e77f76 ] ||
  fail "rotation read crossed GitLab instances"
[ "$(worker "SELECT public.rr_gitlab_rotation_change('$scope_b'::jsonb - 'sourceBaseUrl','claim','$rotation_claim'::jsonb)")" = f ] &&
  [ "$(worker "SELECT public.rr_gitlab_rotation_change('$scope_b'::jsonb,'claim','$rotation_claim'::jsonb)")" = t ] &&
  [ "$(phases)" = "$other=rotation_create_pending,$a_url=completed" ] ||
  fail "rotation claim crossed GitLab instances: $(phases)"
database -c "UPDATE public.\"GitLabProjectProvisioning\" SET phase='completed', \"rotationAttemptId\"=NULL, \"webhookVerifiedAt\"=now(), \"webhookConfigDigest\"=repeat('a',64), \"webhookCreatePending\"=false WHERE id='247f7ae7-4166-4244-9dcc-3306d1e77f76'" > /dev/null
ready='{"webhookConfigDigest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}'
[ "$(worker "SELECT public.rr_gitlab_activation_publisher_ready('$scope_b'::jsonb || '$ready'::jsonb)")" = t ] &&
  [ "$(worker "SELECT public.rr_gitlab_activation_publisher_ready('$scope_a'::jsonb || '$ready'::jsonb)")" = f ] ||
  fail "a webhook receipt of one instance qualified the other"
# The GitLab.com identity rule never applies to ids reported by another instance.
database -c "INSERT INTO public.\"User\" (id, \"updatedAt\") VALUES ('identity-owner', now()); INSERT INTO public.\"UserExternalIdentity\" (id, \"userId\", provider, \"externalUserId\", login, \"updatedAt\") VALUES ('identity-1', 'identity-owner', 'gitlab', '987654', 'someone', now())" > /dev/null
[ "$(locked "$scope_a")" = '' ] && [ "$(locked "$scope_b")" = b-auth ] ||
  fail "GitLab.com identity check was applied to the wrong instance"
database -c "DELETE FROM public.\"UserExternalIdentity\" WHERE id='identity-1'" > /dev/null
[ "$(worker "SELECT public.rr_gitlab_project_suspend('$scope_b'::jsonb,NULL)")" = t ] &&
  [ "$(phases)" = "$other=suspended,$a_url=completed" ] ||
  fail "suspending one instance's project touched the other: $(phases)"
echo "ok - equal ids on two GitLab instances stay separate"
# OAuth client secrets of user instances: web only, even when an older release
# left broad or column grants behind.
database -c 'GRANT SELECT ON public."GitLabInstanceApp" TO reviewrouter_api; GRANT SELECT ("encryptedClientSecret") ON public."GitLabInstanceApp" TO reviewrouter_worker' > /dev/null
canonical_acl
web -c "INSERT INTO public.\"GitLabInstance\" (id, \"baseUrl\", \"createdByUserId\") VALUES ('instance-1', '$other', 'scope-user'); INSERT INTO public.\"GitLabInstanceApp\" (id, \"instanceId\", \"ownerUserId\", \"clientId\", \"encryptedClientSecret\", \"updatedAt\") VALUES ('app-1', 'instance-1', 'scope-user', 'client', 'synthetic-ciphertext', now()); UPDATE public.\"GitLabInstanceApp\" SET \"encryptedClientSecret\"='synthetic-replaced' WHERE id='app-1'" > /dev/null ||
  fail "web could not register a GitLab instance app"
for role in api worker comment_token_custody codex_effect_authority; do
  for statement in 'SELECT "encryptedClientSecret" FROM public."GitLabInstanceApp"' 'SELECT count(*) FROM public."GitLabInstanceApp"'; do
    if database -U "reviewrouter_$role" -c "$statement" > "$WORK/instance-app-$role.log" 2>&1; then
      fail "$role read GitLab instance apps"
    fi
    grep -q 'permission denied' "$WORK/instance-app-$role.log" || fail "$role failed for another reason"
  done
done
if web -c "INSERT INTO public.\"GitLabInstance\" (id, \"baseUrl\", \"createdByUserId\") VALUES ('instance-2', 'https://alt.gitlab.com', 'scope-user')" > /dev/null 2>&1; then
  fail "GitLab.com was registered as a user instance"
fi
# The worker gets one secret, and only the app of the grant it names.
database < "$GITLAB_AUTOMATION_CUSTODY_SQL" > "$WORK/worker-instance-grant.log" 2>&1 ||
  fail "worker custody grant did not converge after the canonical ACL"
database -c "UPDATE public.\"GitLabUserAuthorization\" SET \"instanceAppId\"='app-1' WHERE id='b-auth'" > /dev/null
[ "$(worker "SELECT * FROM public.rr_gitlab_worker_instance_urls()")" = "$other" ] &&
  [ "$(worker "SELECT \"appId\" || '|' || \"encryptedClientSecret\" FROM public.rr_gitlab_worker_instance_app('b-auth')")" = 'app-1|synthetic-replaced' ] &&
  [ "$(worker "SELECT count(*) FROM public.rr_gitlab_worker_instance_app('scope-auth')")" = 0 ] ||
  fail "worker instance routines are not bound to the grant"
# A token setup has no grant: its ID tokens must still be trusted by the API.
web -c "INSERT INTO public.\"GitLabInstance\" (id, \"baseUrl\", \"createdByUserId\") VALUES ('instance-basic', 'https://basic.acme.example', 'scope-user')" > /dev/null ||
  fail "web could not save an instance without an app"
[ "$(database -U reviewrouter_api -qAt -c "SELECT string_agg(url, ',') FROM public.rr_gitlab_api_instance_urls() AS url")" = "https://basic.acme.example,$other" ] &&
  [ "$(worker "SELECT * FROM public.rr_gitlab_worker_instance_urls()")" = "$other" ] ||
  fail "an instance without a grant is missing for the API or visible to worker sweeps"
[ "$(scalar "SELECT has_function_privilege('reviewrouter_api','public.rr_gitlab_worker_instance_app(text)','EXECUTE') OR has_function_privilege('reviewrouter_api','public.rr_gitlab_worker_instance_urls()','EXECUTE') OR has_function_privilege('reviewrouter_web','public.rr_gitlab_api_instance_urls()','EXECUTE') OR has_function_privilege('reviewrouter_worker','public.rr_gitlab_api_instance_urls()','EXECUTE')")" = f ] ||
  fail "API instance list access is wrong"
database -c "UPDATE public.\"GitLabUserAuthorization\" SET status='refreshing', \"refreshAttemptId\"='33333333-3333-4333-8333-333333333333', \"refreshDeadline\"=clock_timestamp()+interval '1 minute' WHERE id='b-auth'" > /dev/null
[ "$(worker "SELECT public.rr_gitlab_automation_release(id, revision, \"externalUserId\", '33333333-3333-4333-8333-333333333333') FROM (SELECT 'b-auth'::text AS id, $(scalar "SELECT revision FROM public.\"GitLabUserAuthorization\" WHERE id='b-auth'") AS revision, '$(scalar "SELECT \"externalUserId\" FROM public.\"GitLabUserAuthorization\" WHERE id='b-auth'")'::text AS \"externalUserId\") g")" = t ] &&
  [ "$(scalar "SELECT status || '|' || (\"encryptedRefreshToken\" IS NOT NULL) FROM public.\"GitLabUserAuthorization\" WHERE id='b-auth'")" = 'active|true' ] ||
  fail "an unsent refresh did not keep the grant"
echo "ok - only web reads GitLab instance app secrets"
# New onboarding state is writable only by web, without granting deletion or
# exposing registration recovery state to the API and worker LOGIN roles.
web > "$WORK/registration-attempt-web.log" 2>&1 <<'SQL' || fail "web registration attempt access failed"
INSERT INTO public."GitLabInstanceRegistrationAttempt"
  (id, "instanceId", "ownerUserId", "externalUserId", status, "updatedAt")
VALUES ('registration-role-test', 'instance-basic', 'scope-user', '987654', 'reserved', now());
UPDATE public."GitLabInstanceRegistrationAttempt"
SET status = 'unknown', "recoveredClientId" = 'synthetic-recovered-client'
WHERE id = 'registration-role-test';
SQL
[ "$(web -qAt -c "SELECT status || '|' || \"recoveredClientId\" FROM public.\"GitLabInstanceRegistrationAttempt\" WHERE id='registration-role-test'")" = 'unknown|synthetic-recovered-client' ] ||
  fail "web could not read its registration recovery state"
expect_error registration_web_delete reviewrouter_web 42501 'permission denied for table GitLabInstanceRegistrationAttempt' \
  'DELETE FROM public."GitLabInstanceRegistrationAttempt" WHERE id='\''registration-role-test'\'''
for role in reviewrouter_api reviewrouter_worker; do
  expect_error "registration_${role}_read" "$role" 42501 'permission denied for table GitLabInstanceRegistrationAttempt' \
    'SELECT id FROM public."GitLabInstanceRegistrationAttempt"'
done
echo "ok - only web inserts, reads and updates registration recovery state"
# Exercise the bounded projection through the actual web LOGIN. A repository
# from another workspace must not be returned even when its exact ID is known.
[ "$(web -qAt -c "SELECT count(*) FROM public.rr_gitlab_review_evidence('scope-workspace', ARRAY['scope-repository'])")" = 1 ] ||
  fail "web could not read evidence for its bound repository"
[ "$(web -qAt -c "SELECT count(*) FROM public.rr_gitlab_review_evidence('other-workspace', ARRAY['scope-repository'])")" = 0 ] ||
  fail "evidence projection returned a repository from another workspace"
for role in reviewrouter_api reviewrouter_worker; do
  expect_error "evidence_${role}_execute" "$role" 42501 'permission denied for function rr_gitlab_review_evidence' \
    "SELECT * FROM public.rr_gitlab_review_evidence('scope-workspace', ARRAY['scope-repository'])"
done
expect_error evidence_web_raw_execution reviewrouter_web 42501 'permission denied for table ReviewExecutionV2' \
  'SELECT "executionId" FROM public."ReviewExecutionV2"'
echo "ok - web evidence is bounded by workspace without raw execution access"
echo "PASS - web GitLab inventory routine contract ($WORK)"
