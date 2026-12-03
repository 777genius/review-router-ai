#!/usr/bin/env bash
# usage: tmp/phase2b/gate.sh <tag> <vitest paths...>
set -uo pipefail
cd "$(dirname "$0")/../.."
tag="$1"; shift
out=tmp/phase2b/out; mkdir -p $out
fail() { echo "GATE FAILED: $1"; exit 1; }
changed=$( (git diff --name-only --diff-filter=AMR HEAD; git ls-files --others --exclude-standard) | sort -u | grep -Ev '\.(woff2|png|ico|webp|svg|txt)$' || true)
[ -n "$changed" ] && { echo "$changed" | xargs pnpm exec prettier --write --log-level warn || fail prettier; }
start=$SECONDS
pnpm --filter @reviewrouter/web typecheck > $out/tc-$tag.log 2>&1 || { tail -30 $out/tc-$tag.log; fail typecheck; }
echo "typecheck ok ($((SECONDS-start))s)"; start=$SECONDS
pnpm architecture:web > $out/arch-$tag.log 2>&1 || { tail -30 $out/arch-$tag.log; fail architecture:web; }
echo "architecture:web ok ($((SECONDS-start))s)"; start=$SECONDS
if [ "$#" -gt 0 ]; then
  pnpm exec vitest run "$@" > $out/vt-$tag.log 2>&1 || { grep -E 'FAIL|✗|×|Error' $out/vt-$tag.log | head -40; tail -15 $out/vt-$tag.log; fail vitest; }
  grep -E 'Test Files|Tests ' $out/vt-$tag.log; echo "vitest ok ($((SECONDS-start))s)"; start=$SECONDS
fi
pnpm lint > $out/lint-$tag.log 2>&1 || { tail -40 $out/lint-$tag.log; fail lint; }
echo "lint ok ($((SECONDS-start))s)"
echo "$changed" | xargs pnpm exec prettier --check --log-level warn > $out/fmt-$tag.log 2>&1 || { cat $out/fmt-$tag.log; fail format; }
echo "GATE OK $tag"
