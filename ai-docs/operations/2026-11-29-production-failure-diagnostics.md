# Production failure diagnostics

This runbook accompanies [the incident repair plan](../plans/2026-11-29-production-incident-repair.md)
and [the deployment task](../deployments/2026-11-29-production-incident-diagnostics.md).
It describes the bounded diagnostics introduced for investigation
[#1037](https://github.com/777genius/review-router-ai/pull/1037).
Use the exact installed source before applying an interpretation; source on a
branch or main does not establish deployment.

## Worker: identify the event and failed operation

The worker uses the existing logger. Its message is
`ReviewRouter failure diagnostic`; the context carries
`schema=reviewrouter.failure.v1` and `service=worker`.
ConsoleLogger retains its existing prefix plus object format. Records can span
several lines; do not treat the full worker stream as JSONL.

Start with an outbox event ID obtained from the durable event record, then
inspect the surrounding diagnostic context in a bounded log capture:

```bash
rg -n -F -C 18 -- 'the-exact-outbox-event-id' worker.log
```

Correlate on `outboxEventId`. Do not use a repository name, an exception message,
or proximity in time as the event identity. The diagnostic excludes event payload,
SQL, stack text, headers, response bodies, prompts and credentials.

Three diagnostic events have distinct meanings:

- `conflict_review.operation_failed`: the named conflict operation failed.
  `stage` locates repository/rollout reads, PR listing/read, workflow capability,
  attempt creation, or dispatch preparation/send/persistence.
- `outbox.handler_failed`: the handler failed. `intendedDisposition` describes
  the requested retry or dead letter. This record precedes the repository
  transition and does not prove the transition committed.
- `outbox.failure_settled`: the repository returned a settlement result.
  `settlement` distinguishes `retry_wait`, `dead_letter` and `stale_claim`.
  A stale claim grants no right to overwrite another worker's state.

Match the stage record to the outbox record by the exact event ID.
`attempts`, `maxAttempts` and `retryable` explain the existing outbox decision.
If the handler failed but no settlement record exists, inspect the durable
outbox state and storage failure before concluding that a retry/dead letter exists.

The closed category set is `permission_denied`, `database`, `rate_limited`,
`access_denied`, `dependency_unavailable`, `dependency_rejected`, `transport`
and `unknown`. A known HTTP status, SQLSTATE or transport code may be included.
Unknown values stay unknown; the classifier does not infer a status from prose.
`sourceRevision` and `durationMs` are optional and must not be inferred when absent.

Logging is best effort. A logger failure after successful conflict dispatch must
leave that dispatch successful. The observer cannot authorize another dispatch,
change retry policy or mask a failed repository transition. Persisted conflict
summaries use stable safe codes instead of arbitrary exception prose.

## Native and Gateway: correlate the provider failure

Deploy the Gateway reader before the native emitter. The old Gateway parser is
closed: it rejects an entire record containing a new field. The new reader
accepts both old records and the optional `request_ref`.

The native reference comes from validated transport input, not a provider header
or response body. Its contract is `/^[A-Za-z0-9_.:-]{1,128}$/`. Malformed references
are omitted from diagnostics; malformed diagnostic records are rejected by Gateway.
The request outcome and replay permission remain unchanged.

Use the exact request reference from the existing request/ledger context:

```bash
rg -n -F -- 'the-exact-request-ref' native.log gateway.log
```

The field connects one native response failure to its Gateway diagnostic even
when requests overlap. Both Responses and legacy/chat paths carry it.
A missing field in an old record is not proof that another nearby error belongs
to the same request.

A 429 identifies rate limiting; a 502 identifies an upstream failure. Neither
status alone proves that the provider did no work. Inspect the durable effect
and closure states. `effect_unknown` remains uncertain after transport closure,
and an ACK or freed reservation alone does not authorize replay. No retry budget,
deadline or provider-specific classification was changed by this instrumentation.

## Runtime privileges: check capability and unresolved work separately

The verifier is delivered only after
[#1040](https://github.com/777genius/review-router-ai/pull/1040)
is integrated. Use its exact generated `scripts/check-runtime-db-privileges.mjs`
through the existing release procedure. The self-contained stdin execution used
by `deploy/hetzner/release.sh` remains supported.

For the dedicated API role, require the resolution-lock and removed-installation
helper EXECUTE privileges and deny effective UPDATE on every RepositoryConnection
column. For the worker, require inventory and resolution-lock EXECUTE and preserve its
intentional direct-write restrictions. Removal remains API-only under the final
#1040 contract at `1a80dd0a29d010af010d403e91acfb3e512300c1`. Include inherited and column-level privileges.
The shared self-hosted role may own tables; dedicated-role negative assertions
must not be imposed on that supported owner.

Read `currentPrivileges` separately from `historicalPermissionFailures`.
A missing helper, missing required privilege and unexpected authority are different
failures. A later processed event does not prove that an older failure was repaired.
Unresolved historical failures retain their nonzero verifier outcome.

After the responsible operator completes the existing inventory reconciliation,
verify current installation identity, generation, repository projection and
selection/eligibility. Record the resulting operational evidence. Do not silence
the historical check by filtering errors merely because a newer event exists.

## Disposition of the remaining findings

The following are source findings at ReviewRouter
`3eb4b06774cc5a64c71a543bb69e7d2bb651a281`, not new execution results.

### Missing repository projection

`PrismaRepositoryConnectionRepository.syncInstallationRepositories` writes the
repository projections and installation inventory generation in one transaction.
A denied final installation UPDATE can roll the projections back. #1040 changes
that authority boundary; it does not by itself prove the cause of every old event.

The GitHub ingress handler retries an absent projection or identity projection.
An existing unselected/inactive repository, changed installation/name or inactive
hosted lane is deliberately ignored. Cancellation still passes an inactive lane.
Inventory policy and repository limits remain authoritative.

Existing qualification:
`apps/worker/src/review-v2-github-request-ingress-handler.test.ts`,
`packages/features/repositories/src/tests/repository-inventory.postgres.test.ts`
and the #1040 restricted-role transaction fixture.
After ACL rollout, use the existing sync request and verify the actual projection
before proposing a new reconciliation mechanism. Do not replay old review requests
as a side effect of repairing inventory.

### Invalid retained dossier digest

The current sweep isolates each invalid record, reports an allowlisted cause and
backs it off. Other expired turns and private-material/dossier/shadow pruning
continue. Existing tests cover a broken and a healthy turn in one batch, deferred
retries, preservation of the broken row, and private-material partial progress.

The old Action producer
`89ae44621cabe851715f864c27266769b02858b6` forwards a server-issued dossier digest.
Its action adapter is not the writer of the server aggregate's canonical preimage.
The producer SHA alone therefore cannot select a historical server canonicalizer.

Before a historical representation fix, obtain the exact server writer version,
canonicalizer/policy version, stored bytes and stored digest for an affected row.
Use restricted evidence custody; do not put private dossier data in repository
fixtures or logs. Construct a synthetic fixture from the proved old representation,
freeze its preimage and verify the expected digest independently of the current
canonicalizer. Existing legacy tests that compute both sides with the current
canonicalizer are not that evidence.

Until that proof exists, preserve the invalid rows and existing backoff. Do not
recompute and save a new digest, remove the integrity check, or mark the historical
records repaired. The precise open question is old representation versus changed
or corrupt bytes, not whether the current verifier can hash its own output.

### Intent terminal states and relay recovery

The recovery use case keeps an unresolved dispatch uncertain, stops on a stale
revision or cancellation, and creates a successor only from the existing
definitely-no-effect path. The queued-run policy extends an open window within
its existing maximum and never reopens an expired window.

Existing tests cover queued-run limits, missed deadlines, stale revisions,
cancellation, unresponsive observations and transport cancellation:
`review-requested-queued-run-wait.test.ts`, `review-requested-rerun.test.ts`,
`review-run-gateway-close-authority-gate.test.ts` and
`review-run-gateway-terminal-run.transport.test.ts`.
Allocation tests cover write-once quota facts and refusal to prune before exact
cleanup; coverage tests preserve incomplete required coverage when appropriate.

These policies are not defects solely because they produce a terminal result.
Reuse the ongoing #1021/#1028 recovery work. A new policy change requires a
reproduced counterexample with durable request/effect evidence.
Old unfenced webhook receipts remain outside automatic adoption or replay.

## Verification and evidence

The deployment task records exact implementation and test identities. A source
review, queued CI run or skipped suite is not a test PASS. Native qualification
must exercise real HTTP/subprocess concurrency, and privilege qualification must
use real restricted PostgreSQL LOGIN roles in an isolated database cluster.

For a production incident, retain the installed source/image identity, UTC window,
event/request reference, safe stage/category and actual durable state. These
bounded fields improve diagnosis without a new collector, dashboard or tracing
service. Add such infrastructure only when a demonstrated collection/retention
requirement exceeds the existing operator path.
