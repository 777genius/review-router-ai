#!/usr/bin/env bash
# Per-commit gate for a staged move. usage: tmp/codemod/gate.sh [--allow=a,b] [--skip-tests]
set -uo pipefail
cd "$(dirname "$0")/../.."
LOG=tmp/codemod/out/gate.log
: > "$LOG"
allow=""
skip_tests=0
for a in "$@"; do
  case "$a" in
    --allow=*) allow="$a" ;;
    --skip-tests) skip_tests=1 ;;
  esac
done
fail() { echo "GATE FAILED: $1" | tee -a "$LOG"; exit 1; }

git add -A apps/web scripts spikes packages .github architecture docs ai-docs eslint.config.mjs package.json NOTICE services 2>/dev/null
changed=$(git diff --cached --name-only --diff-filter=AMR)
fmt=$(echo "$changed" | grep -Ev '\.(woff2|png|ico|webp|svg|txt)$|(^|/)NOTICE$' || true)
if [ -n "$fmt" ]; then
  echo "$fmt" | xargs pnpm exec prettier --write --log-level warn >>"$LOG" 2>&1 || fail "prettier"
  git add -A $(echo "$changed") 2>/dev/null
fi
echo "== ceilings (import-wrap only)" | tee -a "$LOG"
node tmp/codemod/fix-ceilings.mjs --apply 2>&1 | tee -a "$LOG" | tail -8
[ "${PIPESTATUS[0]}" = 0 ] || fail "ceilings"
git add eslint.config.mjs
# allow eslint.config.mjs only when every changed line is a ceiling entry (keys follow the map, values proven above)
if ! git diff --cached --quiet HEAD -- eslint.config.mjs; then
  other=$(git diff --cached -U0 HEAD -- eslint.config.mjs | grep -E '^[-+][^-+]' | grep -Ev '^[-+]  "apps/web/[^"]+": [0-9]+,$' || true)
  if [ -z "$other" ] && ! echo "$allow" | grep -q 'eslint.config.mjs'; then
    if [ -n "$allow" ]; then allow="$allow,eslint.config.mjs"; else allow="--allow=eslint.config.mjs"; fi
  fi
fi
tree=$(git write-tree)
echo "== verify (d) clean move HEAD..$tree" | tee -a "$LOG"
node tmp/codemod/verify-move.mjs HEAD "$tree" $allow 2>&1 | tee -a "$LOG" | tail -25
[ "${PIPESTATUS[0]}" = 0 ] || fail "verify-move"
echo "== refs (e)(f)(c)" | tee -a "$LOG"
node tmp/codemod/check-refs.mjs 2>&1 | tee -a "$LOG" | tail -15
[ "${PIPESTATUS[0]}" = 0 ] || fail "check-refs"
echo "== path filters (e)" | tee -a "$LOG"
node tmp/codemod/filter-equivalence.mjs fc6240ab7 "$tree" 2>&1 | tee -a "$LOG" | grep -Ev '^ok ' | tail -20
[ "${PIPESTATUS[0]}" = 0 ] || fail "filter-equivalence"
echo "== typecheck (a)" | tee -a "$LOG"
pnpm --filter @reviewrouter/web typecheck >>"$LOG" 2>&1 || { tail -30 "$LOG"; fail "typecheck"; }
for tc in scripts/tsconfig/tsconfig.provider-subscriptions-extension.json scripts/tsconfig/tsconfig.spikes.json scripts/tsconfig/tsconfig.account-metadata.json; do
  node scripts/local-checks/compiler-cli.ts --native --noEmit -p "$tc" >>"$LOG" 2>&1 || { tail -30 "$LOG"; fail "typecheck $tc"; }
done
pnpm -s history:architecture >>"$LOG" 2>&1 || { tail -20 "$LOG"; fail "history:architecture"; }
pnpm -s metadata:architecture >>"$LOG" 2>&1 || { tail -20 "$LOG"; fail "metadata:architecture"; }
echo "== lint (b)" | tee -a "$LOG"
pnpm -s lint >>"$LOG" 2>&1 || { tail -30 "$LOG"; fail "lint"; }
pnpm exec prettier --check $(git diff --cached --name-only --diff-filter=AMR | grep -Ev '\.(woff2|png|ico|webp|svg|txt)$|(^|/)NOTICE$') >>"$LOG" 2>&1 || { tail -20 "$LOG"; fail "format"; }
echo "== architecture + foundation" | tee -a "$LOG"
node scripts/check-architecture-boundaries.mjs >>"$LOG" 2>&1 || { tail -20 "$LOG"; fail "architecture-boundaries"; }
pnpm -s foundation:check >tmp/codemod/out/foundation.log 2>&1 || { grep -E 'ERROR|error' tmp/codemod/out/foundation.log | head -20; fail "foundation:check"; }
if [ "$skip_tests" = 0 ]; then
  tests=$(git diff --cached --name-only --diff-filter=AMR | grep -E '\.(ts|tsx|mts)$' | grep -E '^(apps|packages|scripts|spikes)/' || true)
  if [ -n "$tests" ]; then
    echo "== vitest related (c): $(echo "$tests" | wc -l | tr -d ' ') changed files" | tee -a "$LOG"
    pnpm exec vitest related --run $tests >tmp/codemod/out/vitest.log 2>&1
    rc=$?
    grep -E 'Test Files|Tests ' tmp/codemod/out/vitest.log | tee -a "$LOG"
    [ $rc = 0 ] || { grep -E 'FAIL|✗|×' tmp/codemod/out/vitest.log | head -30; fail "vitest"; }
  fi
fi
echo "GATE OK" | tee -a "$LOG"
