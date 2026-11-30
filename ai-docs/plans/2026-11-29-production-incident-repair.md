# Production incident repair and bounded diagnostics

Status: worker, Gateway and native diagnostics published; the dependent verifier, API diagnostics and fenced repository-webhook follow-up have completed local qualification. Current publication and CI are recorded on PR #1041; environment rollout remains pending.
Owner task: 2026-11-29 continuation of [investigation #1037](https://github.com/777genius/review-router-ai/pull/1037).

## Outcome and ownership

Make the remaining investigated failure paths diagnosable, complete the missing
runtime privilege verifier, and fix independently reproduced defects using the
existing handlers, recovery policies and provider owners. The user authorized
implementation, parallel work, ordinary direct-main publication and necessary
follow-up corrections. [PR #1040](https://github.com/777genius/review-router-ai/pull/1040)
is being completed by another agent: preserve its branch, migrations 169/170 and
deployment record, and do not duplicate its implementation. The later restricted
HTTP reproduction establishes a separate repository-webhook gap. Its additive
migration 171 and necessary extensions of shared grants/catalogs belong to this
follow-up; qualify them independently and preserve the dependency's closed gate.

Starting source: ReviewRouter main `cce1d07f35f8f502a7570dc25cd6da9266ec1255`;
investigation `40fd6eff7e708def5aea219cce0974973d703e0a`; ACL implementation
`e9f0cb939f3a24ead500d4d6e6d2733635b51558`. Re-read refs before publishing.
These identities describe inspected source, not installed production versions.

Use the adopted Engineering Quality Standard and repository AGENTS.md. New
maintained JavaScript-runtime logic is TypeScript, strictly checked with the
repository's TypeScript 7.0.2 compiler. Preserve frozen artifacts, pinned
contracts and existing module boundaries. No new feature package is necessary.

## Decisions and exclusions

- Extend existing logger and dependency ports. No new logging service, hosted
  subscription, Pino/OTel dependency, distributed tracing platform or new queue.
- One shared safe classification/projection mechanism; feature owners supply
  static operations/stages. Do not duplicate classifiers in every handler.
- Provider HTTP/classification stays in native (`sub2api-standalone`); Gateway
  carries validated contracts and correlation; ReviewRouter consumes those facts.
- Preserve dispatch/effect/closure distinctions. A 429, 502, timeout or closed
  transport does not by itself authorize repeating a provider invocation.
- Preserve tenant, identity, lease, idempotency and selection fences. No broad
  grants, deadline inflation, increased retry budgets or skipped failure gates.
- Do not mutate/replay/delete production events or recompute historical dossier
  digests as a shortcut. Existing operational recovery remains a distinct,
  evidence-backed action. Coordinate actual rollout with the existing owner;
  publishing source is not a deployment.
- No unrelated refactors, dependency upgrades, new dashboards or alert service.
  Add simple operator documentation and a bounded sanitized diagnostic path.

## Invariants and diagnostic contract

1. Observability must not change handler outcome or worker progress. A throwing
   sink, malformed exception, oversized value or unavailable exporter cannot
   turn successful work into failure, hide a real failure, or introduce retries.
2. Emit only known fields: stable event/category and operation/stage, service,
   timestamp, source revision if supplied by trusted composition, retryability,
   attempt/maxAttempts and duration when actually observed. Omit unknown data
   or explicitly classify it unknown; never infer a status from error prose.
3. Correlate the actual async event/intent/execution/request through trusted
   internal identifiers. Keep identifiers out of metric labels and avoid raw
   customer names. Validate any cross-process reference before projection.
4. Do not emit arbitrary error messages, objects, cause trees, SQL, stack text,
   URLs, headers, bodies, prompts, dossier bytes, installation credentials or
   private review content. Extract HTTP status/SQLSTATE only from explicit,
   bounded known shapes. Never invoke unknown getters/toJSON for diagnostics.
5. Keep existing persisted outbox codes, summaries and retry behavior compatible.
   Rich diagnostics are a separate projection; they are not new mutation authority.
6. Bound record size and accepted fields. Reuse the existing output path with
   no unbounded background queue. Any evidence export uses the same projection.
7. Application code owns its narrow diagnostic port; concrete logging and IO
   remain in adapters/composition. Domain logic does not depend on console/SDKs.

## Work packages and acceptance

### P0 — plan, critiques and source custody

- Read current refs, instructions and relevant gates; use an isolated branch.
- Independent round 1: critique ownership/scope and privacy/recovery/concurrency.
- Update this plan, then obtain independent round 2 on the revised plan.
- Commit and publish the reviewed plan before implementation. Use only normal
  fast-forward publication; preserve concurrent main changes. If GitHub requires
  PR checks, use one follow-up PR per affected repository without changing rules.
- Record actual source identity, review outcomes and delivery separately.

### P1 — shared failure diagnostics and conflict detection

Owners: existing platform logger, outbox application port and worker composition;
conflict-review keeps its operation names and domain decisions.

- Add a small pure projector/classifier behind the existing logging interface.
- Add an optional narrow outbox failure observer at the consuming boundary,
  passed through processOutboxBatch to executeClaimedOutboxEvent. The first
  implementation is strictly synchronous: no external exporter, queue or await.
  Worker composition supplies the concrete platform-logger adapter. Outbox
  domain/application do not import the platform logger.
- Harden the existing safeOutboxErrorSummary and preserveReconciliation reads
  against throwing getters/proxies before invoking the observer. Read bounded
  known data fields without evaluating arbitrary getters/toJSON; unavailable
  shapes use generic classification. Preserve ordinary known error semantics.
- A pre-settlement diagnostic describes handler failure and intended disposition,
  not a durable retry/dead letter. Emit actual settlement outcomes only after the
  repository returns them. Sink failure never replaces a storage/handler failure.
- Wire the actual worker composition; a tested helper that is not wired is not done.
- Tag repository lookup, rollout lookup, PR listing, workflow capability,
  PR read, attempt persistence, dispatch and settlement boundaries as applicable.
  Do not change known ignored/mergeability/duplicate/nonce behavior.
- Stage hooks pass through the original error identity and preserve code,
  retryable and reconciliation hints; do not wrap every error in a fresh Error.
- Make existing conflict success logging best effort. A throwing logger after
  successful dispatch must not cause outbox retry or a second dispatch.
- Distinguish two identical generic failures at different boundaries using only
  safe fields. Retain bounded SQLSTATE/HTTP categories without raw exceptions.
- Qualify existing conflict behavior with injected failures before making a
  semantic fix. Repair only a reproduced failure and add its regression here.
- Add concise operator instructions: how to select a source/event/request and
  distinguish retries, dead letters, ignored work and incomplete executions.

Acceptance: synthetic handler -> real outbox orchestration -> worker diagnostic
adapter -> captured output demonstrates correlation and retry/dead-letter parity.
No secret canary occurs in output or persisted summaries. Throwing/proxy/cyclic
exceptions and sink failures preserve the original work outcome. Existing
conflict and outbox privacy/concurrency suites still pass.
Include successful conflict dispatch with a throwing success logger, permanent
failure, storage transition failure and stale-claim settlement. Verify no false
durable-transition assertion and no loss of the original retry/error semantics.

The final audit extends the same shared classifier to the central GitHub webhook
failure boundary. Actual Prisma 7 model errors retain SQLSTATE at the fixed
`meta.driverAdapterError.cause.originalCode` own-data path. Keep that extraction
bounded and shared; do not copy classifier policy into individual handlers.

The API composition emits known HTTP-adapter phases, an allowlisted event/action
and a SHA-256 delivery-header reference after signature and payload validation.
The header is outside the body signature, so its hash is correlation, not
authentication. Preserve the opaque response, error-level message/code and
zero-argument legacy callback even when a diagnostic sink throws. Do not infer
a committed effect, retry or receipt transition from this record.

Acceptance: actual Prisma permission failures under API and worker LOGIN retain
denied writes while projecting permission_denied/42501. HTTP privacy and API
composition tests cover trusted/invalid phases, hostile values, throwing sinks,
legacy callbacks and the unchanged response. The new diagnostic participates
in the restricted-role signed HTTP regression for migration 171.

Budget: shared core 205–360 source / 250–450 test LOC; per-conflict stages
80–150 / 140–240. Generic classification is counted only in the core.

### P2 — current privileges and historical operational failures

Owner: runtime privilege verifier, its tests and the scoped release verification
invocation. The production release script copies only
`check-runtime-db-privileges.mjs` bytes and runs them via
`node --input-type=module -` inside `/app`. Keep this self-contained stdin artifact,
generated reproducibly from strictly checked TypeScript; `pg` remains its only
external runtime dependency. Do not introduce relative imports into the transported
artifact. Include a generated-artifact equality check.

The approved `release.sh` follow-up checks the inspected API container and then
the inspected worker container using the same checker bytes and each role's
explicit `REVIEW_ROUTER_EXPECT_DB_ROLE`. An API failure stops before the worker
probe; either role's nonzero result prevents readiness verification. This changes
the invocation coverage while preserving the stdin transport and #1040 ACL order.

- Add API and worker function-EXECUTE requirements for the three #1040 helpers.
- Require the additive migration 171 repository-webhook helper for API and shared
  roles; deny worker EXECUTE. Missing adopted capability is a failed check, not
  optional compatibility. Keep the original 169/170 role matrix unchanged.
- Distinguish genuinely missing capability from direct mutations intentionally
  denied by the security contract. Verify those denials where applicable.
- Implement/test P2 in parallel, but publish its required helper checks only
  after #1040 is actually integrated into main. This source has one explicit
  expected ACL contract; no runtime fallback to a weaker baseline and no feature
  flag. Missing helper signatures after that adoption are an error, regardless
  of observed migration state. Older releases retain their own verifier source.
- Dedicated API requires resolution-lock/removal EXECUTE and must have no
  effective UPDATE privilege on any RepositoryConnection column. Worker requires
  inventory and resolution-lock EXECUTE while its intentional GitHubInstallation
  direct-write restrictions remain intact. Removal remains API-only. This follows
  the corrected #1040 contract at `1a80dd0a29d010af010d403e91acfb3e512300c1`. Shared self-hosted reviewrouter may lawfully be
  table owner: verify required operations without imposing SaaS-only negative
  owner constraints. Unknown roles never implicitly become shared roles.
- Distinguish missing_capability, permission_missing and unexpected_authority;
  include column-level and inherited grants in effective privilege checks.
- Report current privilege results separately from historical permission dead
  letters, retaining a nonzero outcome for unresolved required operational state.
- P2 reports currentPrivileges and historicalPermissionFailures separately. It
  never marks an old event reconciled or excludes it for a later processed event.
  Historical unresolved failures retain nonzero status. Operational inventory,
  generation, eligibility and identity verification remains an evidence-backed
  recovery procedure recorded separately, without a new automatic ledger.
- Do not change #1040 migration SQL or deployment process. Run a fixture against
  the actual helper signatures while keeping that candidate read-only.

Acceptance: restricted API/worker LOGIN roles, missing helper/EXECUTE, unexpected
direct mutation authority, wrong expected role, shared role, unreadable outbox,
current-clean/historical-red and current-red cases have distinct safe results.
Use disposable PostgreSQL for permission semantics, not a mocked PASS.
Execute the transported artifact from stdin in another working directory. Test
connection/query failures without raw errors or credentials and verify connection
cleanup. Include maintained TypeScript and tests in tsconfig.tooling.json under
the real TypeScript 7.0.2 gate. Use #1040 helper SQL as read-only fixture input;
do not maintain another implementation or report absent fixtures as a skipped PASS.

Revised budget: 100–180 maintained source / 180–320 tests, including structured
reporting and stdin compatibility. Count generated .mjs separately, not as a
second handwritten implementation. Reuse the existing CLI tests and fixture.

### P3 — native/Gateway request correlation

Owners: `agent-teams-ai/sub2api-standalone` native response failure emission and
`agent-teams-ai/account-gateway` closed native diagnostic projection. Inspect
current main and existing changes before choosing an exact delivery base.

- Carry the already validated transport request reference through native request
  context to failure emission. Do not accept it from provider content or headers.
- Cover both responses.go failure emission and the legacy/chat failure emitter
  in `native_gateway_legacy_validation.go`; NVIDIA chat uses the latter. Validate
  exactly the existing identifier contract: `/^[A-Za-z0-9_.:-]{1,128}$/`.
- Extend the Gateway closed parser for this field, preserving older records and
  rejection of malformed/extra fields, bounds and backpressure behavior.
- Qualify and deliver the Gateway optional-field reader before the native emitter:
  an old strict reader drops a new record with request_ref. Old-record support
  alone is not compatibility with an old reader. Record this rollout order.
- Qualify two interleaved requests, including HTTP 429/502, to prove diagnostics
  can be joined without timing guesses. Preserve effect/closure/retry outcomes.
- Exercise the existing confirmed OpenRouter quota path and unknown-effect path
  before changing propagation. Add only a demonstrated missing link.
- Existing Action quota/incomplete messaging stays authoritative. Test delivery
  of those facts; do not duplicate provider-specific policy in ReviewRouter.

Acceptance: native failure -> Gateway sanitizer -> safe recorded request reference,
with distinct concurrent identities, malformed/reference-injection rejection,
bounded records, old-record compatibility and no replay permission changes.
Use actual private HTTP ownerIngressFixture for two interleaved 429/502 requests,
one upstream invocation per request and unchanged effects. Capture process stderr
in the existing subprocess fixture; do not replace global os.Stderr in parallel
tests. Use native's pinned Go 1.27.4, Gateway Node/pnpm/TypeScript pins and verified
toolchain inputs; a binary named go is not version evidence.

Budget: 60–120 source / 120–220 tests for correlation. A proven propagation fix
may add 160–350 / 250–500; this is conditional, not mandatory new code.

### P4 — projections, retention, intents and relay: reproduce before changing policy

- Projection: verify #1040's failed-watermark transaction rollback explains the
  missing projection mechanism. Reuse existing sync requester and policy. If a
  separate ordering defect reproduces, add bounded deduplicated reconciliation
  with removed/ineligible handling (100–200 source / 180–320 tests). Inventory
  repair never silently replays an old review request or ignores current identity.
- Repository webhooks: reproduce the canonical API role's denied direct
  RepositoryConnection UPDATE through a genuinely signed loopback HTTP request.
  Add `000171_repository_webhook_mutation_authority`; preserve migrations169/170.
  Route all three existing fenced update sites through one bounded SQL helper:
  metadata, deletion and authority revocation. Do not grant API table writes.
  Require exact receipt/payload/target, live fence and existing effect transaction,
  nullable binding/timestamp/selection CAS, closed metadata or unselection only.
  Trusted TypeScript retains payload/preimage/time policy, identity rotation and
  workflow invalidation in the same transaction. The marker relies on the outer
  custody locks and final lease check, not independent compromised-role protection.
  Extend canonical grants, body/owner validation, durable pre-deny, closed gate,
  exact migration catalogs and fixture owners. Include real API LOGIN positive
  HTTP cases and rollback, malformed/CAS/stale/expired/outside-effect negatives,
  modern and qualified legacy owners, inherited/preconnected closed-gate denial,
  tampered function/backing authority, and repeated grant application.
- Retention: preserve existing per-record isolation, backoff and all pruning
  phases. The [2026-11-20 recovery record](../deployments/2026-11-20-expired-turn-recovery.md)
  already identifies canonical-form drift for the recorded 42-row cohort:
  restoring the two legacy turn-budget fields matched every stored digest.
  Reconcile today's rows, schema and unresolved relay custody against that
  historical receipt. The owning schema/custody decision remains unresolved;
  this diagnostics task does not authorize destructive cleanup or re-signing.
- Before a compatible legacy read/repair implementation, freeze source-bound
  synthetic canonical bytes and verify the expected digest independently of the
  current canonicalizer. Keep private production data out of fixtures and logs.
  The prior 100–250 source / 180–350 tests estimate covers only a bounded
  historical audit/repair path after the schema/custody choice; it is not an
  estimate for adopting the legacy v4 schema or bypassing its unresolved fences.
- Intents: preserve intended deadline/attempt/runner-wait outcomes. Verify current
  revision, cancellation, definitely-no-effect and unknown-dispatch cases. Change
  logic only for a reproduced defect (80–180 / 150–350 conditional).
- Relay: reuse existing capacity/reclamation and #1021/#1028 recovery work. Verify
  reservation release, bounded cleanup, refusal of uncertain replay and distinct
  failure reporting. A reproduced local leak/race is 60–150 / 150–300 conditional.
- Old unfenced webhook receipts remain outside automatic replay. Record their
  unresolved provenance honestly; #1027 is not permission to adopt legacy effects.

Acceptance: each finding ends with a tested fix, proof that current behavior is
intentional/already implemented, or a precise missing-evidence requirement. Do not
label a private historical record repaired from synthetic tests or clean source.

### P5 — verification, independent review and delivery

- Use pinned Node/package manager/compiler; inspect resolved TypeScript version.
- Run focused risk-based suites and strict types for all changed source/tests.
  Run real PostgreSQL fixtures for privileges and actual native/Gateway fixtures
  for correlation. No live provider credentials or customer requests in tests.
- Run repository formatting, lint and architecture checks for the changed scope,
  the documented preflight, and applicable full/CI gates. Missing tools, skipped
  suites and queued checks are not PASS; complete available work while waiting.
- Independent reviewer inspects exact final diff, privacy, failure semantics,
  source wiring and negative tests. Fix material findings and obtain APPROVED.
- Re-read main, integrate concurrent changes without rewriting others' commits,
  repeat checks only for concrete changed risks, then publish through the permitted
  normal route. User-authorized direct-main push does not disable GitHub controls.
- Update the deployment registry for this task with actual per-repository source,
  test evidence and pending rollout. Never mark staging/production deployed from
  source publication. Coordinate #1040 sequencing through the existing record.

## Cost and quality judgement

The first useful verified package is about 445–810 source and 690–1230 test LOC.
The broader 1,100–2,400 source / 1,900–3,700 test envelope is conditional on finding
all independent local defects and doing expanded diagnostic handoff; it is not a
target or permission to invent features. Reuse shared schemas and fixtures.

| Scope                              | Complexity (higher = more burden) |    Achievable reliability |          Confidence |
| ---------------------------------- | --------------------------------: | ------------------------: | ------------------: |
| Bounded logger + stage diagnostics |                              5/10 |                      8/10 |                8/10 |
| Runtime capability verifier        |                              4/10 |                      9/10 |                8/10 |
| Native/Gateway correlation         |                              5/10 |                      8/10 |                8/10 |
| Historical data/root-cause repair  |                              6/10 | 8/10 within proved format | 5/10 until evidence |

These are engineering judgements, not measured availability. The expected benefit
is practical debugging from stage + category + request/event reference, without
operating another service. Backend adoption is deferred until an actual collection,
retention or query requirement cannot be met by the existing operator path.

## Critique and execution record

- Round 1: three independent agents reviewed ownership, operational/privacy and
  provider integration. Accepted corrections: protect existing error reads;
  prevent successful dispatch from failing due to logging; explicit synchronous
  observer/settlement semantics; preserve stdin verifier transport via generated
  artifact; gate helper expectations on actual #1040 integration; role-specific
  negative privileges and historical reporting; cover both native emitters;
  validate exact identifier contract; Gateway-first delivery and subprocess tests.
- Round 2: APPROVED independently by the ACL/verifier reviewer, the diagnostics
  and recovery reviewer, and the native/Gateway reviewer. No remaining critical
  or major plan findings. Review identities refer to this task's independent
  agent workstreams; they are not GitHub user approvals or CI results.
- Plan publication: `3eb4b06774cc5a64c71a543bb69e7d2bb651a281`, on main.
- ReviewRouter implementation source: `2d724b407ceefd6f8ea043b3c49ac536eb4e3e8f`;
  its tree matches the locally qualified tree exactly.
- P1: 93 tests in five suites passed; strict TypeScript 7.0.2 passed for logger,
  outbox, conflict-review and worker. Scoped lint/format and architecture checks
  passed. After a test-only lint correction, the worker's 24 tests passed again.
- P2: 34 CLI/transport/generated-artifact tests passed. All four maintained P2
  TypeScript files passed strict compilation; source and generated artifact lint
  passed. Sixteen real LOGIN assertions passed on isolated PostgreSQL 17.12 with
  exact #1040 SQL `1a80dd0`. Only fixture transport/path was adapted from Docker
  to a private native cluster; Docker orchestration itself remains a CI gate.
- P4: 90 existing tests in eight suites passed for ingress, retention, intent
  deadlines/cancellation/unknown outcomes, quota coverage and relay closure.
  Historical dossier records were not repaired. The existing November 20 record
  establishes legacy turn-budget canonical drift for its 42-row cohort; current
  production state and the owning schema/custody resolution remain unverified.
- P3: Gateway main is `d685b131ab83383b23408612ab085d6a977c48a7`; all four
  exact-source qualification workflows passed, including both required Node lanes.
  Native main is `8f47de2ca2b7d1ab7e596188869c8521526dd241`; CI, native
  qualification and security workflows passed. Go 1.27.4 executed the real private
  HTTP/race and NVIDIA legacy/chat tests. Earlier local compilation memory failures
  remain recorded and are not test results. Three actual emitted JSON records match
  the Gateway fixtures across every field. After executor recovery, those captured
  bytes passed the exact Gateway parser as one chunk, seven-byte chunks and
  one-byte chunks, preserving all three records and every field. See the deployment
  task for exact run links and proof boundaries.
- Independent source reviews: P1, final P2 and P3 APPROVED. These do not replace
  exact-source CI or a GitHub reviewer submission.
- Earlier full tooling attempts hit the local memory limit. After executor
  recovery, exact integration source `8d4854432c806ddc511a3d065aaf032f5f8aa1c8`,
  tree `4161aa83ec13db2f5314bfae8255aa08569909c8`, passed the full
  `tsconfig.tooling.json` check with TypeScript 7.0.2 and Node 24.21.0 after the
  normal shared-package build. Both commands exited zero, and the source tree
  remained unchanged. All four updated documents passed formatting. This actual
  result supersedes the local tooling limitation; full CI still remains required.
  No skipped or killed run is PASS.
- Worker diagnostics were published at `6dcf6e1c924f0d6bfcf152f9830a0537987e3663`
  through the user-authorized normal direct-main route. Gateway then native source
  publication is complete. ReviewRouter full CI continues; its outcome is not
  claimed from scoped local tests.
- P2 main adoption still waits for actual #1040 integration, with no weaker runtime
  fallback. The combined qualification branch includes main's worker source and
  #1040 `6ca9af0f68721f771723532017dbd8911497022b`. That owner corrected two
  stale SQL-shape tests and added explicit installation-helper revocation to the
  closed ACL gate. The helper migrations, normal grants and P2 role matrix remain
  unchanged from the qualified `1a80dd0` contract. This task's sixteen PostgreSQL
  assertions do not qualify the new closed-gate lifecycle; its pinned PG17 CI
  remains the dependency owner's required proof.
- Production: unchanged; no mutation or replay authorized by this source-only step.

### Full E2E continuation

- The combined verifier/release source is `a6376004348ef281c068444621e0a8bcf062fbba`,
  tree `90005552e1aa7d3700298f6e3e9acfb9f38612a3`, incorporating #1040
  `33879a45a3afa244fe12b8d6a43e23b0e73180f9` without changing that owner's branch.
- The complete 175-migration PostgreSQL 17.12 fixture, unchanged canonical and
  worker grants, actual checker stdin under API/worker LOGIN, and real Prisma
  repository inventory passed. Six checker probes cover both healthy roles and
  EXECUTE revoke/restore. API and worker forbidden direct writes return 42501.
  Full SQL/source hashes and evidence boundaries are in the deployment record.
- A missing pre-parser ingress saturation diagnostic is now covered by the
  existing actual loopback test, including throwing-sink and reservation cleanup
  assertions. The diagnostic does not establish a live leak or change admission.
- The one failed Skills browser scenario is corrected at fixture setup: reopen
  the first dialog without a second dashboard navigation after creating the
  second tab. Existing generation/version/draft/DB assertions are preserved and
  both documents are guarded. Full strict harness types and independent review
  passed. CI on e04 completed all 24 real Next/session/PostgreSQL scenarios with
  zero failures/skips, including the corrected two-tab case. Its catalog sibling
  also passed. Required CI and the additive webhook follow-up are separate gates.
- No legacy42 data repair, new observability service or production rollout was
  performed. Ordinary source integration follows actual #1040 main adoption;
  current CI, source publication and installed-environment verification remain
  separate facts.

### Additive webhook qualification and executor interruption

The restricted-role baseline returned opaque HTTP500 with a failed receipt and
unchanged repository. The new implementation passed 29 existing unit cases and
77 real PostgreSQL cases: 51 genuine signed loopback HTTP scenarios and 26 fenced
mutation cases. The latter include malformed/proof/CAS failures, absent effect
transaction, foreign target and lease expiry. HTTP cases cover canonical API LOGIN,
all revocation paths, same-second partial masks under Asia/Tokyo, stale no-op and
repository/identity/workflow rollback when receipt completion fails.

The verifier passed 37 CLI/transport/artifact tests, strict types on four maintained
files, and all 18 unchanged maintained PostgreSQL assertions under real SCRAM LOGIN.
The migration and checker/test blobs are recorded in the evidence JSON.

The executor disconnected after these runs. Handler scoped strict compilation had
not returned a result; new canonical grant lifecycle qualification had not run.
Recover source only from the exact published base and recorded successful edits.
A matching Git blob preserves an earlier source qualification; reconstructed bytes
without an original hash require fresh CI. Do not turn the interruption into a
PASS, weaken tests, alter protected checks or merge an unqualified candidate.

### Completed qualification after source recovery

The recovered, natively formatted source passed a fresh empty PostgreSQL17.12
cluster with all 176 source migrations: 51 genuine signed HTTP cases, 26 fenced
PostgreSQL cases and 29 handler unit cases, 106 total with no failures or skips.
Nine HTTP cases use an actual restricted API LOGIN; 42 retain the owner
composition. Worker denial in the HTTP suite is a catalog assertion. Separate
verifier and classifier fixtures exercised actual worker LOGIN sessions.

The canonical grants contract passed modern/legacy repetition, preconnected
closed-gate denial and reopen, unexpected grantee and malicious-body durable
denial. Four release/catalog suites passed 370 tests. The owning emitter project
passed strict TS7; an extra four-test-file scope retains the same 20 pre-existing
diagnostics as exact e04, with no new diagnostics. It is not a full strict PASS.

Fresh diagnostics/verifier qualification passed 102 selected assertions, native
formatting and lint. Core diagnostic and four checker files passed strict types;
real compiler parity confirmed the generated artifact. The final handler and
maintained PostgreSQL files also passed strict types, lint and formatting.

The Quality Gates aggregator now honors the existing ci:github-hosted label,
preserving its normal ubuntu-slim default and all gate semantics. Forty CI impact
and three routing tests, scoped strict types, lint and native formatting passed.
These are local source-bound results. Complete the ordinary PR checks and main
integration; none of these records asserts a production deployment.

### Joined qualification after the recovery main update

Main advanced to `ef1d8be52b7a52ba9aef342e390a55620b8ab7df` through #1021.
The #1040 owner independently integrated it in
`f8670ac56be099f79feabc533c653de0209c7485`; this task preserves that resolution
and combines it with published follow-up `7828774e20ac513e6056500681e786f6d4a4668c`.
Every one of the owner's 178 migration SQL blobs is unchanged. Migration 171 is
the only addition, giving 179. Its exact checksum and immediate 170 predecessor
extend the unchanged owner chain 170/169/168 and complete-group validation.

The combined schema changes four Prisma blocks. A new Prisma 7.9.0 client was
generated and matched all 284 normalized blocks. Node 26.11.1, pnpm 11.28.7,
Vitest 4.1.12 and Vite 8.1.7 match the current lock. The installed Gateway SDK 90739814c9e8
matched all 66 files and the vendored lock integrity. The previous cache and
frozen 782 source remained intact.

Fresh qualification on 29 November 2026, 18:34–18:38 UTC:

| Scope                          | Executed result               | Boundary                                                                                |
| ------------------------------ | ----------------------------- | --------------------------------------------------------------------------------------- |
| Repository HTTP/fenced/handler | 110 PASS, zero failed/skipped | All 179 migrations on new PostgreSQL 17.12; 55 signed HTTP, 26 fenced PG, 29 unit       |
| API/privacy/relay              | 249 PASS                      | API 13, privacy 9, relay 226, ingress loopback 1; 38 additional cases were not executed |
| Release/catalog                | 518 PASS, zero failed/skipped | Eight focused files; complete-group and predecessor negatives retained                  |
| Runtime grants                 | PASS, 50 checkpoints          | Separate real LOGIN modern/legacy/closed-gate/tamper fixture; disposable trust auth     |
| CI impact/routing              | 43 PASS                       | Impact 40, routing 3; scoped strict also passed                                         |

Of 55 HTTP cases, nine use the canonical restricted API LOGIN and 46 use owner
composition. Worker denial in that suite is catalog-only; the separate grants
fixture uses actual worker LOGIN sessions. Both disposable PostgreSQL clusters
stopped. Neither grant-fixture execution nor the earlier 18 native verifier cases
is relabelled as a complete 179-migration Docker qualification.

Strict TS7 passed for six explicit API/handler/relay/test roots with transitive
imports, retaining strict, noUncheckedIndexedAccess and exactOptionalPropertyTypes.
The release-rollout, review-config and hosted-pool-operations projects also passed.
Scoped lint/native formatting and canonical conflict-artifact parity passed.
Full API strict and the ordinary current-head CI remain independent gates.

Earlier 176/106, 102 and 370 results stay as dated source-bound evidence. The old
e04 main CI was automatically cancelled when 782 superseded it. Dependency 338's
PG17 rerun completed successfully; it does not qualify new owner f867. Current
source publication, subsequent CI and main adoption are tracked on PR #1041.
Staging/production remain pending their separately authorized rollout.
