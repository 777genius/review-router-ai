# Coordinated Action 1.0.246: deployment

- Task ID: `2026-12-01-paired-action-246`.
- Goal: ship the current coordinated ReviewRouter changes with the exact qualified public Action producer.
- Affected targets: public Action, ReviewRouter Web/API/worker and PostgreSQL; Gateway and Native dependencies are tracked separately.
- Implementation: public Action [PR #412](https://github.com/777genius/review-router/pull/412), merged `d3808001bb73cbe83769c235317e052465bbffdb`; the private pin change is qualified by this branch's CI, not by the previous commit's CI.
- Handoff correction: public Action [PR #413](https://github.com/777genius/review-router/pull/413), merged `a24b2a25d36334a66e6d0a3db6e8cb5a4ff2eef3`. The prior pin failed [main CI](https://github.com/777genius/review-router-ai/actions/runs/46706796670) because the exported expected Action base was not an ancestor of the squash-merged Action. The corrected export uses `d3808001bb73cbe83769c235317e052465bbffdb` as its base and SaaS source `01405fdb92fad53b472eac2a4b1fc1a5632f692d`; cross-repository release-manifest generation and verification passed locally for the corrected pair. Exact resulting-main CI and release gates are still required.
- Dependencies: [incident diagnostics](2026-11-29-production-incident-diagnostics.md), [webhook fence](2026-11-27-webhook-effect-fence.md), [runtime ACL repair](2026-11-29-review-runtime-acl-repair.md), [review failure recovery](2026-11-27-production-review-failure-fixes.md), [identity rollout](2026-11-28-identity-r2-persistence.md), and their recorded qualification, staging and production prerequisites.
- Last updated: 2026-12-02.

## Environment status

| Environment | Status                                          | Actual version                                                                                           | Evidence / next step                                                                                                                   |
| ----------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| staging     | pending                                         | Not verified                                                                                             | Exact paired source checks, dependency qualification and staging rollout remain.                                                       |
| production  | runtime installed; producer/channel/E2E pending | Web, API, worker and Skills scanner: `d524c09d`, image `8fc0b00b`; Gateway `0cd89a48`; Native `8f47de2c` | Migrations and ACL completed; exact Action 246 registration, `workflow-v1` promotion and disposable-repository publication E2E remain. |

`pending` does not imply older related code is absent. A merge or green CI is not deployment.

## Rollout, verification and rollback

Follow the [release process](../operations/07-environments-and-release-management.md). Qualify the exact paired sources and required real PostgreSQL/compiled-consumer gates; release the exact public Action through its normal workflow, then require exact resulting-main CI and release evidence for this pin. Reconcile every applicable deployment task, upgrade Gateway before Native where specified, stage schema and software before production, and drain webhook writers before their migrations. Register the exact approved producer before promoting `workflow-v1`; preserve existing approved producer identities. Verify migration/ACL state, exact installed images and GitHub App-authored disposable-repository review; record actual outcomes and any unresolved steps after an attempt. Retain backups and prior compatible readers; assess migration and channel rollback under the linked tasks rather than replaying deliveries or downgrading across incompatible schema.

## Execution log

| Time (UTC)                           | Environment | Actual version                                                                   | Result                                                                                                                                                                                                    | Next action                                                                   |
| ------------------------------------ | ----------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 2026-12-02, before API stop          | production  | Old API `909b7470`; fixed Gateway `0cd89a48`                                     | The original 16 legacy sessions drained through the existing `relay.shutdown()` while the API process remained alive; same Map reached zero, then exact database proof confirmed all 16 close operations. | Proceed with the controlled runtime cutover only after both proofs.           |
| 2026-12-02 18:16:36.248–18:47:08.443 | production  | ReviewRouter `d524c09d`, image `8fc0b00b`; Gateway `0cd89a48`; Native `8f47de2c` | Full API 503 maintenance window; 12 pending migrations and canonical ACL reconciliation completed, then all four runtime roles activated.                                                                 | Complete Action 246 registration/channel promotion and final publication E2E. |

## Production runtime activation, 2026-12-02

ReviewRouter source `d524c09d36a3bdf3cc2c9f8e664561edaebf0674` passed
[CI](https://github.com/777genius/review-router-ai/actions/runs/46870108068).
Its image `sha256:8fc0b00be98d99e2b507c0827fa76e4767c0f3eeaf7b44c4ed400c38805f6fe6`
was built on the hosted worker and imported into production at 16:06:57 UTC.
Subsequent activation installed that same image on Web, API, worker and Skills
scanner. A read-only Docker inspection confirmed all four roles running the
exact image/revision with zero restarts; this is runtime evidence, not final
review publication E2E. The image was preserved without rebuilding for this
documentation update.

Gateway `0cd89a4888229e87226cde680416a9b5bb9c83dc` is installed. Its
[expired-own-close fix, PR #133](https://github.com/agent-teams-ai/account-gateway/pull/133),
merged at `46bb4eb257d0ec171c340a816f3db7b2fe35de4c`; both commits have tree
`c68f7d7c54df7e768cbdc023bc4b05340aebf580`. Native
`8f47de2ca2b7d1ab7e596188869c8521526dd241` is installed with binary digest
`1463b5ebde8c027f612d491779faeff99d3e5d7c5d7b92ea8f527da9261218ca`.

### Retained-session recovery before stopping the old API

The pre-cutover API was `909b747082812d8854e74ad9c9aeb5bc569cb591`.
The disposable [canary](https://github.com/777genius/rr-codex-rotating-e2e/actions/runs/46905951572)
failed before model dispatch with `relay_saturated / not_dispatched`, retaining
16 sessions after six failed close attempts. This is not a post-deployment E2E.
Detailed evidence is maintained in the
[incident comment](https://github.com/777genius/review-router-ai/pull/1037#issuecomment-7349199467).

The custody boundary was resolved before the old API was stopped. A bounded
in-process census identified all 16 retained entries as expired legacy sessions,
distinct from the six earlier v4 bindings. Exact cross-database mapping found
16 terminal Gateway executions with completed cleanup, 465 physically
acknowledged requests and zero occupied transports; ten request effects remain
historically unknown despite confirmed transport closure.

One existing normal close attempt confirmed `remote_close / 403 / forbidden /
not_dispatched`. The installed Gateway's common authorization gate rejected
expired execution admissions before the close route. The narrow fix retains
current-issuer and own-execution checks and permits only canonical own `POST
/v1/executions/:ref/close` after expiry; inference, preparation and other routes
retain their expiry checks. This identifies the current retained-session
lifecycle failure, without retroactively attributing the six historical close
exceptions whose underlying causes were not retained.

After installing the fixed Gateway, the original API's existing
`relay.shutdown()` drained those sessions under maintenance admission. Exact
closure/Map association, empty active ingress and quiescence were checked; the
same Map reached zero while that API process was still alive. Independent POST
database evidence then confirmed all 16 deterministic original close operations
applied, 465 closure acknowledgements and zero occupied transports. The protected
receipt is
`/srv/platform/projects/review-router/releases/rr246-chain-0cd89a4-20261202/legacy16-drain-verified.json`;
its drain and POST database proof hashes are respectively
`4a8688a9c6c22edbba0da7e1a66667f75a069eb59317247de373dd17665b4f17`
and `100808d8446711e90d11b74bb11801dfc5986ccb6896c8e0e78edd91bc6245cb`.
No manual Map deletion, capability renewal or inference replay was used to
manufacture recovery. Native activation followed this verified old-capability
cleanup; a process restart was not used to reset saturation.

### Migrations, ACL and remaining activation

Maintenance gates covered all management ingress on both loopback and
bridge port 8443; the earlier execution-only gate left account/OAuth mutation
routes accessible. Full API maintenance also covers GitHub webhooks before the
stopped-writer migration. Full API 503 maintenance ran from
18:16:36.248 through 18:47:08.443 UTC. The 12 pending migration entries were
applied, including the three separately named `000165` migrations and both
`000169` and `000170` entries. Canonical ACL reconciliation initially refused
the legacy `GitHubWebhookFence` ownership; the narrow handoff to the existing
`reviewrouter` owner was reconciled, then the ACL continuation completed without
replaying migrations or broadening custody permissions. The protected record
`rr246-chain-0cd89a4-20261202/rrmigration/acl-continuation.json` reports
`migration_and_acl_verified` and canonical ACL SHA256
`ebee8c346b587b01d50216e9898f368f23feef089b05595199b13dcd88cecc61`.

Exact Action 246 producer registration, channel promotion and a final
GitHub App-authored disposable-repository review remain pending. Neither runtime
health nor the successful drain is a substitute for that publication E2E.

### External release queue and subsequent lifecycle evidence

The official [Action 246 release](https://github.com/777genius/review-router/actions/runs/46946925552)
and fresh disposable [PR 148 canary](https://github.com/777genius/rr-codex-rotating-e2e/actions/runs/46948900727)
are queued without runners during the ongoing
[GitHub Actions incident](https://www.githubstatus.com/incidents/121bhnw0ptrb).
The canary head is `6f914d80c2621d888ecfb78c2c9bee426ec59c9d`; it retains the
intentional payment-status defect and currently targets the new backend with
retained Action 245. Exact246 adoption/publication verification remains pending.
No duplicate release or image rebuild was started. The prepared FILE74 overlay
retains all 73 old rows; it has not been applied.

A temporary broader admission gate ran 19:03:22.469–19:05:05.594 UTC and
interfered with active model/renewal requests. Associated failures must not be
attributed to provider availability. An authorize-only gate subsequently ran
19:06:51.677–19:09:31.593 UTC. All ingress is restored while GitHub recovers.
Six subsequent admitted reviews have exact closed bindings and applied closes,
completed cleanup, all ten original requests completed and physically
acknowledged, with zero occupied transports. Do not replay completed requests
because a caller reported unknown. One review, source run 46947174045,
completed successfully 19:07:57 UTC; this does not replace the pending canary.

The maintenance delivery audit found 5703 unique GUIDs: 5691 HTTP 503 plus 12
separate network failures, with no receiver receipts/fences. Most events are
ignored by the product; 68 handled 503 events reduce to 31 current-state candidates,
not 31 proven necessary replays. Later semantic effects require checking before
pointed recovery. The existing recovery CLI requires an authenticated fenced
receipt and cannot safely represent GitHub's 19-digit IDs; do not insert receipts
or round IDs. No bulk redelivery was executed. Details remain in the incident PR.
