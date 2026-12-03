#!/usr/bin/env bash
# usage: tmp/phase2b/specs.sh <feature...>  -> one route=handler spec per line
cd "$(dirname "$0")/../.."
for feature in "$@"; do
  grep -v '^#' tmp/phase2b/spec.txt | while read -r f r t; do
    [ "$f" = "$feature" ] && echo "apps/web/app/$r/route.ts=apps/web/src/features/$f/adapters/inbound-http/$t.ts"
  done
done
