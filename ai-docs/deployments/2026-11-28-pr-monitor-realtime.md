# PR Monitor dashboard and signed App event invalidation

- Task ID: `2026-11-28-pr-monitor-realtime`.
- Goal: open the workspace's Pull requests section, inspect the shared CI, review
  and merge timeline, and refresh it after verified GitHub App events.
- Affected services: API and Web. Existing delivery and webhook fence ownership
  are reused; the monitor adds only an ordered index to the existing delivery
  table.
- Implementation: branch `feat/pr-monitor-app-realtime-20261128`; publication and
  final qualification are recorded with the implementation PR.
- Library source: `777genius/pr-monitor` commit
  `f70e9f3227b59594ccb430af2c2f4999c4f32b6a`, packages `0.1.0`.
  Exact archive hashes and tested tree are in `vendor/pr-monitor/provenance.json`.
- Dependencies: existing signed-in dashboard identity, an active workspace,
  selected GitHub repositories, the existing configured GitHub App installation,
  and its read permissions for pull requests, checks and Actions.
- Last updated: `2026-11-30`.

## Environment status

| Environment / target     | Status    | Actual deployed version / image | Last verified (UTC) | Next step                                                                                       |
| ------------------------ | --------- | ------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------- |
| staging / API and Web    | `pending` | Not verified                    | Not verified        | Complete the implementation gates, then include this change in an authorized coherent release.  |
| production / API and Web | `pending` | Not verified                    | Not verified        | Reconcile the actual fleet and follow the existing release process after staging qualification. |

No deployment, GitHub App registration, App permission change, production secret
change, migration, or feature flag is authorized by this record.

## Applicability and prerequisites

The release must include the API verified-event adapter, the Web read and stream
adapters, and all three vendored library archives. Use the recorded package
cohort with the host's existing React and ReactDOM `19.2.5`; do not install a
second React runtime or suppress peer-dependency policy.

The existing production webhook processor remains authoritative: its branded
verification binds the raw-body HMAC to trusted App configuration. A small optional
verified-event callback extends only additional event families. Supported
installation, pull request, repository and push processing retains its existing
admission, effects and replay policy. Check, status, workflow and review bodies
must match their signed family shape before recording an observation. They use
the same verified claim, fenced terminal transaction and failure owner; retries
require the exact normalized observation contract and scope. Raw payloads are not
copied into the browser stream.

This release depends on the upstream
[webhook effect fence rollout](2026-11-27-webhook-effect-fence.md), including
migrations `000165`, `000167` and `000168`, required grants and the controlled
fleet drain. Inspect that registry's actual environment status before rollout.
No claim that these prerequisites are deployed follows from their merge to main.
The additional `000172_pr_monitor_revision_index` migration adds an ordered
installation/status/revision index on the existing delivery table without
rewriting retained rows. Apply it during the same authorized writer drain.

No additional App or OAuth flow is created. GitHub reads use the existing
installation Octokit factory and its guarded test transport. The host validates
workspace membership or personal ownership, repository selection, installation
ownership and active status before and after provider reads.

Verify the existing App's event subscriptions for the target installation during
the authorized rollout. CI and review invalidations consume `check_run`,
`check_suite`, `status`, `workflow_run`, `workflow_job` and `pull_request_review`
deliveries; existing pull request, push and repository events also invalidate the
repository. This code does not change subscriptions. A missing event is covered
by periodic reconciliation, so only a real signed delivery and its browser update
establish the deployed realtime path.

## Existing GitHub App configuration audit

The authenticated, read-only settings audit at **2026-11-28 20:16 UTC** observed
the existing **ReviewRouterAI** GitHub App, ID **3599233**. Its webhook was active
at `https://api.reviewrouter.org/webhooks/github`, a webhook secret was configured,
and SSL verification was enabled. Existing Actions, Checks, Commit statuses and
Pull requests write permissions already cover the monitor's reads. The audit did
not create credentials or change App settings.

The enabled relevant subscriptions were `check_run`, `status`, `workflow_job`,
`workflow_run`, `pull_request`, `push` and `repository`. Both missing subscriptions were subsequently enabled and verified in the saved
settings during the authorized configuration step, recorded at **2026-11-28
22:02 UTC**:

- [x] Existing App **Check suite** (`check_suite`) subscription enabled; success
      notification and saved checkbox readback verified.
- [x] Existing App **Pull request review** (`pull_request_review`) subscription
      enabled; success notification and saved checkbox readback verified.

App ID `3599233`, its existing webhook URL, secret and SSL verification were
preserved. Repository permissions remained eight configured plus one mandatory,
and organization permissions remained three. No new App, credential, installation
grant or recipient was created. This is configuration completion only; API/Web
deployment and actual signed-delivery/browser qualification remain pending.
A saved subscription is not a live-path receipt.

## Ordered rollout

1. Complete the implementation PR's native compiler, lint, Foundation, tests and
   browser qualification on its final source. Check the exact archived library
   provenance and required PR checks.
2. Reconcile and complete the upstream webhook fence deployment task for the
   exact environment, including schema/grants and quiescing and draining every
   old writer before changing the production processor. Follow its ordering and
   version checks; do not backfill fences or convert retained legacy receipts.
3. Reconfirm the two completed event subscriptions on the existing App while
   preserving its endpoint, secret, SSL verification and permissions. Do not
   repeat a completed settings change without evidence it has drifted.
4. Include API and Web in one authorized coherent release using the
   [release process](../operations/07-environments-and-release-management.md)
   and the fence task's controlled cutover. Apply the additive revision index
   during the migration step; no monitor activation command is required.
   Reconcile actual images and source references.
5. Verify the cases below against the deployed target and record durable,
   secret-free evidence before marking that environment deployed.

## Verification and completion

Open a selected repository as an authorized workspace member. Confirm that the
three timeline lanes remain independent, earlier failed workflow attempts remain
visible, and a new head does not retain the previous head's success. The host
bounds each source to one page and expands two workflow runs with two attempts;
the SDK explicitly represents unavailable or incomplete sources. The actual-host
browser gate has a 25-second deadline and requires the exact signed revision to
arrive through the scoped SSE stream; every snapshot request preceding the first
visible Passed state must start after that revision. The 30-second periodic
reconciliation cannot satisfy this gate.

Deliver a real signed App check or workflow event to a disposable repository and
record the committed delivery revision and its exact scoped SSE invalidation,
and observe the corresponding authorized HTTP read and visible timeline update
before the 30-second reconciliation poll. Do not count a periodic read alone as
realtime success. The Web connection
uses SSE, while the server observes committed delivery rows every **two seconds**.
The client also reconciles with the GitHub API every **30 seconds**, honors retry
deadlines, pauses when hidden and reconciles on reconnect. A separate same-origin
HEAD request checks the currently signed-in actor every **two seconds**; this
revokes an open stream after an identity change without waiting for its
55-second lifetime. Transient transport failures do not establish access loss
and are retried by the next probe. This is durable-row
polling feeding browser push, not a new webhook push bus. No webhook history is
replayed through EventSource; each connection begins with a reconciliation hint.

Verify that invalid signatures, another repository or installation, a duplicate
delivery, a changed signed-in identity, workspace membership removal, repository
deselection and App removal cannot expose or retain private data. Provider
response bodies, credentials and delivery payloads must not appear in stream
frames or errors. Record HTTP/SSE results, actual browser updates, source/image,
timestamp and the disposable repository used.

Local backend checks exercise actual Prisma queries against a disposable PGlite
PostgreSQL database using the relevant maintained migrations. The browser harness
uses production React components, the packed SDK, Get Modular composition, the
real HMAC route and SSE over loopback HTTP, with injected session/delivery/GitHub
ports. These establish implementation evidence and do not prove a hosted
Next.js deployment or a live GitHub App installation.

The separate `pr-monitor:host-e2e` command starts the actual Next dashboard and
HTTP/SSE routes with real signed test sessions, the existing guarded App transport
and the exact production webhook processor. PostgreSQL 17 qualification requires
an explicit disposable PostgreSQL test database URL via
`PR_MONITOR_E2E_DATABASE_URL` (provided by CI). Without it the command uses
isolated PGlite and records `isolated-pglite-development`, which does not establish
PostgreSQL service coverage.
It verifies the persisted App fence and committed effect transaction. Its
loopback provider fixture validates App JWTs and installation tokens. Both
browser receipts record the HEAD, matching start/end worktree fingerprints and
browser version. Matching fingerprints do not attest to immutable build inputs
or exclude transient edits between measurements. Neither fixture is a
production installation or a deployment receipt.

## Retry, partial completion, and rollback

A failed invalidation write is recorded as failed through the existing fenced
owner after transaction rollback, so an exact authenticated redelivery may retry
with a new generation without acknowledging an uncertain commit. A failure to
record failure retains an unconfirmed claim. Successful exact deliveries remain
idempotent; foreign App identity, changed body and unfenced legacy receipts are
not converted. The snapshot reconciliation path remains useful when an event is
missing or delayed.

Before retrying rollout, inspect the actual API/Web versions and all unfinished
deployment tasks for that release. Roll back through the existing release
procedure together with the upstream fence task's rollback restrictions. Do not
restore an old unfenced API writer without its required admission closure and
drain. The additive monitor index can remain on rollback, but that does not
relax the fence migration's custody guarantees. Do not replay installation or provider side
effects to repair the dashboard.

## Related links

- [Library implementation PR](https://github.com/777genius/pr-monitor/pull/1).
- [ReviewRouter integration PR](https://github.com/777genius/review-router-ai/pull/1036).
- [Server integration](../../apps/web/src/features/pr-monitor/adapters/server/README.md).
- [Release process](../operations/07-environments-and-release-management.md).
- [Quality gates](../operations/03-quality-gates.md).

## Execution log

| Time (UTC)       | Environment          | Operator                      | Actual version / image                | Observed result                                                                                                                      | Evidence                                                                | Next action                                                                                                                     |
| ---------------- | -------------------- | ----------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Not executed     | staging / production | Unassigned                    | Not verified                          | Implementation and local qualification only; no rollout attempted.                                                                   | Implementation PR and final check receipts will identify tested source. | Finish required checks and include in an authorized release.                                                                    |
| 2026-11-28 20:16 | Existing GitHub App  | Read-only authenticated audit | App 3599233; deployment not inspected | Webhook active, secret configured, SSL verified; `check_suite` and `pull_request_review` subscriptions missing. No settings changed. | Existing ReviewRouterAI App settings in authenticated browser.          | Complete both subscription steps after code qualification, then capture actual signed-delivery/browser evidence during rollout. |

Configuration receipt recorded at `2026-11-28 22:02 UTC`: authenticated settings
update on existing ReviewRouterAI App `3599233`; success notification and saved
checkbox readback confirmed `check_suite` and `pull_request_review`. Webhook and
permission counts remained unchanged. The secret-free [settings readback receipt](./evidence/2026-11-28-review-router-app-subscriptions.json)
preserves the verified values. The original browser-complete artifact URL was
not retained, so this is an explicitly secondary summary rather than a raw
screenshot or API response. This receipt does not change either environment's
`pending` deployment status.
