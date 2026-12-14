#!/bin/sh
# Fetch the MR as data while retaining the protected branch checkout. Never
# run a script or check out files from the MR in the credential-bearing job.
set -eu

fail() {
  printf '%s\n' "gitlab_protected_review_fetch_failed" >&2
  exit 1
}

[ "${CI_PIPELINE_SOURCE:-}" = api ] || fail
[ "${CI_COMMIT_REF_PROTECTED:-}" = true ] || fail
[ -n "${REVIEWROUTER_REQUEST_ID:-}" ] || fail
iid=${REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID:-}
head=${REVIEWROUTER_HEAD_SHA:-}
encoded_branch=${REVIEWROUTER_TARGET_BRANCH_B64:-}
target_sha=${REVIEWROUTER_TARGET_SHA:-}
merge_base=${REVIEWROUTER_MERGE_BASE_SHA:-}
case "$iid" in ''|0*|*[!0-9]*) fail ;; esac
case "$head" in *[!0-9a-f]*|'') fail ;; esac
[ "${#head}" -eq 40 ] || fail
case "$target_sha" in *[!0-9a-f]*|'') fail ;; esac
[ "${#target_sha}" -eq 40 ] || fail
case "$merge_base" in *[!0-9a-f]*|'') fail ;; esac
[ "${#merge_base}" -eq 40 ] || fail
case "$encoded_branch" in ''|*[!A-Za-z0-9_-]*) fail ;; esac
branch=$(node -e '
  const s = process.argv[1], bytes = Buffer.from(s, "base64url");
  if (!bytes.length || bytes.length > 1024 || bytes.toString("base64url") !== s) process.exit(1);
  let name; try { name = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { process.exit(1); }
  if (/[\u0000-\u0020\u007f]/u.test(name)) process.exit(1);
  process.stdout.write(name);
' "$encoded_branch") || fail
case "$branch" in ''|-*) fail ;; esac
git check-ref-format --branch "$branch" >/dev/null 2>&1 || fail

# GitLab Runner's origin authenticates with the job token. Suppress provider
# diagnostics because a remote URL can contain that credential.
git fetch --quiet --no-tags --no-recurse-submodules origin \
  "+refs/heads/$branch:refs/remotes/reviewrouter/target" \
  "+refs/merge-requests/$iid/head:refs/remotes/reviewrouter/mr-head" \
  >/dev/null 2>&1 || fail
actual=$(git rev-parse --verify 'refs/remotes/reviewrouter/mr-head^{commit}' 2>/dev/null) || fail
[ "$actual" = "$head" ] || fail
actual_target=$(git rev-parse --verify 'refs/remotes/reviewrouter/target^{commit}' 2>/dev/null) || fail
[ "$actual_target" = "$target_sha" ] || fail
actual_merge_base=$(git merge-base "$actual_target" "$actual" 2>/dev/null) || fail
[ "$actual_merge_base" = "$merge_base" ] || fail
