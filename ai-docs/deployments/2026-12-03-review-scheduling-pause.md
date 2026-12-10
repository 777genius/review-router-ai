# Workspace and repository review pause

Status: source implemented and merged; final PR CI and Identity qualification
passed. Production deployed 2026-12-10 (see the end of this file); staging pending.

Last updated: `2026-12-06`.

## Scope

Dashboard owners/admins can pause the workspace; repository configuration
managers can pause an individual repository. Workspace pause overrides the local
setting without rewriting it. Neither setting changes repository selection,
provider policy, installed workflows or emergency mutation authority.

New automatic requests processed while paused are ignored; new manual requests receive
`409 reviews_paused`. Existing undispatched intents remain queued until resumed, subject to normal current-revision checks.
First workflow submission and first run authorization recheck the setting under
a transaction-scoped shared scheduling guard. Pause writes take its exclusive
counterpart and commit the setting with its audit event. Already admitted
authorizations, replay, renewal, publication, close and reconciliation continue.
An external workflow submission committed before pause may still reach GitHub;
it cannot obtain a new review authorization after pause commits.

## Rollout

1. Qualify the change with PostgreSQL concurrency/tenant regressions, existing
   affected tests, lint, typecheck, architecture and exact-head CI.
2. Apply additive migration `000173_review_scheduling_pause` before new code.
   Its isolated policy table defaults to unpaused. In one transaction the
   migration seeds existing workspaces and installs a fixed, owner-controlled
   workspace-insert trigger to seed future workspaces. PUBLIC cannot execute
   that trigger function directly. A missing sentinel fails admission closed.
   Apply the ordinary canonical runtime ACL for the new table; no additional
   RepositoryConnection or Workspace column grants are required.
   The exact-hash checkout classifier projects this application migration out
   before the unchanged managed92/historical96 repair profiles. It remains part
   of the ordinary Prisma migration catalog and must be applied in that path.
3. Install API, worker and web from the same qualified source. Mixed old workers
   do not enforce product pause; do not claim pause is active until all writers
   are updated. No Action/Gateway/Native changes or producer activation required.
4. In a disposable workspace/repository verify repository pause, workspace
   override, preserved local pause on resume, denied unauthorized writes, manual
   refusal and continued completion/cleanup of an admitted review.

Hosted Pool grants are checked at their durable first issuance as well; issued
grants retain their existing lifecycle. Pre-submit queue expiration is evaluated
on resume; paused rows are excluded before the dispatch LIMIT, preventing a
paused workspace from starving an active one. Already-claimed pre-submit work follows its normal preparation deadline on resume; unclaimed pending work is not newly given an expiry by this setting.
GitHub Secrets first prelease acquisition is fenced, while its original valid
prelease replay and completion/writeback paths continue. Every pause write also
updates the workspace sentinel revision in its transaction. Shared row locks on
that isolated sentinel detect stale serializable snapshots, including a first
repository override. Admission does not create policy rows or lock repository
identity/configuration rows to read the pause.

## Rollback

Resume paused workspaces/repositories through the normal audited settings before
rolling back readers. Old binaries do not honor these pause settings. Leave the additive
policy rows in place; do not delete queue rows or revoke existing authorizations.

## Environment evidence

- Implementation: [PR #1054](https://github.com/777genius/review-router-ai/pull/1054)
  merged on 2026-12-03 UTC as
  [e44b4c6293b66024ad805fc7681c5c59553b954b](https://github.com/777genius/review-router-ai/commit/e44b4c6293b66024ad805fc7681c5c59553b954b),
  from final reviewed head
  [7edfb0b2642cebf00f70b3c1a6a6ac48f1e157eb](https://github.com/777genius/review-router-ai/commit/7edfb0b2642cebf00f70b3c1a6a6ac48f1e157eb).
- Final PR-head [CI](https://github.com/777genius/review-router-ai/actions/runs/47115517126)
  and [Identity qualification](https://github.com/777genius/review-router-ai/actions/runs/47115517159)
  passed on that head, both on attempt 1.
- Merge-main [CI](https://github.com/777genius/review-router-ai/actions/runs/47169668356)
  passed on `e44b4c6293b66024ad805fc7681c5c59553b954b`, attempt 1.
  The separate [merge-main Identity run](https://github.com/777genius/review-router-ai/actions/runs/47169668295)
  failed its actual-host qualification step; that original negative result is
  retained and is not replaced by the successful PR-head results.
- Original qualification base: [8926b10fe43e44c733fc1a6a0dc976ae1bbc5642](https://github.com/777genius/review-router-ai/commit/8926b10fe43e44c733fc1a6a0dc976ae1bbc5642).
  The original 219 behavior checks / 13 PostgreSQL cases below refer to that base,
  with runtime archive SHA256 `3946997b6217a5329dd10e11227b8c052e6476cb610ef13491b956b75b83a51e`.
- The later [owner qualification](https://github.com/777genius/review-router-ai/pull/1054#issuecomment-7364124218)
  records 228 affected behavior cases, including 15 real PostgreSQL cases, for
  `8a4152e07c6bf2b63e194e609b277a95cfbe0527`. Those historical counts keep that
  source attribution; they are separate from the final PR-head CI above.

- Staging: pending.
- Production: pending; this task does not initiate a deployment.
- Original hosted qualification: lint, full workspace/tooling typecheck and architecture
  passed; 219 focused behavior checks include 13 actual PostgreSQL cases.
- PostgreSQL proves stale-snapshot refusal, preservation of local pause on
  workspace resume, tenant isolation, atomic audit, restricted role behavior,
  missing-state refusal and safe initialization without parent lock inversion.
  The original failing race and final evidence are retained under the owned
  Hetzner `review-pause-regressions-20261203` scratch directory.
- Migration catalog qualification: 492 checks passed; exact 183-row application
  checkout and byte-tamper refusals retain the original historical manifests.
- Browser fixture: actual Next interface checked at 390/768/1440 pixels in both
  themes, keyboard toggling, independent controls, no horizontal overflow and
  disabled controls without permission. This is fixture evidence, not a deployed
  production canary. No provider calls or production mutations were made.
- Exact-head pull-request CI remains the merge gate; no release or deployment
  is initiated by these qualification results.

## Production rollout, 2026-12-10

Production Web, API, worker and Skills scanner run main `37600df683e4c5b9632c2a20928057a2625a99f6` (image `sha256:b4354b753994`), built on the host and installed through `deploy/hetzner/release.sh` (swap and verify). Main CI for that commit succeeded ([run 48396289777](https://github.com/777genius/review-router-ai/actions/runs/48396289777)). Verification: one running container per role without restarts, runtime privilege checks passed, API `/ready` and `/health` 200. Migration `000173_review_scheduling_pause` was applied in the earlier `ccefc78f` rollout; the pause canary in the environment was not executed. Staging was not exercised. Rollback and the preceding `ccefc78f` rollout are recorded in the [paired Action 247 record](2026-12-07-paired-action-247.md).
