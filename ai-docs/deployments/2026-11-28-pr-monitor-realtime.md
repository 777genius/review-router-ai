# PR Monitor dashboard and signed App event invalidation

- Task ID: `2026-11-28-pr-monitor-realtime`.
- Goal: open the workspace's Pull requests section, inspect the shared CI, review
  and merge timeline, and refresh it after verified GitHub App events.
- Affected services: API and Web. The existing database delivery table is reused.
- Implementation: branch `feat/pr-monitor-app-realtime-20261128`; publication and
  final qualification are recorded with the implementation PR.
- Library source: `777genius/pr-monitor` commit
  `6aeb6a479be4c7ed7dd10b7d51886a24e5c3567b`, packages `0.1.0`.
  Exact archive hashes and tested tree are in `vendor/pr-monitor/provenance.json`.
- Dependencies: existing signed-in dashboard identity, an active workspace,
  selected GitHub repositories, the existing configured GitHub App installation,
  and its read permissions for pull requests, checks and Actions.
- Last updated: `2026-11-28`.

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

The existing webhook HMAC verifier remains authoritative. A small optional
verified-event port extends only the unsupported-event branch. Supported
installation, pull request, repository and push processing retains its existing
owner and delivery fencing. Check, status, workflow and review invalidations use
that same durable delivery owner and its retry path; raw payloads are not copied
into the browser stream.

No additional App or OAuth flow is created. GitHub reads use the existing
installation Octokit factory and its guarded test transport. The host validates
workspace membership or personal ownership, repository selection, installation
ownership and active status before and after provider reads.

## Ordered rollout

1. Complete the implementation PR's native compiler, lint, Foundation, tests and
   browser qualification on its final source. Check the exact archived library
   provenance and required PR checks.
2. Select the change for an authorized ordinary API and Web rollout using the
   [release process](../operations/07-environments-and-release-management.md).
   No database migration or activation command is required.
3. Deploy API, then Web, as one coherent batch. Reconcile every actual image and
   source reference before marking either environment installed.
4. Verify the cases below against the deployed target and record durable,
   secret-free evidence before marking that environment deployed.

## Verification and completion

Open a selected repository as an authorized workspace member. Confirm that the
three timeline lanes remain independent, earlier failed workflow attempts remain
visible, and a new head does not retain the previous head's success. The host
bounds each source to one page and expands two workflow runs with two attempts;
the SDK explicitly represents unavailable or incomplete sources.

Deliver a real signed App check or workflow event to a disposable repository and
observe a new authorized HTTP snapshot in the open dashboard. The Web connection
uses SSE, while the server observes committed delivery rows every **two seconds**.
The client also reconciles with the GitHub API every **30 seconds**, honors retry
deadlines, pauses when hidden and reconciles on reconnect. This is durable-row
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

## Retry, partial completion, and rollback

A failed invalidation write is recorded as failed through the existing delivery
owner, so a redelivery can retry without acknowledging an uncertain commit.
Existing successful delivery IDs remain idempotent. The snapshot reconciliation
path remains useful even when a provider event is missing or delayed.

Before retrying rollout, inspect the actual API/Web versions and all unfinished
deployment tasks for that release. Roll back through the existing release
procedure. No schema reversal is needed; retained normalized delivery rows are
compatible with the previous application. Do not replay installation or provider
side effects to repair the dashboard.

## Related links

- [Library implementation PR](https://github.com/777genius/pr-monitor/pull/1).
- [Server integration](../../apps/web/src/server/pr-monitor/README.md).
- [Release process](../operations/07-environments-and-release-management.md).
- [Quality gates](../operations/03-quality-gates.md).

## Execution log

| Time (UTC)   | Environment          | Operator   | Actual version / image | Observed result                                                    | Evidence                                                                | Next action                                                  |
| ------------ | -------------------- | ---------- | ---------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------ |
| Not executed | staging / production | Unassigned | Not verified           | Implementation and local qualification only; no rollout attempted. | Implementation PR and final check receipts will identify tested source. | Finish required checks and include in an authorized release. |
