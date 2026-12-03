# Scratch tooling for the web feature-slices refactor (PR #1055)

These files were gitignored scratch in the author's worktree (`tmp/`). They are published on this separate branch only so that someone without access to that machine can reuse them. They are NOT part of the PR and must not be merged into the refactor branch.

Copy them into `tmp/` of your checkout of `refactor/frontend-feature-slices` (`git checkout origin/refactor/frontend-feature-slices-handoff-tools -- tmp`, then `git reset tmp` so they stay untracked; `tmp/` is gitignored there anyway).

- `tmp/route-list-phase1.txt` - the 78 route/path pairs `next build` must keep printing (gate for every phase).
- `tmp/web-map/` - oxc import graph, classification and feature-map scripts used to build `apps/web/architecture/feature-map.json`.
- `tmp/codemod/` - the phase 1 mover and path/literal checks (`check-refs`, filter equivalence allowlist).
- `tmp/phase1b-*`, `tmp/phase2a|2b`, `tmp/phase3a|3b` - verifiers and codemods of earlier phases (pure-move verifier, surface planner, cycle simulation `sim.ts`, `source-reading-tests.txt`, `env-failing-tests.txt`).
- `tmp/phase4a/` - declaration mover (`move.mjs`), identical-declarations verifier (`verify.mjs`), gate script, `ledger.txt` (what was done per file). Large snapshot/backup folders were left out.

Scripts assume the repo root as cwd and reference absolute paths of the original worktree in places; adjust paths if needed.
