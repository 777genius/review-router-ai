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
branch=${CI_DEFAULT_BRANCH:-}
case "$iid" in ''|0*|*[!0-9]*) fail ;; esac
case "$head" in *[!0-9a-f]*|'') fail ;; esac
[ "${#head}" -eq 40 ] || fail
case "$branch" in ''|-*) fail ;; esac
git check-ref-format --branch "$branch" >/dev/null 2>&1 || fail

# GitLab Runner's origin authenticates with the job token. Suppress provider
# diagnostics because a remote URL can contain that credential.
git fetch --quiet --no-tags --no-recurse-submodules origin \
  "+refs/heads/$branch:refs/remotes/origin/$branch" \
  "+refs/merge-requests/$iid/head:refs/remotes/reviewrouter/mr-head" \
  >/dev/null 2>&1 || fail
actual=$(git rev-parse --verify 'refs/remotes/reviewrouter/mr-head^{commit}' 2>/dev/null) || fail
[ "$actual" = "$head" ] || fail
