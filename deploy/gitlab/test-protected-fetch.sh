#!/bin/sh
set -eu

test_dir=$(mktemp -d)
trap 'rm -rf "$test_dir"' EXIT HUP INT TERM
script=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)/reviewrouter-gitlab-fetch-merge-request.sh
git init -q --bare "$test_dir/origin.git"
git init -q "$test_dir/source"
git -C "$test_dir/source" config user.name iliya
git -C "$test_dir/source" config user.email iliyazelenkog@gmail.com
git -C "$test_dir/source" checkout -q -b main
printf '%s\n' base > "$test_dir/source/file.txt"
git -C "$test_dir/source" add file.txt
git -C "$test_dir/source" commit -q -m base
git -C "$test_dir/source" remote add origin "$test_dir/origin.git"
git -C "$test_dir/source" push -q origin main
printf '%s\n' change >> "$test_dir/source/file.txt"
git -C "$test_dir/source" commit -q -am change
head_sha=$(git -C "$test_dir/source" rev-parse HEAD)
git -C "$test_dir/source" push -q origin HEAD:refs/merge-requests/5/head
git --git-dir="$test_dir/origin.git" symbolic-ref HEAD refs/heads/main
git clone -q "$test_dir/origin.git" "$test_dir/job"
cd "$test_dir/job"
original=$(git rev-parse HEAD)

export CI_PIPELINE_SOURCE=api CI_COMMIT_REF_PROTECTED=true CI_DEFAULT_BRANCH=main
export REVIEWROUTER_REQUEST_ID=147f7ae7-4166-4244-9dcc-3306d1e77f76
export REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID=5 REVIEWROUTER_HEAD_SHA="$head_sha"
sh "$script"
[ "$(git rev-parse HEAD)" = "$original" ]
[ "$(git rev-parse refs/remotes/reviewrouter/mr-head)" = "$head_sha" ]
[ "$(git diff --name-only origin/main "$head_sha")" = file.txt ]

if REVIEWROUTER_HEAD_SHA=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa sh "$script" 2>/dev/null; then exit 1; fi
if CI_COMMIT_REF_PROTECTED=false sh "$script" 2>/dev/null; then exit 1; fi
if CI_PIPELINE_SOURCE=merge_request_event sh "$script" 2>/dev/null; then exit 1; fi
if REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID=../main sh "$script" 2>/dev/null; then exit 1; fi
if CI_DEFAULT_BRANCH=../main sh "$script" 2>/dev/null; then exit 1; fi
printf '%s\n' 'protected GitLab review fetch tests passed'
