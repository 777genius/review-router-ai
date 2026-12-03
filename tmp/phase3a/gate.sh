#!/bin/bash
# Gates for the current uncommitted phase-3a step: format, typecheck, ratchet, lint, related vitest, path literals.
set -u
cd /Users/belief/.codex/worktrees/frontend-feature-slices/review-router
F="$1"
LOG=tmp/phase3a/logs/$F
mkdir -p $LOG
{ git diff --name-only; git ls-files --others --exclude-standard; } | grep -E '\.(ts|tsx|json|mjs)$' | sort -u > $LOG/changed.txt
xargs pnpm exec prettier --write < $LOG/changed.txt > $LOG/prettier.log 2>&1 || { echo "prettier failed"; exit 1; }
pnpm --filter @reviewrouter/web typecheck > $LOG/tc.log 2>&1 || { echo "typecheck failed"; grep "error TS" $LOG/tc.log | head -20; exit 1; }
echo "typecheck ok"
node scripts/web-feature-slices/check.ts --mode=ratchet --write-baseline > $LOG/arch-write.log 2>&1 || { echo "ratchet write failed"; head -30 $LOG/arch-write.log; exit 1; }
pnpm architecture:web > $LOG/arch.log 2>&1 || { echo "arch failed"; head -30 $LOG/arch.log; exit 1; }
tail -1 $LOG/arch.log
node scripts/web-feature-slices/check.ts --strict > $LOG/strict.txt 2>&1
grep -oE '^\[[a-z/-]+\]' $LOG/strict.txt | sort | uniq -c | tr '\n' ' '; echo
pnpm lint > $LOG/lint.log 2>&1 || { echo "lint failed"; grep -E "error|warning" $LOG/lint.log | head -20; exit 1; }
echo "lint ok"
grep -E '\.(ts|tsx)$' $LOG/changed.txt | grep '^apps/web' > $LOG/related.txt
xargs pnpm exec vitest related --run < $LOG/related.txt > $LOG/vitest.log 2>&1
echo "vitest exit $?"; grep -E "Test Files|Tests |FAIL" $LOG/vitest.log | head -20
timeout 300 node tmp/codemod/check-refs.mjs > $LOG/refs.log 2>&1
grep -E "^\(e\)|^\(f\)|^\(c\)" $LOG/refs.log
node tmp/phase3a/verify-surfaces.ts > $LOG/verify.log 2>&1; echo "verify-surfaces exit $?"; tail -3 $LOG/verify.log
pnpm metadata:typecheck > $LOG/metadata-tc.log 2>&1; echo "metadata:typecheck exit $?"
pnpm exec vitest run apps/web/src/composition apps/web/app > $LOG/vitest-app.log 2>&1; echo "vitest app+composition exit $?"; grep -E "Test Files|Tests |FAIL" $LOG/vitest-app.log | head -5
