#!/bin/bash
# Gates for the current uncommitted phase-3b step.
set -u
cd /Users/belief/.codex/worktrees/frontend-feature-slices/review-router
F="$1"
LOG=tmp/phase3b/logs/$F
mkdir -p $LOG
{ git diff --name-only; git diff --name-only --cached; git ls-files --others --exclude-standard; } | grep -vE '^tmp/' | sort -u > $LOG/changed-all.txt
grep -E '\.(ts|tsx|json|mjs|md|yaml|yml)$' $LOG/changed-all.txt | while read f; do [ -f "$f" ] && echo "$f"; done > $LOG/changed.txt
xargs pnpm exec prettier --write < $LOG/changed.txt > $LOG/prettier.log 2>&1 || { echo "prettier failed"; tail -5 $LOG/prettier.log; exit 1; }
pnpm --filter @reviewrouter/web typecheck > $LOG/tc.log 2>&1 || { echo "typecheck failed"; grep "error TS" $LOG/tc.log | head -30; exit 1; }
echo "typecheck ok"
node scripts/web-feature-slices/check.ts --mode=ratchet --write-baseline > $LOG/arch-write.log 2>&1 || { echo "ratchet write failed"; head -40 $LOG/arch-write.log; exit 1; }
pnpm architecture:web > $LOG/arch.log 2>&1 || { echo "arch failed"; head -40 $LOG/arch.log; exit 1; }
tail -1 $LOG/arch.log
node scripts/web-feature-slices/check.ts --strict > $LOG/strict.txt 2>&1
grep -oE '^\[[a-z/-]+\]' $LOG/strict.txt | sort | uniq -c | tr '\n' ' '; echo
pnpm lint > $LOG/lint.log 2>&1 || { echo "lint failed"; grep -B2 -E " error " $LOG/lint.log | head -30; exit 1; }
echo "lint ok"
pnpm metadata:typecheck > $LOG/metadata-tc.log 2>&1; echo "metadata:typecheck exit $?"
grep -E '\.(ts|tsx)$' $LOG/changed.txt | grep -E '^(apps/web|scripts|packages)' > $LOG/related.txt
{ cat $LOG/related.txt | xargs pnpm exec vitest related --run --passWithNoTests; } > $LOG/vitest.log 2>&1
echo "vitest related exit $?"; grep -E "Test Files|Tests |FAIL" $LOG/vitest.log | head -20
xargs pnpm exec vitest run < tmp/phase3b/source-reading-tests.txt > $LOG/vitest-src.log 2>&1
echo "vitest source-reading exit $?"; grep -E "Test Files|Tests " $LOG/vitest-src.log | head -3
grep -E "^ FAIL " $LOG/vitest-src.log | awk '{print $2}' | sort -u | comm -23 - tmp/phase3b/env-failing-tests.txt > $LOG/src-new-fail.txt
echo "source-reading failures outside env-failing list: $(wc -l < $LOG/src-new-fail.txt)"; head $LOG/src-new-fail.txt
timeout 300 node tmp/codemod/check-refs.mjs > $LOG/refs.log 2>&1; echo "check-refs exit $?"; tail -3 $LOG/refs.log
