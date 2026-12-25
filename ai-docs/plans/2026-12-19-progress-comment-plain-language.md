# Plan: plain-language GitHub progress comment

Status: implemented in the same PR as this plan. Not deployed. Deployment record: [2026-12-19-progress-comment-plain-language](../deployments/2026-12-19-progress-comment-plain-language.md).

## Goal

The hosted GitHub progress comment is read by everyone on the pull request, not only by operators. It must show live progress in words anyone understands, get out of the way when the review is done, and explain unusual endings plainly. Counts and timestamps for tools stay available, but hidden.

## Owner requirements

1. Broad audience, no technical details: no "Files not assigned to any part", "Files skipped (unavailable or excluded)", "Parts not needed", UTC times, "How progress is measured", "Updates are best effort".
2. It is a progress message: while the review runs, the same comment is edited in place and shows a progress bar.
3. When the review is done, do not write "review finished, N files reviewed": the result already lives in the summary and inline comments. Edit the existing comment into one short line. Do not delete it and do not post a new one. Superseded on 2026-12-20 by the owner: a finished review now removes the progress comment, see [progress comment removal](../deployments/2026-12-20-progress-comment-removal.md).
4. Unusual endings (incomplete, failed, cancelled, replaced, waiting for a runner, not started) stay visible and are explained simply. Since 2026-12-20 the incomplete ending is carried by the review summary and failed/cancelled endings by a separate outcome notice; waiting for a runner and not started are unchanged. A skipped-file count appears only when it is above zero, as one sentence.

## Verified facts

- One formatter builds the text: `formatGithubProgressComment`, `formatGithubProgressWaitingForRunnerComment`, `formatGithubProgressNotStartedComment` in `packages/features/review-progress/src/formatters/github-progress-comment.ts`.
- Callers: `apps/worker/src/review-progress-publisher.ts` (live progress) and `apps/worker/src/review-v2-start-notice-publisher.ts` (plan 88 notices). Both write through `ReviewProgressGitHubGateway.upsert`, which finds the comment by `<!-- review-router-live-progress -->` and PATCHes it in place (`apps/worker/src/review-progress-github-gateway.ts`, `review-progress-github-input-policy.ts` moves the marker to the end of the body). Terminal snapshots go through the same upsert, so editing the comment into its final line already works; no delete path is needed (the only DELETE is duplicate cleanup).
- The comment is found and bound by markers only: `githubProgressCommentMarker` and the source identity marker (`<!-- review-router-live-progress-source run-id=... run-attempt=... -->`). No production code reads the visible text. `hasUnclassifiedMarker` and the gateway match on the main marker string.
- Text was parsed in two non-production places: `scripts/run-hosted-live-progress-canary.mjs` read `**Phase:**`, `Progress: N of M parts reviewed`, `Files fully reviewed`, `Files not assigned to any part`, `Files skipped ...` and `Parts that could not be finished` to decide terminal state and final coverage; `scripts/review-action-v2-production-e2e/review-action-v2-production.e2e.test.ts` asserted the same lines. Removing the lines would have silently broken the canary (it would throw `comment_metric_missing` or never see a terminal phase).
- The bar showed only with two or more required parts (`partsProgressLines`), so most hosted reviews (one part) had no bar.
- `ProgressSnapshot` (`packages/features/review-progress/src/domain/review-progress.ts`) has `phase`, `terminal`, `counts`, `fileCoverage`, `startedAt`, `updatedAt`, `requiredCoverageComplete`; nothing new is needed.
- GitLab: the runtime image (`777genius/review-router`, `src/codex-oauth/ci-review-progress.ts`) has its own CI progress formatter with the same marker string. It does not import this package and is out of scope. No GitLab code in this repository uses the formatter (grep over `apps`, `packages`, `scripts`).

## Design

The comment keeps its markers first, adds one hidden state line, then the visible text.

Hidden state line (for tools, never shown): `<!-- review-router-live-progress-state phase=<phase> terminal=<terminal> parts=<done>/<total> unfinished=<n> retrying=<n> recovered=<n> [files=<covered>/<total> unassigned=<n> excluded=<n>] -->`. The numbers keep the meaning the old visible lines had (a covered review counts only the parts it needed, plans 67 and 69). Values are enums and integers only, so no user data and no marker injection. The canary and the e2e test read this line instead of prose.

Bar while running. It follows the steps, not time: Getting ready 10%, Reviewing the changes 20-70% (20 + 50 x settled required parts / required parts; accepted, exhausted and cancelled count as settled so the bar never waits for a part that will not run), Putting the findings together 80%, Posting the results 90%. It shows for single-part reviews too. It is not labelled as an estimate and has no footnote; one part can hold the bar on 20% for a while, and the step name says what is happening.

| State                | Text (after the markers)                                                                                                                                                                                                                                                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| preparing            | **ReviewRouter is reviewing this pull request** / `` `[■□□□□□□□□□]` 10% - Getting ready `` / This comment updates by itself while the review runs.                                                                                                                                                                                  |
| reviewing            | same, `20-70% - Reviewing the changes`                                                                                                                                                                                                                                                                                              |
| assembling           | same, `80% - Putting the findings together`                                                                                                                                                                                                                                                                                         |
| publishing           | same, `90% - Posting the results`                                                                                                                                                                                                                                                                                                   |
| complete             | **ReviewRouter:** Review finished. See the review summary and any comments on the code.                                                                                                                                                                                                                                             |
| complete_with_gaps   | **ReviewRouter: the review is not complete** / Part of the review could not be finished or checked, so some changes may have no comments. The review summary explains what is missing. / [N changed files were not part of this review. only if N > 0] / To try again, push a new commit or re-run the ReviewRouter check.          |
| failed               | **ReviewRouter: the review failed** / Something went wrong and the review could not finish. / To try again, ...                                                                                                                                                                                                                     |
| cancelled            | **ReviewRouter: the review was cancelled** / The review was stopped before it finished. / To try again, ...                                                                                                                                                                                                                         |
| superseded           | **ReviewRouter: this review was replaced** / A newer review of this pull request took its place, so there is nothing to do here.                                                                                                                                                                                                    |
| waiting for a runner | **ReviewRouter is waiting to start** / The review of commit `abc123def456` is waiting for GitHub Actions to give it a runner. It starts by itself as soon as one is free. If it has not started within about 90 minutes of being requested, it will not run, and this comment will say so.                                          |
| not started          | **ReviewRouter: the review did not start** / The review of commit `abc123def456` did not start because GitHub Actions did not give the review job a runner within N minutes (or: the review job did not reach ReviewRouter within N minutes). / To try again, push a new commit or re-run the ReviewRouter run (a link to the run). |

"N changed files were not part of this review" = files not assigned to any part plus files excluded or unavailable, from `fileCoverage`. Excluded files can be left out on purpose, so the sentence does not call them skipped or failed. Plain English as before; translation is out of scope.

Choices against the first sketch:

- No duration on the final line. The terminal snapshot time is `execution.updatedAt`, which can lag the real finish (terminal promotion runs after the summary, and backlog rows can be promoted much later), so a duration could be wrong. The final line stays without numbers, as requested.
- The waiting notice used absolute UTC start and end times so stale text was self-evident (plan 88). It now states the window length; the not-started notice always replaces it when the window closes, so staleness stays covered.
- "See the review summary and any comments on the code" instead of "Comments are in the code": a review without findings has no inline comments.

## Not changed

- Markers `<!-- review-router-live-progress -->` and the source identity marker, their format and parser.
- Cadence (`progress-comment-cadence.ts`), claim fences, installation budget, gateway, store, schema, settings, kill switch. No feature flag.
- GitLab and the runtime CI progress text.

## Risks

- Old-format comments already on open PRs keep their old text until their next review rewrites them. The canary parses every marker comment on the PR while it triggers and polls (`ownedMarkerComments`), so an old-format comment from before this change must parse there without a state line; every update it records for the rerun must carry the state line, otherwise it fails with `hosted_progress_canary_comment_metric_missing`.
- Fewer visible changes per edit: the old body changed on every snapshot because of "Last update". The hidden state line still changes with every count, so same-phase edits continue to happen as before; nothing relies on the body differing.
- A run that ends without a terminal snapshot still shows the last running step (existing behaviour, plan 87); without "Last update" a stale comment is a bit less obvious. Accepted by the owner's "no times" requirement.
- The bar rests at 20% for single-part reviews during the whole review step. The step name explains it; finer signals would need new liveness data (staleness investigation plan, 2026-12-05), out of scope.

## Tests

Formatter unit tests only for what matters: exact running text, the step bar values, the one-line complete ending without digits, every unusual ending, the skipped-file sentence only above zero, no removed technical text in any state, markers kept and the hidden state line with covered and uncovered counts. Updated consumers: start-notice publisher test, hosted canary test (parses real formatter output, rejects a malformed state line, old-format baseline), production e2e assertions.

## Rollback

Revert the PR and redeploy the worker. No data, schema or configuration change; comments rewritten in the new format return to the old format on their next update.

## Size

About 150-250 production lines and 250-350 test and doc lines.
