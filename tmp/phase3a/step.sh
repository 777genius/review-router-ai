#!/bin/bash
# One phase-3a step for a recipient feature: codemod, then the gates.
set -u
cd /Users/belief/.codex/worktrees/frontend-feature-slices/review-router
F="$1"
LOG=tmp/phase3a/logs/$F
mkdir -p $LOG
node tmp/phase3a/codemod.ts --features=$F > $LOG/codemod.log 2>&1 || { echo "codemod failed"; tail -5 $LOG/codemod.log; exit 1; }
grep -E "^(NOTE|WARN)" $LOG/codemod.log
tail -2 $LOG/codemod.log
bash tmp/phase3a/gate.sh "$F"
