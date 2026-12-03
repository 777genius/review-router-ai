#!/usr/bin/env bash
# usage: tmp/phase2b/mutate.sh <file> <perl-subst> <test...>   -> expects the tests to FAIL under the mutation, then restores the file
set -uo pipefail
cd "$(dirname "$0")/../.."
file="$1"; subst="$2"; shift 2
mkdir -p tmp/phase2b/mut
backup="tmp/phase2b/mut/$(echo "$file" | tr '/' '_')"
cp "$file" "$backup"; before=$(shasum -a 256 "$file" | cut -d' ' -f1)
perl -0pi -e "$subst" "$file"
if cmp -s "$file" "$backup"; then echo "MUTATION DID NOT APPLY: $subst"; exit 2; fi
pnpm exec vitest run "$@" > tmp/phase2b/mut/last.log 2>&1; rc=$?
cp "$backup" "$file"; after=$(shasum -a 256 "$file" | cut -d' ' -f1)
[ "$before" = "$after" ] || { echo "RESTORE MISMATCH $file"; exit 3; }
if [ $rc -ne 0 ]; then echo "KILLED ($(grep -cE '^ +(×|✗)|FAIL ' tmp/phase2b/mut/last.log) failing lines): $file :: $subst"; else echo "SURVIVED: $file :: $subst"; exit 1; fi
