# Production incident diagnostics: deployment

- Task ID: `2026-11-29-production-incident-diagnostics`.
- Goal: identify the failed worker operation and correlate native provider
  failures while preserving dispatch, retry and effect authority.
- Affected targets: ReviewRouter worker, API ingress/webhook diagnostics, fenced
  repository-webhook authority and release privilege verifier;
  Account Gateway diagnostic reader; Sub2API native diagnostic emitter.
- Investigation: [#1037](https://github.com/777genius/review-router-ai/pull/1037).
- Separate dependency: [#1040](https://github.com/777genius/review-router-ai/pull/1040),
  owned and delivered by another agent.
- Plan: [production incident repair](../plans/2026-11-29-production-incident-repair.md),
  published on main at `3eb4b06774cc5a64c71a543bb69e7d2bb651a281`.
- ReviewRouter implementation qualification source: `2d724b407ceefd6f8ea043b3c49ac536eb4e3e8f`.
- ReviewRouter worker main delivery: `6dcf6e1c924f0d6bfcf152f9830a0537987e3663`.
- Gateway source: `d685b131ab83383b23408612ab085d6a977c48a7`,
  [PR #128](https://github.com/agent-teams-ai/account-gateway/pull/128).
- Native source: `8f47de2ca2b7d1ab7e596188869c8521526dd241`,
  [PR #10](https://github.com/agent-teams-ai/sub2api-standalone/pull/10).
- Verifier contract dependency: #1040 `1a80dd0a29d010af010d403e91acfb3e512300c1`.
  Worker and API require resolution-lock EXECUTE; removal remains API-only.
- Dependency qualification source: #1040 `33879a45a3afa244fe12b8d6a43e23b0e73180f9`.
  Its helper migrations, normal grants and role matrix preserve the qualified
  contract. The new closed ACL gate is covered by its owner's separate PG17 gate;
  the sixteen P2 assertions here are not evidence for that new lifecycle.
- Main integration is recorded below; none of these identities asserts installation.
- Last updated: `2026-12-02`.

## Source delivery stages

Worker diagnostics were published in main commit
`6dcf6e1c924f0d6bfcf152f9830a0537987e3663`. The new privilege verifier remains
the qualification candidate in [PR #1041](https://github.com/777genius/review-router-ai/pull/1041)
until #1040 is actually integrated; it was not part of that worker delivery.
The qualification branch now integrates that main source and the current #1040
candidate without modifying the dependency branch. Its closed-gate correction is
preserved and remains subject to that owner's exact-source PG17 qualification.

Gateway main is `d685b131ab83383b23408612ab085d6a977c48a7`; native main is
`8f47de2ca2b7d1ab7e596188869c8521526dd241`. Source publication followed the
reader-before-emitter order, and all seven profile qualification workflows passed.
Actual environment rollout must still follow that order.

The user authorized normal direct-main publication and corrective follow-ups.
ReviewRouter full CI remains in progress; scoped local results do not replace it.
No protection rule or required check was changed or reported as passed prematurely.

## Environment status

Staging: `pending` / unverified. Production: source/schema installed through
the paired rollout; feature-specific environment verification remains `pending`.
Actual installed identities and the remaining acceptance boundary are recorded
below. This is not a blanket completion claim.

## Production reconciliation — 2026-12-02

Production source/schema adoption at `d524c09d` / image `8fc0b00b` is recorded
in the [paired Action 246 rollout](2026-12-01-paired-action-246.md). That record
owns full identities, migration/ACL receipts and the maintenance window.
Staging is unverified; feature-specific acceptance below retains its own scope.

Gateway reader `0cd89a4888229e87226cde680416a9b5bb9c83dc` (including the
`d685b131` diagnostic reader) and Native emitter
`8f47de2ca2b7d1ab7e596188869c8521526dd241` are installed in reader-before-emitter
order. Native binary SHA256 is
`1463b5ebde8c027f612d491779faeff99d3e5d7c5d7b92ea8f527da9261218ca`.
ReviewRouter diagnostics/verifier consumers and migration
`000171_repository_webhook_mutation_authority` are adopted with the runtime and
canonical ACL. The paired record retains the successful original legacy16 drain
before API replacement; it does not identify the six historical close exceptions.

Still pending for this record: installed-fleet feature-specific correlation and
actual-role verifier receipts, controlled signed repository-webhook transactional
verification, and the overlapping-request diagnostic/privacy acceptance described
below. Source presence and one ordinary review do not prove that entire matrix.
Historical dead letters, unknown effects and legacy dossier integrity remain
separate reconciliation work; no replay or destructive repair is implied.

## Applicability and prerequisites

Use [the release process](../operations/07-environments-and-release-management.md)
and inspect other applicable unfinished deployment tasks. Select exact verified
source/images and reconcile the installed fleet before changing it.

The diagnostics add no new logging service, credential or configuration flag.
The separately reproduced repository-webhook permission defect requires additive
migration `000171_repository_webhook_mutation_authority`, following #1040's
helper migrations 169/170 and intended ACL contract. Apply the exact reviewed
migration and canonical grants before starting a consumer that requires the new
function. Do not run new required helper checks against an unadopted release.

Native and Gateway form an ordered reader/emitter update: the old closed Gateway
reader rejects records containing the new optional field.

## Ordered rollout

1. Accept exact-source independent review and required CI for each repository.
   Require actual strict TypeScript, PostgreSQL and native HTTP/subprocess results.
   Source publication and queued/skipped checks do not satisfy this step.
2. Deliver the Account Gateway reader through its existing release path. Verify
   its installed source and acceptance of both old records and valid
   `request_ref`; malformed and extra fields remain rejected.
3. Deliver native through its existing release path. Verify both Responses and
   legacy/chat failure records carry only the validated transport request reference.
   A controlled fixture with concurrent requests must preserve distinct references,
   one upstream invocation per request, and unchanged effect/closure facts.
4. Complete #1040's own migration/ACL order through its owner and deployment task.
   Apply this task's additive migration 171 and canonical ACL extension through
   the same supported release path. Require the exact function body/owner,
   API-only EXECUTE and closed-gate revocation; preserve API direct-write denial.
5. Deliver the ReviewRouter worker and API through the ordinary verified fleet
   release. Verify safe stage/category/event correlation and that logging failures
   cannot turn completed conflict dispatch into a retry. The API ingress saturation
   diagnostic must retain the original HTTP refusal and reservation lifecycle.
   Verify a controlled signed repository webhook under the actual API LOGIN,
   including its receipt, repository binding and associated transactional effects.
6. Run this task's verifier against each actual API/worker/shared role as applicable.
   Require helper capability and intended direct-write denials; assess historical
   failures separately. The new helper does not adopt or replay old receipts.
7. Record installed identities, UTC time, actual diagnostic/privilege evidence and
   any outstanding historical records for each environment. Do not relabel
   historical events as repaired from a successful deployment.

## Verification and completion

Follow [the diagnostics runbook](../operations/2026-11-29-production-failure-diagnostics.md).
Worker records must exclude raw error text/payload/SQL/credentials and retain the
trusted outbox ID. A pre-settlement failure is not evidence of a committed retry
or dead letter. No false settlement may be emitted after a storage failure.

Gateway/native records must preserve old-record compatibility, validation bounds
and per-request identity under overlap. Logger/sink failures cannot interrupt
normal draining or introduce another provider call.

The verifier must preserve self-contained stdin transport and distinguish current
privileges from unresolved historical errors. Actual historical inventory
reconciliation is separately recorded operational work. No record repair/replay
was performed by these source changes.

Set `deployed` only after the corresponding environment's actual source/image and
all applicable feature checks have durable evidence.

## Retry, partial completion, and rollback

Reconcile versions before resuming a partial rollout; do not blindly repeat
dispatches, provider calls or historical webhook work. Preserve all durable
unknown-effect and integrity-failure facts.

For correlation rollback, stop or roll back the new native emitter before rolling
back the Gateway reader. Rolling back the reader first can drop entire new-format
diagnostics. The application request/effect contracts themselves are unchanged.

The worker diagnostics can roll back through the ordinary release path. #1040
schema/ACL rollback remains owned by its separate migration runbook. Migration 171
is additive: first reconcile or roll back its API/verifier consumers, retaining
the ordinary closed-gate behavior. Do not revoke a helper still required by an
installed consumer or restore broad table writes as a rollback shortcut.
Historical legacy dossier bytes
and stored digests are preserved. The [November 20 recovery record](2026-11-20-expired-turn-recovery.md)
already proves turn-budget canonical drift for its 42-row cohort; no fresh
production census or legacy repair was performed here. Its schema/custody
resolution remains with the owning record, including the separate authorization
required for destructive cleanup.

## Implementation and execution record

- Plan review: two independent critique rounds approved; no GitHub approval is
  implied by this internal agent review.
- Source preparation: ReviewRouter integration branch
  `fix/rr1037-production-diagnostics-20261129`; native and Gateway branches
  `fix/rr1037-native-diagnostic-correlation`.
- ReviewRouter local qualification: P1 93 tests; P2 34 CLI tests; P4 90 existing
  behavior tests. Strict TypeScript 7.0.2 passed all changed feature/worker scopes
  and all four P2 maintained TypeScript files. Scoped lint, formatting and
  architecture checks passed.
- PostgreSQL qualification: 16 real LOGIN assertions on isolated PostgreSQL 17.12
  passed with exact #1040 SQL. Fixture startup/path alone was adapted to native
  PostgreSQL; Docker orchestration was not executed locally. Source, generated
  artifact and maintained test hashes match the recorded evidence. The disposable
  cluster was stopped and removed.
- Gateway local qualification: Node 26.11.1 and 24.21.0 builds, service/test strict
  TypeScript 7.0.2, 163-test domain suites, 24 diagnostic tests, lint and formatter
  passed. Two CI lint findings in new tests were corrected in the listed head.
- Native local gofmt passed. Two compilation attempts exceeded local memory before
  tests ran; these attempts are not test execution. The final candidate's actual
  Go 1.27.4 CI passed both `TestGatewayNativeRequestDiagnosticHTTP` under the race
  detector and `TestGatewayNativeNVIDIABuildChatUpstreamStatusDiagnostic`.
  One provider entry per request, original effect/closure/no-ACK outcomes and
  whole-stderr privacy assertions remain enforced.
- Earlier full ReviewRouter tooling attempts exceeded local memory. After executor
  recovery, the full `tsconfig.tooling.json` check passed on exact integration
  source `8d4854432c806ddc511a3d065aaf032f5f8aa1c8`, tree
  `4161aa83ec13db2f5314bfae8255aa08569909c8`, with Node 24.21.0 and TypeScript
  7.0.2. The normal shared-package build and compiler each exited zero; the source
  tree stayed unchanged. Four updated documents passed Prettier 3.8.3.
  Full exact-source CI remains a separate pending gate.
- Final independent source reviews: P1, final P2 and P3 APPROVED. Worker, Gateway
  and native main publication is complete. ReviewRouter full CI and dependent
  verifier publication remain in progress. #1040 is independently owned and must
  actually merge before this verifier is adopted on main.
- Evidence: [qualification record](evidence/2026-11-29-production-incident-diagnostics.json).
- Staging and production: not executed by this task.

## Exact-source Gateway and native CI

Gateway `d685b131ab83383b23408612ab085d6a977c48a7` passed:

- [Checkpoint A](https://github.com/agent-teams-ai/account-gateway/actions/runs/46265005208).
- [Checkpoint B](https://github.com/agent-teams-ai/account-gateway/actions/runs/46265005183),
  with 163/163 tests on Node 26.11.1 and 24.21.0, including all three new parser/sink cases.
- [Full-stack and bounded load](https://github.com/agent-teams-ai/account-gateway/actions/runs/46265005187).
- [Pinned native clients and public ingress](https://github.com/agent-teams-ai/account-gateway/actions/runs/46265005616).

Native `8f47de2ca2b7d1ab7e596188869c8521526dd241` passed:

- [CI](https://github.com/agent-teams-ai/sub2api-standalone/actions/runs/46265842338).
- [Native qualification](https://github.com/agent-teams-ai/sub2api-standalone/actions/runs/46265842343),
  with explicit HTTP/race and NVIDIA test PASS in [job 141355494934](https://github.com/agent-teams-ai/sub2api-standalone/actions/runs/46265842343/job/141355494934).
- [Security](https://github.com/agent-teams-ai/sub2api-standalone/actions/runs/46265842328).

Three actual native JSON records from that job match the Gateway fixtures across
all fields: `_request:502.2`/502, `request-429`/429 with allowlisted Retry-After 7,
and `nvidia-request-429`/429. The first two requests overlap. After executor
recovery, the captured JSON substrings passed the unchanged Gateway parser under
verified Node 24.21.0 and zod 4.6.7 as one 391-byte chunk, seven-byte chunks and
one-byte chunks. Each mode preserved exactly three records, their order and every
field. Sixteen Git source blobs were verified; nine imported contract modules used
Node's built-in type stripping without runtime edits.

Input NDJSON SHA-256:
`10bd0fea0517af36ccbe4e508720ac832520e7504bcf7c55c9addb424973217c`.
Parser blob: `f3e4c8e1356ed23b63b4876f8aa2148f56e0a311`.
The evidence JSON contains the input records, source manifest and mode results.
LF framing was restored after extracting JSON from timestamped CI logs. This proves
recorded native output through the running Gateway parser; it is not an installed
environment observation or a simultaneous cross-process end-to-end test.

## Post-publication checks

Native `8f47de2` passed the actual push-on-main
[CI](https://github.com/agent-teams-ai/sub2api-standalone/actions/runs/46267813336),
[native qualification and rollback reader](https://github.com/agent-teams-ai/sub2api-standalone/actions/runs/46267813315),
[security](https://github.com/agent-teams-ai/sub2api-standalone/actions/runs/46267813375)
and [CodeQL](https://github.com/agent-teams-ai/sub2api-standalone/actions/runs/46267813469).
Gateway `d685b13` passed post-main
[CodeQL](https://github.com/agent-teams-ai/account-gateway/actions/runs/46266518095).
Its four runtime qualification workflows run on pull requests or dispatch, not
push; their exact-source PR successes above are the runtime evidence. No extra
post-push runtime run is asserted. ReviewRouter CI remains in progress.

## Full E2E follow-up, 2026-11-29

The combined verifier source is `a6376004348ef281c068444621e0a8bcf062fbba`,
tree `90005552e1aa7d3700298f6e3e9acfb9f38612a3`, joining dependency `33879a45`
with the unchanged ten verifier/release files. The owner fixes include the
conflict-runtime artifact and three PostgreSQL fixture owners. The dependency
branch and its deployment record were not changed by this task.

At 16:04:39 UTC, a disposable PostgreSQL 17.12 run completed the actual joined
release sequence: all 175 exact migration blobs, maintained owner preparation,
production-shaped object ownership, canonical runtime grants including database
ACL, and the unchanged worker grant SQL with its guards. The exact generated
checker ran from stdin as real `reviewrouter_api` and `reviewrouter_worker` LOGIN
roles. Both healthy results passed. Revoking each role's required helper EXECUTE
produced `permission_missing` and exit 1; restoring it returned exit 0, for six
checker invocations. Five runtime roles were independently confirmed nonsuperuser,
without CREATEDB, CREATEROLE or BYPASSRLS; none owned either protected table.

The actual Prisma repository adapter then synchronized one repository as worker.
API helper calls resolved that repository and unselected it after the fixture
installation was removed. API direct RepositoryConnection UPDATE and worker
direct GitHubInstallation UPDATE both failed with SQLSTATE `42501`. The cluster
was stopped in cleanup. Cached Prisma 7.9.0 generation was used only after its
284 schema blocks matched the current schema semantically; it was not freshly
generated. Exact source blobs, SQL hashes and all six results are in the evidence
JSON. This is isolated real database/adapter execution, not an installed-fleet
observation or Docker orchestration.

The ingress follow-up adds a best-effort `reason: ingress` diagnostic to the
existing pre-parser 503 branch. The actual owning-file loopback test passed
(1 selected test; four database cases were deselected). It preserves the refusal
body, connection close, reservation lifecycle and zero authority/Gateway work,
including a throwing diagnostic sink. Both changed API files and their transitive
imports passed strict TypeScript 7.0.2 under the existing API config; ESLint passed.
Two full API local attempts were killed by the environment and are not PASS.
The regression was RED before this change.
This closes a diagnostic gap; it does not identify the live saturation cause.

[Skills browser run 46273420085](https://github.com/777genius/review-router-ai/actions/runs/46273420085)
completed 23/24 scenarios. The remaining two-tab Paths-generation case lost its
second dialog after an extra first-tab dashboard navigation triggered a Next dev
document reload. The fixture now closes its initial clean dialog and reopens
through the mounted dashboard. All generation/version/database/draft assertions
remain, with an additional guard for the second document. The complete browser
harness passed strict TypeScript 7.0.2 and the source change passed independent
review. The actual e04 browser job
[141409015911](https://github.com/777genius/review-router-ai/actions/runs/46282889578/job/141409015911)
completed all 24 scenarios at 17:05:20 UTC, with zero failures and zero skips,
including the two-tab generation case. It ran real Next/session/PostgreSQL with
the existing isolated GitHub App HTTP fixture. Local Chromium was unavailable;
this result is from CI. No retries, timeouts, skips or production UI behavior
were changed. The catalog sibling subsequently also passed. Required CI for the
complete source remains a separate gate.

## Restricted webhook and diagnostic continuation

The final audit of #1037 reproduced a separate repository-metadata failure using
a genuinely signed HTTP request, full migrations and canonical grants under the
actual API LOGIN. On the old adapter, the response was opaque 500, the receipt
became failed and the repository stayed unchanged because direct UPDATE was
denied. This establishes the current defect, not the cause of every historical
delivery. Migration 171 adds the bounded function described in the runbook; the
existing trusted handler retains payload interpretation and transactional policy.

The shared classifier also reproduced real Prisma 7.9 permission failures under
both API and worker LOGIN roles. SQLSTATE42501 was retained at the fixed
driver-adapter own-data path: the prior projection was unknown, and the new
projection is permission_denied/42501. Both prohibited model writes still failed.
The disposable PostgreSQL17.12 cluster was stopped after the two assertions.

The diagnostic tests passed the logger, HTTP privacy and existing worker suites
(51 assertions), the final HTTP privacy suite (9, including eight overlapping
assertions), and 13 selected API composition cases (34 deselected). Strict types
passed for five changed logger/route files plus imports, and seven-file lint and
formatting passed. The full API closure was killed by the local environment and
is not a typecheck PASS.

The updated verifier passed 37 CLI/transport/generated-artifact tests and strict
types on its four maintained files. All 18 maintained PostgreSQL assertions passed
on native PostgreSQL17.12 with real SCRAM LOGIN roles, zero failures and no pending
tests. Only Docker startup/port/cleanup transport was adapted; exact tests, checker
and migrations165/169/170/171 were unchanged. The cluster stopped in cleanup.
This result does not qualify the pinned Docker image.

The actual handler passed 29 existing unit cases. Its full local PostgreSQL run
passed 51 signed loopback HTTP cases and 26 fenced mutation cases, 77 total.
Nine new HTTP cases use the restricted API LOGIN; the 42 retained HTTP cases use
the existing owner composition, and the 26 fenced cases use an isolated owner
schema. In the nine restricted cases, API had no effective table/column UPDATE;
its bounded helper EXECUTE was available. The canonical worker role lacked that
EXECUTE in a catalog assertion; this HTTP suite opened no worker connection.
Coverage includes deleted/transferred/installation-mismatch/ambiguous-tie paths,
same-second partial masks under Asia/Tokyo, stale no-op, and rollback of repository,
identity and workflow effects on receipt completion failure. No live GitHub or
customer delivery was used. The private cluster was stopped.

## Source recovery before final qualification

The execution environment became unavailable after those database runs. Scoped
handler strict compilation had not returned a result, and the new canonical
grant lifecycle fixture had not executed. The source-bound results below now complete those local checks. Full exact-source
CI remains required; published e04 is separate from this follow-up.

Source recovery uses the exact e04 base and recorded successful edits. The SQL171
blob `11489e0a979fc268266d980914421627282b0b50`, checker source
`6231f08b59c79fb05761811dd29988b365495bd8` and maintained PG test
`4f0ebfd6ea3af843b3ae414816810abff58f4cf8` match the qualified bytes exactly.
Reconstructed handler/test formatting, API route/privacy/composition test files
and grant additions require fresh pinned formatting, strict types and
authoritative CI before main integration. Earlier
77/77 results describe the pre-interruption source; they are not a substitute
for checks on reconstructed bytes.

The two PostgreSQL shell fixtures now wait for TCP readiness at 127.0.0.1 instead
of the Docker entrypoint's temporary Unix-socket bootstrap server. The prior
#1040 job passed its core release-authority assertions, then failed on the first
psql call with the database shutting down. The correction keeps timeouts,
assertions and constraints unchanged. A requested old-job retry was rejected
because its parent workflow was still running; that request executed no test.

The shared legacy JavaScript files receive a localized extension of their existing
SQL role/catalog mechanism, including the exact migration and body pins. No new
JavaScript subsystem is introduced. Their existing type-coverage limitation
remains; new checker and maintained test logic use strict TypeScript, while actual
PostgreSQL contract execution remains required for SQL behavior.

## Final local qualification after recovery

At 17:49:24 UTC, the final natively formatted candidate completed a fresh
PostgreSQL17.12 SCRAM cluster with all 176 retained source migrations and an exact
checksum ledger. All 106 assertions passed: 51 signed loopback HTTP, 26 fenced
PostgreSQL and 29 handler unit cases. Nine HTTP cases use the canonical-granted
restricted API LOGIN; 42 retain owner/admin composition, and the fenced cases use
an isolated owner schema. The HTTP worker-role denial is a catalog check.

This cold start exposed a fixture prerequisite previously supplied by the earlier
cluster: the canonical generator references fixed support roles even for unique
API/worker profiles. The fixture now creates only missing support roles as
NOLOGIN without elevated attributes, tracks them and drops only its own roles.
It preserves pre-existing roles and all permission/transaction assertions.
Handler scoped strict TS7.0.2, lint and native formatting passed after this fix;
source did not change during the successful run and the cluster stopped cleanly.

The canonical grant contract completed at 17:40:06 UTC on PostgreSQL17.12 with
actual distinct LOGIN sessions. Modern and legacy repeat application, preconnected
gate closure/reopen, unexpected grantee and malicious-body refusal passed.
Four release/catalog suites passed 370 tests without skips. Guarded formatting,
11-file lint, three shell syntax checks, runtime JS parsing and the owning strict
emitter project passed. An additional strict scope for four old test files has
the same 20 diagnostics as exact e04, with no new diagnostics; that extra scope
is not recorded as a strict PASS.

The final diagnostics/checker source passed 102 selected assertions: verifier37,
logger19, worker24, HTTP privacy9 and API composition13; 34 other API tests were
deselected. Strict core and four-file checker scopes passed, as did native
formatting and lint. Real compiler parity confirmed artifact50c82bd. The previous
18 PostgreSQL verifier assertions remain bound to identical checker/test/SQL
blobs. Full API strict compilation remains an authoritative CI gate.

The existing explicit ci:github-hosted fallback now also routes Quality Gates to
ubuntu-latest. Its normal ubuntu-slim default, prerequisites, conditional guards,
timeout and aggregate assertions are unchanged. Forty CI-impact and three routing
tests, scoped strict types, native formatting and lint passed. This runner-choice
correction does not change protected checks or certify an older queued run.

See PR #1041 for the subsequently published head, final CI and main integration.
The evidence JSON preserves exact source blobs and qualification boundaries.
Staging and production remain pending until their separate authorized rollout.

## Joined 179-migration qualification

The #1040 owner integrated recovery main `ef1d8be5` in `f8670ac5`. This task adopts
that exact owner resolution alongside follow-up `7828774e`; it preserves all 178
owner SQL migrations and adds only immutable 171. All main-side interruption
scenarios, database execution budgets, relay policy and fixture corrections
remain present. Owner predecessor and whole-application-group checks are retained.

On 29 November 2026, 18:34–18:38 UTC the combined source passed:

- Fresh PostgreSQL 17.12 SCRAM and all 179 migrations: 110 assertions, comprising 55 genuine
  signed HTTP, 26 owner-schema fenced PostgreSQL and 29 handler unit cases.
  Nine HTTP cases use an actual restricted API LOGIN; 46 retain owner composition.
  Worker denial there is catalog-only.
- API/privacy/relay: 249 executed assertions: 13 selected API, 9 privacy, 226 owning
  relay and one ingress loopback case. 34 API and four PostgreSQL cases were not
  executed and do not count as PASS.
- Release/catalog: 518 assertions across eight files, with no skipped cases.
- The separate maintained runtime ACL fixture: 50 checkpoints on PostgreSQL 17.12 with
  actual distinct LOGINs and disposable trust authentication. Modern/legacy
  ownership, repeat grants, preconnected closed gates, reopen and durable tamper
  denial passed. This fixture does not claim full 179-schema coverage.
- CI impact 40 and routing 3; strict API scope of six roots plus transitive imports;
  three owning release/config/tooling projects; scoped native format/lint; and
  canonical conflict runtime generation parity.

Both PostgreSQL clusters stopped. The pinned Vitest 4.1.12/Vite 8.1.7 installation
used the current frozen lock. A freshly generated Prisma 7.9.0 client matches the
combined schema across 284 normalized blocks; the installed Gateway SDK 90739814c9e8
matches its 66 vendored files and lock integrity.

The evidence JSON binds these results to exact sources and both input commits.
Full API strict, current-head PR CI and normal main adoption remain separate.
The previous e04 CI was superseded; 338's successful rerun and 782's base 338 run
are predecessor evidence. See PR #1041 for subsequent source and CI results.
Staging and production remain pending; apply 169/170, then 171 and canonical grants
before adopting the new consumers/verifier.
