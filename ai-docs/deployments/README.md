Warning: truncated output (original token count: 39449)
Total output lines: 1005

# Deployment tasks

Keep one Markdown file per task whose implementation still needs deployment or
environment work. This includes ordinary code rollout, migrations, configuration,
data conversion, feature activation, and verification. Agents create or update
the record with the implementation and leave it ready for the next deployment.
Documentation-only changes with no environment work do not need a task record.

The [release process](../operations/07-environments-and-release-management.md)
remains authoritative for release gates, migration order, approvals, and tags.
Task files add feature-specific instructions and actual environment evidence.
They do not grant deployment permission or replace existing operational runbooks.

## Implementation reconciliation (2026-12-06)

This bounded reconciliation covers the 23 PRs merged from 2026-11-29 through
2026-12-06 into inspected main
`2361e8cc5eb5a3906c972b3eb64f127d5f44022e`, plus the two related open candidates
below. All 13 pre-existing deployment records dated in that window are indexed.
[CI on that main snapshot](https://github.com/777genius/review-router-ai/actions/runs/47628966154)
completed SUCCESS, 15/15 jobs in physical attempt 1. Retained Identity and
capacity executions keep their separate source bindings in the
[final qualification snapshot](2026-12-03-review-relay-scalability.md#final-implementation-and-qualification-2026-12-06).

Use this checkpoint for merged-source status. Historical failed runs and
source-specific acceptance gaps below remain evidence with their original
boundaries; current aggregate CI does not complete every task-specific canary,
Identity activation prerequisite or capacity criterion. Actual environment
versions, installation and feature acceptance remain owned by each task record.

| Delivered scope                              | Merged PRs and merge commits                                                                                                                                                                                                                                                                                                                                                                               | Deployment record / remaining distinction                                                                                                                                                                                                                                                                                                |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository tooling follow-up                 | [#1002](https://github.com/777genius/review-router-ai/pull/1002) `56a8b27c`                                                                                                                                                                                                                                                                                                                                | [Scoped modular refactor](2026-11-25-scoped-modular-refactor.md); the former Draft is merged. Repository tooling does not add a separate service rollout.                                                                                                                                                                                |
| Scale, webhook and review recovery           | [#1021](https://github.com/777genius/review-router-ai/pull/1021) `ef1d8be5`; [#1028](https://github.com/777genius/review-router-ai/pull/1028) `156e7551`                                                                                                                                                                                                                                                   | [Scale/recovery](2026-11-27-scale-and-recovery.md) and [review failure fixes](2026-11-27-production-review-failure-fixes.md). Reconcile the recorded migrations, actual installed source and remaining feature acceptance. #1028 adds no first-parent tree delta beyond the already integrated changes.                                  |
| Identity runtime increments                  | [#1039](https://github.com/777genius/review-router-ai/pull/1039) `2e6850ac`; [#1047](https://github.com/777genius/review-router-ai/pull/1047) `c908e781`; [#1057](https://github.com/777genius/review-router-ai/pull/1057) `ee68af14`                                                                                                                                                                      | Existing [R2](2026-11-28-identity-r2-persistence.md), [actual Web](2026-11-29-identity-actual-web-composition.md), [social sign-in](2026-12-01-identity-social-sign-in.md) and [adoption](2026-12-04-shared-identity-adoption.md) records retain migration, packaging, live client and activation gates.                                 |
| Identity qualification tooling               | [#1038](https://github.com/777genius/review-router-ai/pull/1038) `cce1d07f`; [#1058](https://github.com/777genius/review-router-ai/pull/1058) `ca7833e0`; [#1061](https://github.com/777genius/review-router-ai/pull/1061) `bc60ce4a`                                                                                                                                                                      | Test/harness delivery; no separate production activation. [R0](2026-11-28-identity-r0-compatibility.md) and [actual Web](2026-11-29-identity-actual-web-composition.md) preserve their qualification boundaries.                                                                                                                         |
| GitHub authorization-webhook correction      | [#1044](https://github.com/777genius/review-router-ai/pull/1044) `c137c713`                                                                                                                                                                                                                                                                                                                                | [R4 API follow-up](2026-11-29-identity-r4-github-consent.md#merged-api-follow-up-non-expiring-authorization-grants): ordinary API code rollout; no new migration or central Identity activation.                                                                                                                                         |
| Runtime permissions and incident diagnostics | [#1040](https://github.com/777genius/review-router-ai/pull/1040) `fa3df7eb`; [#1041](https://github.com/777genius/review-router-ai/pull/1041) `68854b7f`; [#1042](https://github.com/777genius/review-router-ai/pull/1042) `7ac412b8`                                                                                                                                                                      | [ACL repair](2026-11-29-review-runtime-acl-repair.md), [incident diagnostics](2026-11-29-production-incident-diagnostics.md), [retained sessions](2026-11-29-relay-retained-session-saturation.md) and the later [paired 246 evidence](2026-12-01-paired-action-246.md) retain actual installation and unresolved acceptance separately. |
| Paired Action qualification/handoff          | [#1045](https://github.com/777genius/review-router-ai/pull/1045) `01405fdb`; [#1048](https://github.com/777genius/review-router-ai/pull/1048) `af817f36`                                                                                                                                                                                                                                                   | [Paired Action 246](2026-12-01-paired-action-246.md); these SaaS increments change the CI producer pin/handoff, not SaaS runtime code or schema. Existing public Action and production evidence keeps its original dates.                                                                                                                |
| Review pause                                 | [#1054](https://github.com/777genius/review-router-ai/pull/1054) `e44b4c62`                                                                                                                                                                                                                                                                                                                                | [Pause record](2026-12-03-review-scheduling-pause.md): reconcile migration `000173`, coordinated API/worker/Web delivery and the environment canary.                                                                                                                                                                                     |
| Relay/recovery Stage A                       | [#1056](https://github.com/777genius/review-router-ai/pull/1056) `83a5f96f`                                                                                                                                                                                                                                                                                                                                | [Relay record](2026-12-03-review-relay-scalability.md): API/worker/Web, finite laboratory acceptance with retained incomplete bursts; staging/production unverified.                                                                                                                                                                     |
| Documentation and investigation              | [#1037](https://github.com/777genius/review-router-ai/pull/1037), [#1043](https://github.com/777genius/review-router-ai/pull/1043), [#1049](https://github.com/777genius/review-router-ai/pull/1049), [#1050](https://github.com/777genius/review-router-ai/pull/1050), [#1053](https://github.com/777genius/review-router-ai/pull/1053), [#1060](https://github.com/777genius/review-router-ai/pull/1060) | No separate runtime deployment. Historical rollout receipts and investigation proposals do not implement an additional runtime fix.                                                                                                                                                                                                      |

Candidates that were open in the inspected main snapshot:

- [Web feature slices #1055](https://github.com/777genius/review-router-ai/pull/1055)
  now has its [deployment handoff](2026-12-03-web-feature-slices.md). Source
  qualification and the owning merge approval remain required; main2361 evidence
  does not qualify the open refactor.
- [Identity production composition #1059](https://github.com/777genius/review-router-ai/pull/1059)
  was open in that snapshot and subsequently merged on 2026-12-06 at
  21:09:21 UTC as `2624f566c2881612c6bbc5c58d9134c256611bf9`.
  Its [adoption record](2026-12-04-shared-identity-adoption.md) tracks
  the R6 composition and its separate source qualification and rollout gates.
  Checked-in Web/worker deployment selections remain native; staging and
  production activation remain pending.

## Task records and retained checkpoints

Historical task records retain their original source and verification timestamps.
The current qualification checkpoint is recorded first below; older results are
not transferred to later source revisions.

[QASPA landing by IP](2026-12-12-qaspa-landing-by-ip.md) serves the QASPA static
landing from the production host at its IP until a domain is attached;
`deployed` (`28851407e`).

[Home FAQ code backdrop](2026-12-12-home-faq-code-backdrop.md) makes the home
FAQ full width with the code animation behind it; Web-only, reported installed as RR `6566d34c`; verification remains.

[Sign-in false error](2026-12-12-signin-false-error.md) redirects a browser that already has a session instead of showing "Sign-in didn't finish" after a repeated sign-in. Reported production release `9fc82926`; current version and final fix need verification.

[Account settings sections](2026-12-12-account-settings-sections.md) turns the
account area into a dashboard-style section menu and merges `/connections` into
it. Production has RR `00184c62` installed; remaining signed-in checks are tracked in the task.

[Account page and login-method management](2026-12-12-account-page-login-methods.md)
adds `/account` with login-method links to the Identity console and per-provider
repository sync status; Web-only, `deployed` to production as RR `5385caf2`.

[Progress budget clock precision](2026-12-07-progress-budget-clock-precision.md)
tracks [#1072](https://github.com/777genius/review-router-ai/pull/1072), whose
separately qualified source was `bc4790450e9caf118542f3b91c32361a3a0eb0e7`,
based on main `196d56846c9c3c0de176b070f9c55bdfe226a4ea`. The two-parent
integration retains the original precision-fix source as its second parent;
the PR's five-file diff is limited to the worker budget implementation, its
store and production-E2E tests, and the deployment record/registry. The
[progress budget deployment record](https://github.com/777genius/review-router-ai/blob/2f25b469d747dbdc9d5c74b85421f8bc9677ef6d/ai-docs/deployments/2026-12-07-progress-budget-clock-precision.md)
is pinned to the commit that contains the record. It links implementation PR
#1072 and commit `003ce309` separately from any release or deployed version.
Its rollout section now specifies measurable database, retry-deadline,
rate-limit and GitHub-write outcomes. The latest test-only follow-up retains
the post-lock `updatedAt` assertion; the independent upper-half SQL control
continues to demonstrate the raw `TIMESTAMP(3)` rounding boundary.

The historical [Skills/Catalog run on the prior source](https://github.com/777genius/review-router-ai/actions/runs/47859635479)
failed two account-model browser assertions. Trace follow-up established that
the Grok provider row had persisted despite the missing saved-dialog heading;
for deletion, the Gateway disable request arrived 112 ms after the last
fixture-stat poll. Neither historical observation is treated as a current
source result.

Earlier #1072 qualification checkpoint — 2026-12-08 (superseded)

The first exact-head run on `bc4790450e9caf118542f3b91c32361a3a0eb0e7`
had a mixed initial result: Skills/Catalog, Memory, P115 and Relay passed;
Unified OCR's first attempt passed 15/16; Identity R0 and several core jobs were
still queued. The subsequent job-only OCR retry passed 25/25, Identity R0
completed SUCCESS, and Core CI attempt 2 completed its Source and Certification
retry successfully. The final Core CI result remains FAILURE solely because
Static Checks failed on inherited Prettier formatting. The integration qualification requirements are recorded in the checkpoint
immediately below. This historical paragraph is not a current status summary.

### Integration and deployment handoff checkpoint — 2026-12-09

The inspected main was `ad0e9f51017839ff9f2896d0b97915aa75b42247` after #1082.
The #1082 adoption record requires reuse of the already-hosted shared Identity
service, operator readiness readback and supervised individual adoption of the
small existing user cohort. This remains a pending production cutover, not a
second Identity deployment; see the [operator checklist](2026-12-04-shared-identity-adoption.md#required-production-cutover-owner-direction-2026-12-08).

The consolidated [#1083 integration](https://github.com/777genius/review-router-ai/pull/1083)
contains #1080, #1081 and #1084, and incorporates #1072, #1078 and #1079 in the
same qualification cohort to avoid repeated full CI runs. The original sources,
review evidence and separately owned deployment records remain attributable:

- **#1072 progress-budget precision:** source `bc4790450e9caf118542f3b91c32361a3a0eb0e7`.
  The [Self-hosted PostgreSQL E2E](https://github.com/777genius/review-router-ai/actions/runs/48094920684/job/147746723345)
  passed 21/21, including lower/upper millisecond-boundary controls and the
  unchanged reset case. OCR passed 25/25; Skills/Catalog, Identity R0, P115,
  Memory and Relay passed. The Source and Certification retry passed all 70
  steps. The original Core CI failed Static Checks on inherited formatting,
  so the successful subchecks are not full qualification of a new source.
- **#1081 formatting prerequisite:** source `4ffc7df194cfc395a8febc639fe3505f0ce811c1`.
  Both the CLI recovery-route imports and shared-Identity checklist formatting
  were integrated byte-for-byte. #1080, #1081 and #1084 were closed as
  superseded, not independently merged; their fixes are retained in #1083.
- **#1080/#1083/#1084 browser and dialog recovery:** on source
  `979b5144581f2c6805673b9c8586148f200d47f0`, Native Accounts
  ([48326676175](https://github.com/777genius/review-router-ai/actions/runs/48326676175)),
  Skills/Catalog
  ([48326676158](https://github.com/777genius/review-router-ai/actions/runs/48326676158)),
  Unified OCR
  ([48326676211](https://github.com/777genius/review-router-ai/actions/runs/48326676211)),
  Memory
  ([48326676094](https://github.com/777genius/review-router-ai/actions/runs/48326676094))
  and Statistics
  ([48326676306](https://github.com/777genius/review-router-ai/actions/runs/48326676306))
  passed. Identity native and actual-host jobs passed; the remaining public
  evidence shards were not yet qualified at the checkpoint. Core CI
  [48326676149](https://github.com/777genius/review-router-ai/actions/runs/48326676149)
  had Static Checks fail on the two newly changed test files. The integrated
  candidate reconciles their formatting while retaining the recovery and
  focus assertions. The prior reconnect failure and bounded read-only
  loopback recovery remain covered by the owning browser suites.
- **#1079 Node/Bun execution guidance:** source
  `b1b746708a32f16a07e61b0b413dabd18541b27b`. Its one-file AGENTS.md change
  links to the published central process contract and preserves existing
  runtime and Host ownership. Its
  [Core CI](https://github.com/777genius/review-router-ai/actions/runs/48141428121)
  failed inherited Prettier checks, not an executable change in the PR.
- **#1078 deployment handoff documentation:** source
  `834ce6a477053baff06b860a38c18b319399e7ba`. Its
  [Core CI](https://github.com/777genius/review-router-ai/actions/runs/48177515134)
  passed the substantive execution jobs other than Static Checks; Prettier
  rejected the inherited formatting and this index. The integrated index
  reconciles the progress-budget record and preserves the #1082 cutover
  instructions.

Qualification must cover the exact consolidated source, including Core CI,
Native Accounts, Skills/Catalog, Unified OCR, Identity R0, Memory, Statistics
and the affected worker PostgreSQL/relay qualification. Historical results
above are not transferred to that new source. After the required checks pass,
merge the consolidated candidate and verify the resulting main source. Record
actual staging and production versions and acceptance separately; neither
environment has been verified by this integration.

[Usage SQL qualification #1076](https://github.com/777genius/review-router-ai/pull/1076)
merged on 2026-12-07 at 19:37:11 UTC as
[`4ce28a61`](https://github.com/777genius/review-router-ai/commit/4ce28a6103680507b1ff99993a4de136ad809f38).
It aligns scoped EXPLAIN replay with the report's existing 15,000 ms transaction
budget. Its resulting-main [core CI](https://github.com/777genius/review-router-ai/actions/runs/47901937743)
completed SUCCESS at 22:36:22 UTC: all 15 jobs in physical attempt 1.
The separate [P115 qualification](https://github.com/777genius/review-router-ai/actions/runs/47901937820)
also completed SUCCESS. These results belong to main `4ce28a61`.

[Usage policy-capture follow-up #1077](https://github.com/777genius/review-router-ai/pull/1077)
merged on 2026-12-07 at 21:46:42 UTC as
[`ccefc78f`](https://github.com/777genius/review-router-ai/commit/ccefc78f3553dbc3f375e992c84c1ab31e23ce26).
It retains the actual reader transaction options and six regression cases,
reconciling the earlier #1076 change. On PR source
`b6c40ae09652ae93e64bf6433ef948be8cf036e2`, [core CI](https://github.com/777genius/review-router-ai/actions/runs/47905032097)
completed SUCCESS at 21:36:58 UTC: 14 successful jobs and one actual main-only
skip. Quality confirmed all six new helper regressions and all 20 Usage
PostgreSQL cases. The separately selected [Relay](https://github.com/777genius/review-router-ai/actions/runs/47905032292),
[P115](https://github.com/777genius/review-router-ai/actions/runs/47905032044) and
[Statistics](https://github.com/777genius/review-router-ai/actions/runs/47905032084)
workflows also completed SUCCESS; the optional Relay capacity job was skipped.
On resulting main `ccefc78f`, [P115 qualification](https://github.com/777genius/review-router-ai/actions/runs/47926717410)
completed SUCCESS at 22:26:54 UTC. The separate [core CI](https://github.com/777genius/review-router-ai/actions/runs/47926720462)
completed SUCCESS at 23:38:44 UTC in physical attempt 1, with all 15 jobs
successful. This completes the recorded main-source CI qualification; it does
not establish staging or production deployment or environment acceptance.
Both Usage changes affect test qualification only and require no separate
application deployment. Staging and production remain pending.

### Resulting-main qualification after #1055 — 2026-12-08

[Web feature slices #1055](https://github.com/777genius/review-router-ai/pull/1055)
merged on 2026-12-08 at 14:03:47 UTC as
[`196d5684`](https://github.com/777genius/review-router-ai/commit/196d56846c9c3c0de176b070f9c55bdfe226a4ea).
The following resulting-main checks have since completed SUCCESS:
[Provider accounts C1](https://github.com/777genius/review-router-ai/actions/runs/48077048376),
[Memory authority/delivery and rendered UI](https://github.com/777genius/review-router-ai/actions/runs/48077048425),
[Account Gateway operator grants](https://github.com/777genius/review-router-ai/actions/runs/48077048876),
[P115](https://github.com/777genius/review-router-ai/actions/runs/48077048509)
and [Skills scanner](https://github.com/777genius/review-router-ai/actions/runs/48077048563).
Memory's PostgreSQL contract and browser job both passed; the UI run passed
six checkpoints and retained 20 screenshots. Provider C1 passed its Prisma,
source-boundary and PostgreSQL 17 migration qualification.

[Identity R0](https://github.com/777genius/review-router-ai/actions/runs/48077048616)
completed SUCCESS on the merged source: native, actual-host and all eight
public evidence shards passed. Resulting-main [core CI](https://github.com/777genius/review-router-ai/actions/runs/48077048864)
completed with Static Checks as its only failed substantive job; hosted OCI,
DB/migration, Quality, Self-hosted E2E, Source/Certification, managed PG17
lanes, installer locks and Web PostgreSQL contracts passed. Static Checks
failed at Prettier on the inherited CLI recovery-route import layout; Quality
Gates failed because Static Checks failed. The isolated correction is #1081.
This source checkpoint does not establish staging or production deployment;
both environment gates remain pending.

The earlier [CI on main `3044693a`](https://github.com/777genius/review-router-ai/actions/runs/47856571555)
failed in attempt 1 during Usage SQL qualification. An externally started
[attempt 2](https://github.com/777genius/review-router-ai/actions/runs/47856571555/attempts/2)
completed SUCCESS on 2026-12-07 at 17:48:25 UTC on the same source:
13 successful physical attempt-1 jobs were retained, with fresh Quality and
Quality Gates jobs in attempt 2. The original failed attempt remains evidence;
the retry does not qualify either later helper correction.

[Paired Action 247 rollout](2026-12-07-paired-action-247.md) records the merged
CI pairing and published public Action. Production was deployed on 2026-12-10
(private `ccefc78f`, Action 247 producer registered, `workflow-v1` promoted,
App-authored E2E passed); staging is pending.

[Landing provider inventory](2026-12-06-landing-provider-inventory.md) tracks the
merged provider list and merged [test/CI follow-up #1070](https://github.com/777genius/review-router-ai/pull/1070)
(`c4bfa39e`). The record retains the dated isolated Next checks, six reviewed
screenshots and the remaining dark-theme logo follow-up. Staging and production
are pending.

[PR Monitor candidate #1036](https://github.com/777genius/review-router-ai/pull/1036)
remains open. Its [deployment record](https://github.com/777genius/review-router-ai/blob/73d6c826d591e39de47b1f188882a735bf62acfa/ai-docs/deployments/2026-11-28-pr-monitor-realtime.md)
is available in the PR and is not yet present on `main`. It records the upstream
prerequisites, migration `000172`, verification and rollback. API/Web rollout
remains pending.

[Shared review relay capacity qualification](2026-12-03-review-relay-scalability.md)
tracks merged [PR #1056](https://github.com/777genius/review-router-ai/pull/1056)
(`83a5f96f`) and the merged E2E-only worker-launch correction
[#1061](https://github.com/777genius/review-router-ai/pull/1061) (`bc60ce4a`).
The [2026-12-06 final snapshot](2026-12-03-review-relay-scalability.md#final-implementation-and-qualification-2026-12-06)
records final-source `f545b256` capacity: **19/19 matrix assertions**, strict64/64,
466/466 real hour and 170/170 overload/recovery. Nine large-burst cohorts remain
incomplete; across all 15 bursts, 216 originals are unknown and two are
`failed_known`. CI on `bc60ce4a` passed 15/15 latest jobs; Identity passed all
10 jobs, including eight exporters and strict joint-worker cleanup. Fresh CI on
the subsequent documentation-only main `2361e8cc` passed all 15 jobs in attempt 1.
Original executions keep their own source identities; c756 and earlier evidence
remain historical. Stage A closes with recorded limits; Stage B's causal trigger
and lack of necessity, App-first queue/fairness, maximum sustainable rate and
production provider capacity remain unestablished. Ordinary **API/worker/Web**
rollout remains pending in staging and production. #1061 and the investigation-only
[#1060](https://github.com/777genius/review-router-ai/pull/1060) need no separate
production deployment.

Shared Identity: [explicit adoption of an existing ReviewRouter owner](2026-12-04-shared-identity-adoption.md)
tracks merged [PR #1057](https://github.com/777genius/review-router-ai/pull/1057)
(`ee68af14`), with accepted merge-main CI and Identity qualification.
Additive migration `000174`, compatible native rollback, and the existing
local User/workspace/SCM ownership safeguards remain in place.
The supported `@agent-teams/identity-contracts@0.1.0` is published.
PR #1059 merged the R6 production composition and auth-owned Identity transport
adapters as `2624f566c2881612c6bbc5c58d9134c256611bf9`. The selected shipping
revision retains its own consumer qualification. The adoption record also keeps
the light-theme secondary-label/link observation in staging UI verification.
**Required pending production cutover:** reuse the already-hosted shared Identity
service (owner-reported; live readiness must be verified), activate the central
Web/worker selections and adopt the small existing user cohort individually.
Do not deploy a second Identity or build a bulk migration system. Follow the
[operator checklist](2026-12-04-shared-identity-adoption.md#required-production-cutover-owner-direction-2026-12-08);
production remains pending until live acceptance is recorded.
Derived conflict-runtime source sync from private `ee68af14` published
public Action commit `63e25143`, whose push CI passed.
Live client acceptance, staging and production remain pending; the selected
deployment profile is native. Public source sync does not activate
central authentication or promote stable tags.
On 2026-12-11 the owner replaced in-app adoption with GitHub/GitLab sign-in, a
one-off operator migration of the 12 existing owners and automatic account
creation behind `IDENTITY_ACCOUNT_CREATION` (`closed` by default; open it only
after the migration). **Deployed to production on 2026-12-11** (`5fc2a884`, all 12 owners bound, creation `automatic`, GitHub and GitLab brokers; see
[Production rollout 2026-12-11](2026-12-04-shared-identity-adoption.md#production-rollout-2026-12-11-actual)); see its
[record section](2026-12-04-shared-identity-adoption.md#automatic-sign-in-and-operator-migration-owner-decision-2026-12-11).
The sign-in mode follows each deployment's configuration: Identity inputs set
select Identity (hosted SaaS), none keep native sign-in (self-hosted); see the
[mode section](2026-12-04-shared-identity-adoption.md#deployment-sign-in-mode-owner-decision-2026-12-11).
A visitor whose 5-minute Identity session ended returns through Identity with
`prompt=none` without a click while the Identity SSO session lives; see the
[silent return section](2026-12-04-shared-identity-adoption.md#silent-return-after-the-short-identity-session-owner-decision-2026-12-11).

[Workspace and repository review pause](2026-12-03-review-scheduling-pause.md)
tracks merged [PR #1054](https://github.com/777genius/review-router-ai/pull/1054)
(`e44b4c62`), additive migration `000173`, new-admission guards and dashboard
controls. Final PR-head CI/Identity and merge-main CI passed; the record preserves
the separate failed Identity run on that original merge source. Staging and
production remain pending: reconcile migration state, deploy compatible
API/worker/Web together and verify pause/resume behavior in the actual environment.

Relay retained-session saturation: [incident diagnostics and root recovery](2026-11-29-relay-retained-session-saturation.md)
track the confirmed 16/16 session limit and six historical failed close attempts.
The [Action 246 rollout](2026-12-01-paired-action-246.md) records the separately
confirmed expired-capability close refusal, Gateway fix and safe drain of all
16 original legacy sessions before the old API stopped. The historical six
exception causes remain unattributed; final review publication E2E is pending.

PR #977 follow-up: [observation retry, absolute deadlines and replay permit issuance](2026-11-25-pr977-observation-recovery.md)
merged through [PR #1003](https://github.com/777genius/review-router-ai/pull/1003)
as `521b8956b8d415bc66c292a5216c658289ff14b9`. Its original resulting-main CI
passed all 15 jobs. The owning record retains the later f20 installation
reference and separate task-specific environment verification. Production code
is `installed` on RR `5fc2a884` (2026-12-11); task-specific verification and
staging remain pending. No migration or configuration change is required for
this task.

Identity R1: [existing SCM authority independent of the last sign-in provider](2026-11-28-identity-scm-separation.md)
tracks PR #1033 ordinary Web rollout; production code is `installed` on RR
`6e4f9872` (2026-12-12); step 4 (GitLab-only account has no GitHub authority) is
verified live, steps 3 and 5 and staging remain pending.

PR #1028: [review failure fixes, accepted-source recovery and attested request retry](2026-11-27-production-review-failure-fixes.md)
merged through #1028 as `156e75515dafca67278e239de5a80c06f9f77fb4`.
The following cold-recovery checklist retains its 2026-11-28 checkpoint;
the selected shipping revision requires its own evidence.
The recorded cold recovery correction preserves
completed-plus-exhausted progress separately for required and optional work
during accepted observation adoption. Native progress/API types, all 34
domain regressions and all 19 production PostgreSQL cases passed on the
recorded candidate; the formatter's exact canonical output is applied.
The cold fixture now distinguishes two public-process catalog-read pairs
while preserving identical selection custody and every no-replay assertion.
At that checkpoint, the corrected cold run, exact-head CI and all four joined
Node/mode executions remained required. The owning record preserves their
source-specific outcomes and the separate feature acceptance boundary.
The bounded retry consumer requires additive migration `000165`, compatible
readers and the new immutable producer policy in the recorded order; legacy
and capacity128 producer identities retain their meanings. Production readers/schema and public producer 246 are installed; native-retry, cold/joined and final canary acceptance retain their own evidence. See [current production evidence](2026-12-01-paired-action-246.md). Staging is unverified.

Identity R2: [auth-owned local session and binding persistence](2026-11-28-identity-r2-persistence.md)
tracks additive migration `000169` and the public auth transaction port. Native
qualification on consumer `2365b0d6` passed 25 real PostgreSQL cases, three
workspace unit cases, eight closure unit cases and 15 browser cases in ordinary
run `46297744909`, with strict and source custody. The original 27-auth/nine-browser
receipt remains historical. Owning PR #1039 merged as
`2e6850ac8d4255374cb6c4ba30be675aaae9f442`; selected shipping-source checks
and environment verification remain separate. Production persistence schema/package were adopted at `d524c09d`; login/session/closure and independent central-login activation remain unverified. See [current production evidence](2026-12-01-paired-action-246.md). Staging is unverified.

<a id="current-coordinated-rollout-reconciliation-2026-11-14"></a>

## Current coordinated rollout reconciliation (2026-11-15)

Confirmed current application delivery is signed private **238**, source `75b3a479f8f1febf5920d566d10d1a7db641faeb`, OCI index/actual Docker LocalId `sha256:add1ae123acec36032e873124370e66e5b2b1e220f05b3ff1f69988e4df1a434`, paired with public **Action 238** at `42b37d742fca5c4a40b540db437a6400e5ea5f2a` and Gateway **108/native 98**. Current API `c4b51ca6cd32bbd36e1e678363f3b7e1fe932bb4ad7860cc91a0fd3cd82c7f7d` and the other three FILE 66 roles are healthy with zero restarts; normal producer registration preserved old 237 and existing profiles. The combined activation restored admission at `2026-11-15T00:50:19Z`; app schema 166 and native ledger 318 are unchanged, with no migration. The [current registry baseline](README.md#current-coordinated-rollout-reconciliation-2026-11-15) records actual activation and channel evidence. Earlier 234/235/236/237 results below remain historical, not relabeled 238 qualification.

Native 98 source `5ed186ecf7e0313ee17cdcd514131a7373030d2b`/binary `171cdfdc00bb1e8a9a1f0a4234ba6aeb57926a715eda60fe1ab44f7807583707` is active; Gateway 108 JavaScript remains on `9a842ff6a39c652409fe3b67a39c75d023e24db9`. Accounts, old seven profile definitions, schema 318/app 166 and autorestart are preserved; NVIDIA is the eighth profile. The first admission window aborted after 268 seconds and restored originals; the successful window used full gate 194.7 seconds/admission 221.4 seconds. Durable idle OPEN state was preserved under normal retirement; occupied/inflight/cleanup and capacity guards stayed required. No migration or model call was issued for activation. Normal promotion 43660258055 and actual channel 238 readback passed. The later NVIDIA configuration window and native 98 recovery are recorded below.

The [signed publication and actual FILE 66 activation](2026-11-14-producer-registry-file.md#current-private-238-and-native-98-activation) binds exact source/image/signature and all 65 retained registry objects. The [fresh PR 35 qualification](2026-11-09-gateway-diagnostic-stream.md#genuine-pr-35-finding-verified-fix-and-complete-usage) proves one genuine App finding → one verified fix/report-only reply, zero not_verified, then 2/2 complete Usage projections on native 97 without a duplicate reply. Actual model/cost remain unreported; older PR 32 limitations remain historical.

The isolated [237/108 stand run 43604788047](https://github.com/777genius/rr-hosted-pool-e2e-20260927/actions/runs/43604788047) passed software guard/diagnostic and terminal-Usage delivery checks: 4/4 native completed, all four Usage calls terminal with partial measurement completeness, 27,256 tokens, projected actual model/cost null, settled Statistics and genuine App publication. Lifecycle remained **INCOMPLETE/not_verified 6**, with one 4096-token truncation and one invalid/evidence_ungrounded result. Semantic qualification for that older PR 32 case remains **UNPROVEN**. The bounded HEAD/blob/path/range trace found construction consistent; the exact failing citation field was not retained, so no definitive model blame or deterministic construction bug is claimed. Cleanup revoked 16/16 tokens, stopped five owned units and PostgreSQL, and removed owned TLS/ports/rules. Durable final receipt `/srv/worker-state/evidence/review-router/nvidia-stand237-gateway108-20261114/final-receipt.json`, SHA256 `af7261f90f23946a6359ea837dce5cbfe0af8d1f7ce65c800dcf34ce55e73155`. No further model was run for production activation.

The installed235 evidence correction #867 accepts both finite flags; platform-infra 498 recovery and historical 234 get-tok native-reply qualification remain recorded. Old incomplete NVIDIA runs, cutoff attribution UNKNOWN and both old effect_unknown facts remain preserved without replay. Fixture commit 013e915 used owner-noreply instead of required `iliya <iliyazelenkog@gmail.com>`; the deviation is recorded without shared-history rewrite, and future commits require exact author and committer identity. Original positive 236 receipt d043 is preserved with immutable amendment 3553 clarifying this deviation and initial Gatewayrevision 0→projected native revision 1; both finalnative 2/fallback 1 were absent and the old missing-observation cause is unproven.

User-declined legacy Statistics/DL backfill, separate GitLab, owner-SKIPPED Anthropic API-key canary after zero-key search, unqualified subscription/v4/Memory and authenticated admin-CLI credential limitation remain unchanged. Historical 233/234 local containers/images were retired by bounded cleanup, while private configs/logs/signed proofs, worker recovery tags, source/state/credentials, CI 217, stands and active runtime/rollback artifacts remain retained. Source ancestry is ordinary installation evidence, not semantic/live activation. Documentation requires no deployment.

The final NVIDIA profile/API configuration window ungated at `2026-11-15T01:50:12.132Z` (admission 142.293 seconds/full 106.377 seconds). Catalog/capabilities expose the old seven plus NVIDIA; API policy preserves its old three/defaults plus NVIDIA. Service config `49ba7d0e…`, bootstrap `b3f0c8f4…`; same signed image/source/FILE 66, no migration, production NVIDIA account or model call. [Full recovery/availability evidence](2026-11-14-producer-registry-file.md#final-nvidia-availability-and-native-98-recovery) records the refused 128-vs-640 candidate, premature proxy restoration and real outage, native 98's 64-receipt count-cap repair, all retained state and rollback limitation. The bounded PR 35 semantic reply and complete Usage stands rema…19449 tokens truncated…d), [#882](https://github.com/777genius/review-router-ai/pull/882) - Web-only presentation change; production `installed` in `974295ea` ([coordinated rollout](2026-11-17-coordinated-rollout-974295ea.md)), staging `pending`. No migration or activation.

Usage names the Gateway vendor: [GLM/MiniMax/Kimi/Grok/Claude/MiMo attribution, unknown completeness and the subscription label](2026-11-17-usage-gateway-vendor.md), [account-gateway#113](https://github.com/agent-teams-ai/account-gateway/pull/113) and [PR #896](https://github.com/777genius/review-router-ai/pull/896) - second small release: RR first, then Gateway, production `deployed` in the [second rollout](2026-11-17-second-rollout-afa74c8f.md); no production conversation qualification is set, so none was reissued; staging `pending`. No migration.

Usage and statistics audit: [Details wording, delivery summary, hidden filter reset and polling](2026-11-17-usage-statistics-audit.md), [PR #894](https://github.com/777genius/review-router-ai/pull/894), [audit 72](../architecture/72-usage-statistics-audit.md) - Web-only ordinary rollout, ideally with #882; production `installed` in `afa74c8f` ([second rollout](2026-11-17-second-rollout-afa74c8f.md)), staging `pending`. No migration, configuration or Gateway/native change.

Large producer registry configuration: [FILE input and current 238](2026-11-14-producer-registry-file.md) - #865 merged; production `deployed` in signed 238/source 75b with paired Action 238/FILE 66; normal registration, ungated readiness and channel 238 promotion PASS. Historical 234 native-reply/settlement canary PASS; standalone admin CLI FILE parsing is accepted but full readiness lacks the existing operator credential. No repeat 000156/157 or new credential is needed.

AI discussion default-on onboarding: [qualified author-only rotating Codex setup](2026-11-11-ai-discussion-default-onboarding.md), #856 - code `installed` in 238/source 75b; new v4 interaction caller and live author-only reply qualification `pending`. No automatic customer workflow replacement.

Verified native thread replies: [#861 verified report-only canary](2026-11-12-verified-thread-reply.md) - production `deployed` for the bounded report-only reply; 000156 applied, fresh get-tok PR 3 initial App finding succeeded on 232. Native report-only reply and single-receipt/duplicate-absence readback PASS on 234; no deliberate live replay test. Historical PR 2 is not replayed.

get-tok onboarding and analytics: [PR #853 delivery and UX audit](2026-11-11-get-tok-onboarding.md) — production `deployed`; two pre-deployment real reviews and their eventual Statistics/Usage verified. The existing Codex connection was used by explicit owner choice; fresh OAuth identity conflict and listed UX follow-ups remain open.

Claude Code dual authentication: [#857/Action 385 delivery](2026-11-11-claude-dual-auth.md) - source merged, SaaS code `installed` and 000157 applied; direct CI/encrypted-key delivery implemented. Live Anthropic API-key canary SKIPPED by owner after zero-key search; subscription/v4 and central Gateway inference remain unqualified.

Action 232 and SaaS Usage/stream delivery: [production and live canary record](2026-11-10-action232-usage-and-stream.md) — #849/#850 and Action 232 `deployed`; Codex review, Statistics and Usage verified. Two earlier ambiguous lifecycle attempts remain unknown; disk and durable fact-budget follow-up remain open.

Gateway diagnostic stream recovery: [installed 108/native 98 and fixture evidence](2026-11-09-gateway-diagnostic-stream.md) - schema 318; old profiles preserved plus NVIDIA catalog available; zero production NVIDIA accounts/model calls. Quality-flag correction #867 is installed. Actual 236 output-limit negative path PASS: 6/6 completed/no new unknown, explicit INCOMPLETE 2. The older fixed-head run remained INCOMPLETE 6 with a stale Usage projection; its source follow-ups are now merged/published and the fresh PR 35 semantic reply plus native 97 complete Usage are stand-qualified. Production 238/native 98 is active; channel 238 is confirmed by promotion 43660258055 and actual tag readback. Historical cutoff UNKNOWN and two old unknowns remain preserved without replay.

Usage recovery and Gateway capacity: [PR #847, #848 and phase-1 gate incident](2026-11-10-usage-reconciliation-and-gateway-budget.md) — #847/#848 production `installed`, automatic Usage refresh, failed-workflow recovery, workflow promotion and a Codex review canary confirmed. OpenRouter's earlier canary failed on exhausted free quota; alert delivery and a durable fact-retention solution remain open.

Inline reviewer agreement wording: [dashboard tooltip and managed v2 contract](2026-11-07-inline-agreement-dashboard.md), [PR #830](https://github.com/777genius/review-router-ai/pull/830) and [Action PR #375](https://github.com/777genius/review-router/pull/375) — staging/production `pending`; source changes do not activate or release the Action.

Self-hosted agent-first installation: [non-interactive JSON and safe resume](2026-11-07-self-hosted-agent-first.md), [PR #826](https://github.com/777genius/review-router-ai/pull/826) — disposable CI and a first public-host review remain `pending`. No hosted rollout, credential rotation or release is authorized; source checks do not establish a live provider result.

Self-hosted onboarding: [guided installer and documentation scope correction](2026-11-07-self-hosted-guided-install.md), [PR #822](https://github.com/777genius/review-router-ai/pull/822) — fresh installation and managed target resume `pending`. Corrected implementation `c02350a` passed [real disposable self-hosted E2E](https://github.com/777genius/review-router-ai/actions/runs/42366967793/job/128386952114) at 2026-11-07 11:21:32 UTC (PR merge checkout `956c98c`): production PostgreSQL guard/reuse, runtime-owned bundle and real Memory lifecycle verified. The first SQL failure remains historical. Fresh-host HTTPS/GitHub App/provider onboarding, guided resume and first-review qualification remain pending. Follow [current PR checks](https://github.com/777genius/review-router-ai/pull/822/checks) for source distribution; no hosted deployment or production flag change is claimed.

Release-gate rerun proof: [exact GitHub publication evidence](2026-11-06-release-gate-rerun-evidence.md) - exact-main235 CI 43575831520 and signed Release 43578571317 PASS; no separate fleet deployment for this verifier. Mixed-attempt semantics, staging and GitLab are not inferred from a successful ordinary release.

Review execution architecture: [#819 code reconciliation](2026-11-06-review-execution-boundaries.md) - private code ancestry included in installed d2f and retained in current 238/source 75b; no separate migration/activation or repeat deployment. Named live qualification remains distinct.

Action runtime ownership: [#815 code reconciliation](2026-11-05-action-runtime-ownership.md) - private runtime code included in d2f/current 238/source 75b; public Action/feature acceptance is not inferred from ancestry. No separate rollout merely to clear stale pending status.
Action comment-create safety: [uncertain transport response guard](2026-11-05-action-comment-create-no-replay.md), #816/#817 - private code installed in 235/source b0b, public 237 distribution published. No repeat application deployment; live ambiguous-write qualification remains unclaimed, unknown effects never replayed.
Account refresh and diagnostics: [#831 code reconciliation](2026-11-05-account-diagnostics-and-refresh.md) - installed in 235/source b0b; old merge-only hold superseded by coherent deploy authorization. Authenticated client refresh/safe-diagnosis verification remains pending, not another code rollout.

Codex limits and connection UX: [quota-only refresh batch](2026-11-04-codex-limits-refresh.md) — staging `pending`, production `deployed`; native 93/Gateway 100 and SaaS #814 installed, CI/E2E green, four roles healthy. Fresh limits match in personal/workspace views; one live Seventeen review completed 1/1 with publication, one settled Statistics review and one unique 2,887-token Usage call. Prior provider restored, stands preserved; do not redeploy/replay. [Durable sanitized evidence](evidence/2026-11-04-codex-quota-refresh.json).

Current workflow migration and diagnostic release: [Action 230 delivery](2026-11-04-workflow-migration-action230.md). Three legacy installations are confirmed ready; current source/image and channel are below. Live canary verification is recorded in that task. Do not rerun completed migrations or replay old unknown requests.

Workflow and publication ownership: [foundation ownership](2026-11-04-foundation-ownership.md), [PR #810](https://github.com/777genius/review-router-ai/pull/810) — staging `pending`; production code first `installed` in d184/image 6d8 and retained in current 238/source 75b (bb077/image 5d is historical), including #810. No new schema or activation step; remaining verification does not require another deployment.

Earlier provider-error batch: [provider errors and findings](2026-11-04-provider-errors-and-findings.md) is production `deployed` (historical delivery, superseded by the baseline below): private 228/a3/image 0ff with compatible Action 229/755 and `workflow-v1=755`. The fresh canary completed 1/1 and published one critical finding; Statistics recorded one review/issue and Usage six unique calls with 23,393 native tokens. The intentional critical fixture blocks merge as expected. The linked record preserves publication recovery, prior partial results and separate qualification gaps.

Dashboard extraction: [dashboard read boundaries](2026-11-03-dashboard-read-boundaries.md), [#798](https://github.com/777genius/review-router-ai/pull/798) merge 06ab562, was confirmed in installed 856 and is retained in current 238/source 75b (bb077/image 5d is historical). Production code is `installed`; the live authenticated workspace/repository/plan-guidance journey remains pending. No repeat deployment is required for that verification gap. Staging remains unverified.

Memory: [one-turn source-fenced learning](2026-11-03-memory-one-turn-learning.md), #804/#805/#807 code is installed in current 238/source 75b (earlier bb077/image 5d and verified856 are historical) while the semantic capability remains unqualified. Latest isolated r2 observed all 50 events: 46 complete calls, three no-call outcomes and one `catalogUnavailable`. Missing endorsement and invalid output leave it UNAVAILABLE with no official score. Stand/holdout and prior failed/unavailable observations remain preserved; ordinary review delivery is independent.

Memory PR #806: [human-evidence source correction](2026-11-03-memory-one-turn-learning.md#historical-human-evidence-source-correction-pr-806) - ordinary code ancestry included in d2f/current 238/source 75b; semantic capability remains UNAVAILABLE/unqualified and stands preserved. No semantic activation or repeat deployment.

Hosted test infrastructure: [stock self-hosted network isolation](2026-11-03-selfhost-test-network-isolation.md) — test target `pending`: continuous configured-HTTPS acceptance PASS on b361; source merged in PR 803/543869f7a, without merged-source target installation evidence. Product networks and production services are outside this test-harness change.

**Historical production baseline observed 2026-11-11 03:23 UTC (superseded by the reconciliation above):** the SaaS fleet is on #853 candidate `d2f4f69a`, image `sha256:eb5ba788bc78f82c32b8438ecfa7d1ad2f2d0039158628de4887870d99afb88a`. Gateway #104 and native #93 remain installed. Action 232 `6988fe0f6eb07c04ee16f2542cf24ecf7689f6cd` is registered and public `workflow-v1` points to it. Existing get-tok reviews and their eventual Statistics/Usage were verified; no additional manual post-deployment model smoke was run. The principal identity conflict for fresh OAuth remains open. See the [current delivery record](2026-11-11-get-tok-onboarding.md) and [earlier Action 232 record](2026-11-10-action232-usage-and-stream.md). Private signed release images are distinct from the installed SaaS image. Do not redeploy installed code merely to close verification. Staging, Memory semantic qualification and GitLab remain separate.

Hosted test infrastructure: [stock self-hosted network isolation](2026-11-03-selfhost-test-network-isolation.md) - source-only candidate b361 continuous configured-HTTPS disposable acceptance PASS; normal PR 803 distribution pending. Product networks and production services are outside this test-harness change.

Gateway saturation follow-up: [terminal-run cleanup](2026-11-02-gateway-terminal-run-cleanup.md) - staging `pending`, production `installed`;227 contains the repair. Old unknown test executions are retained and their reconciliation is waived by the owner; no repeat deploy/replay is required.

Current reliability batch: [Analytics and review completion](2026-11-02-analytics-review-reliability.md) - staging `pending`, production `deployed`; A/B evidence retained, fresh227 Payments17/17 and Statistics verified. Usage honestly records one optional description unknown. Old test-event recovery is waived.

Bounded request capacity: [Named capacity128 rollout](2026-11-03-model-dispatch-capacity.md) — staging `pending`, production `deployed`; paired227 / `dbc161c` + `abff4814`, image `89a28e11`, immutable128 producer and workflow-v1 verified. Fresh Payments17/17 found two minor issues; Statistics and truthful Usage readbacks passed. One optional description call has unknown outcome/tokens, preserved without replay. See the [durable summary](evidence/2026-11-03-capacity128-release227.json).

| Task                                                                                   | Implementation                                                                                                                                                    | Staging   | Production    | Remaining work                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Provider errors and security findings](2026-11-04-provider-errors-and-findings.md)    | Action #368/80c + #369/755; SaaS #809/a3db                                                                                                                        | `pending` | `deployed`    | Private 228 a3/image 0ff + Action 229755/channel755 verified;57 rows retain56. Complete canary1/1, critical publication, Stats1/1, Usage6/23,393 tokens; expected merge gate blocks fixture.                                          |
| [Dashboard read boundaries](2026-11-03-dashboard-read-boundaries.md)                   | #798/06ab562, retained in installed a3                                                                                                                            | `pending` | `installed`   | Code installed; live authenticated workspace/repository/plan-guidance verification remains. No repeat deploy.                                                                                                                         |
| [One-turn source-fenced Memory](2026-11-03-memory-one-turn-learning.md)                | #804/#805/#807 in installed a3                                                                                                                                    | `pending` | `installed`   | Ordinary code installed; semantic target blocked/UNAVAILABLE after r2, no official score. Preserve stand/holdout.                                                                                                                     |
| [Public AI-agent discovery](2026-11-02-public-agent-discovery.md)                      | [PR #786](https://github.com/777genius/review-router-ai/pull/786)                                                                                                 | `pending` | `installed`   | Code installed in 227; remaining specific checks are verification-only, not another deployment. Historical recovery waived; see current disposition.                                                                                  |
| [Reviewer-v4 MCP qualification](2026-11-01-reviewer-v4-mcp.md)                         | Source/test `a09c68214`; [PR 777](https://github.com/777genius/review-router-ai/pull/777)                                                                         | `pending` | `deployed`    | 226 API code installed; accepted historical 2/2 and six real MCP calls retained; seven configured tools preserved. No broader matrix claim.                                                                                           |
| [Memory bootstrap cleanup](2026-11-01-memory-bootstrap-cleanup.md)                     | Explicit saved PostgreSQL infrastructure binding and bounded complete-host inventory                                                                              | `n/a`     | `deployed`    | 226 operator delivered; prior two task-owned signed physical Forget settlements retained. Self-hosted distribution/update remains separate.                                                                                           |
| [Memory production startup](2026-11-01-memory-production-startup.md)                   | Official 226 / application `6e6a0f078`; Gateway `a717bfe5` / native `f2deab24` preserved                                                                          | `n/a`     | `in_progress` | 226/6e installed; native state and prior signed Forget preserved. Qualification/App/genuine-artifact update remain pending; candidate b361 configured-HTTPS stock PASS.                                                               |
| [Explicit locked Memory resume](2026-11-02-memory-explicit-resume.md)                  | Compatible operator/writers installed in 226; historical 657/b53 continuation retained                                                                            | `n/a`     | `in_progress` | 226 compatible writers/operator installed. Historical continuation retained; candidate b361 configured-HTTPS continuous stock PASS. Genuine-artifact distribution/update and qualification pending.                                   |
| [Architecture and reliability](2026-10-30-architecture-reliability.md)                 | [PR #747](https://github.com/777genius/review-router-ai/pull/747)                                                                                                 | `pending` | `installed`   | Code installed in 227; remaining specific checks are verification-only, not another deployment. Historical recovery waived; see current disposition.                                                                                  |
| [GitLab inventory](2026-10-31-gitlab-installation-inventory.md)                        | [PR #753](https://github.com/777genius/review-router-ai/pull/753)                                                                                                 | `pending` | `installed`   | Code installed on RR `5fc2a884` (2026-12-11); external GitLab setup, ownership and live inventory acceptance remain unverified.                                                                                                       |
| [GitLab OIDC issuer scope](2026-10-31-gitlab-oidc-issuer-scope.md)                     | [PR #754](https://github.com/777genius/review-router-ai/pull/754)                                                                                                 | `pending` | `installed`   | Code installed on RR `5fc2a884` (2026-12-11); GitLab issuer/sourceBaseUrl/duplicate-origin acceptance and the step 3 data check remain unverified.                                                                                    |
| [GitHub webhook privacy](2026-10-31-github-webhook-error-privacy.md)                   | [PR #755](https://github.com/777genius/review-router-ai/pull/755)                                                                                                 | `pending` | `installed`   | Code installed in 227; remaining specific checks are verification-only, not another deployment. Historical recovery waived; see current disposition.                                                                                  |
| [Outbox error privacy](2026-10-31-outbox-error-privacy.md)                             | [PR #756](https://github.com/777genius/review-router-ai/pull/756)                                                                                                 | `pending` | `installed`   | Code installed in 227; remaining specific checks are verification-only, not another deployment. Historical recovery waived; see current disposition.                                                                                  |
| [Review publication item isolation](2026-10-31-review-publication-item-isolation.md)   | [PR #751](https://github.com/777genius/review-router-ai/pull/751)                                                                                                 | `pending` | `installed`   | Code installed in 227; remaining specific checks are verification-only, not another deployment. Historical recovery waived; see current disposition.                                                                                  |
| [Review History](2026-10-28-review-history.md)                                         | [PR #730](https://github.com/777genius/review-router-ai/pull/730)                                                                                                 | `pending` | `deployed`    | Production capture/activation, live repeat runs, UI and workspace isolation verified.                                                                                                                                                 |
| [Account model catalog](2026-10-28-model-catalog.md)                                   | [PR #739](https://github.com/777genius/review-router-ai/pull/739), [PR #740](https://github.com/777genius/review-router-ai/pull/740)                              | `pending` | `installed`   | Code installed in 227; remaining specific checks are verification-only, not another deployment. Historical recovery waived; see current disposition.                                                                                  |
| [Skills catalog](2026-10-28-skills-catalog.md)                                         | [PR #735](https://github.com/777genius/review-router-ai/pull/735)                                                                                                 | `pending` | `deployed`    | Full text-only UAP → Skills → OCR/App publication E2E passed on Oct 29; later rollouts preserve the repair. Final evidence delivery: #735; staging unverified.                                                                        |
| [Dispatch cleanup and Scanner CI](2026-10-28-dispatch-cleanup-ci.md)                   | [PR #732](https://github.com/777genius/review-router-ai/pull/732)                                                                                                 | `pending` | `installed`   | Code installed in 227; remaining specific checks are verification-only, not another deployment. Historical recovery waived; see current disposition.                                                                                  |
| [Current-source Memory evidence](2026-11-03-memory-current-source-evidence.md)         | Original286 implementation in 226/6e; Merged800/347 (observed feature9a6), preview797 not deployed                                                                | `pending` | `in_progress` | Original286 code shipped in 226 unqualified; Merged800/347 (observed feature9a6), preview797 not deployed. Contextual-adoption and truthful reviewer-reporting source merged; T1 unavailable, no semantic/App/artifact qualification. |
| [Conversational memory and shared inference](2026-10-29-conversational-memory.md)      | [PR 785](https://github.com/777genius/review-router-ai/pull/785), ordinary226/6e code; semantic capability unset                                                  | `pending` | `in_progress` | 226/6e ordinary code installed; qcap/pin unset, FREE config89+7MCP preserved. No semantic PASS; App/genuine artifact/HTTPS stock pending.                                                                                             |
| [Unified OCR and verification](2026-10-29-unified-ocr.md)                              | [SaaS #745](https://github.com/777genius/review-router-ai/pull/745), [Action #354](https://github.com/777genius/review-router/pull/354)                           | `pending` | `installed`   | Code installed in 227; remaining specific checks are verification-only, not another deployment. Historical recovery waived; see current disposition.                                                                                  |
| [Several Gateway reviewers](2026-10-29-gateway-multi-reviewers.md)                     | [SaaS #738](https://github.com/777genius/review-router-ai/pull/738), [Action #351](https://github.com/777genius/review-router/pull/351)                           | `pending` | `installed`   | Code installed in 227; remaining specific checks are verification-only, not another deployment. Historical recovery waived; see current disposition.                                                                                  |
| [Review dispatch retry storm](2026-10-29-review-dispatch-retry-storm.md)               | [PR #742](https://github.com/777genius/review-router-ai/pull/742)                                                                                                 | `pending` | `installed`   | Code installed in 227; remaining specific checks are verification-only, not another deployment. Historical recovery waived; see current disposition.                                                                                  |
| [Trusted Statistics and Usage reports](2026-10-29-statistics-history-followthrough.md) | [PR #743](https://github.com/777genius/review-router-ai/pull/743)                                                                                                 | `pending` | `installed`   | Code installed in 227; remaining specific checks are verification-only, not another deployment. Historical recovery waived; see current disposition.                                                                                  |
| [Usage SQL read path](2026-10-30-usage-sql-read-path.md)                               | [PR #746](https://github.com/777genius/review-router-ai/pull/746)                                                                                                 | `pending` | `deployed`    | Migration155/index already applied and valid since Oct31; retained in 227, fresh Usage verified. Optional load testing is not another deployment.                                                                                     |
| [Analytics extensibility](2026-10-31-analytics-extensibility.md)                       | [#768][analytics-catalog], [#769][analytics-ui], [#770][analytics-diagnostics]                                                                                    | `pending` | `installed`   | Code installed in 227; remaining specific checks are verification-only, not another deployment. Historical recovery waived; see current disposition.                                                                                  |
| [Worker repository INSERT fence](2026-11-02-worker-repository-insert-scope.md)         | [PR 783](https://github.com/777genius/review-router-ai/pull/783) + [installation fix799](https://github.com/777genius/review-router-ai/pull/799), SQL `b34490ba…` | `pending` | `deployed`    | 226/6e fleet; corrected ced6 SQL live, actual worker LOGIN + four 42501 + signed sync PASS; archived private residue retained; #761 separate.                                                                                         |
| [Production rollout 533c040d](2026-10-30-production-rollout-533c040d.md)               | Main `533c040d`, Action v1.0.224                                                                                                                                  | `pending` | `deployed`    | Follow-ups and per-task verification remain in the linked rollout/task records.                                                                                                                                                       |
| [Production rollout d5f16400](2026-10-31-production-rollout-d5f16400.md)               | Main `d5f16400`, PRs #752, #757, #758, #759                                                                                                                       | `pending` | `deployed`    | Shared evidence for the tasks above; follow-ups listed in the record.                                                                                                                                                                 |
| [V4 review memory authorization](2026-11-01-memory-review-authorization.md)            | [PR #776](https://github.com/777genius/review-router-ai/pull/776), Core `57cc1513` and Action `v1.0.225`: reviewer delivery and physical Forget verified          | `n/a`     | `deployed`    | Production authorization/retrieval E2E verified. Self-hosted rollout and automatic-learning qualification/release delivery remain pending in #774.                                                                                    |
| [Gateway refusal diagnostics][gateway-refusal]                                         | [PR #772](https://github.com/777genius/review-router-ai/pull/772)                                                                                                 | `pending` | `deployed`    | `57cc15137` logger active; Gateway a717bfe/native f2deab cutover and fresh FREE run 41425170166 passed, required coverage 1/1; optional description unknown retained.                                                                 |

[gateway-refusal]: 2026-11-01-companion-gateway-refusal-diagnostics.md
[analytics-catalog]: https://github.com/777genius/review-router-ai/pull/768
[analytics-ui]: https://github.com/777genius/review-router-ai/pull/769
[analytics-diagnostics]: https://github.com/777genius/review-router-ai/pull/770

The task file is authoritative; keep this summary in sync in the same commit.
Missing entries do not prove that older changes are deployed: inspect the installed-to-target change range and
the release runbook for additional required work before each rollout.

Installed Gateway onboarding: [scoped operator path](2026-11-02-installed-gateway-operator-onboarding.md) - staging `pending`, production `deployed`; genuine scoped CLI READY/CREATED and fresh227 Payments17/17/App/Statistics verified. No repeated onboarding or legacy replay.

## Status contract

Track status separately for each environment; add a named deployment/cohort when
an environment has multiple independently managed targets. Staging completion
never changes production status automatically.

| Status        | Meaning                                                                                                                                             |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pending`     | No verified completion is recorded for this environment. Reconcile actual state before executing; this does not prove the code or a step is absent. |
| `installed`   | The actual code/image is installed; named feature verification remains unproven. Do not repeat deployment merely to close a verification gap.       |
| `in_progress` | Rollout has started. Record completed steps, evidence, and the next step.                                                                           |
| `blocked`     | An applicable required step cannot proceed. Record the exact blocker and what would unblock it.                                                     |
| `deployed`    | All required deployment, migration, configuration, activation, and verification steps passed in this environment, with evidence.                    |
| `rolled_back` | The rollout was reverted or the feature disabled. Record remaining schema, flags, data, and any recovery work before another attempt.               |

An unrelated or future task stays pending when it is outside the selected
release. Record that exclusion in the deployment summary; do not mark it deployed
or block an unrelated release because it exists. Preserve completed task records.

## Agent workflow

1. **Record the task.** Copy [TEMPLATE.md](TEMPLATE.md) to
   `YYYY-MM-DD-short-task-name.md`. Fill in the goal, affected services, related
   PRs/issues, implementation reference, prerequisites, ordered rollout,
   verification, retry/rollback, and environment status. Add it to the index.
2. **Select applicable work before deployment.** Read every unfinished entry for
   the target environment. Confirm its implementation and commands are included
   in the exact authorized release, inspect the actual installed fleet/schema,
   and check dependencies and existing holds. Add missing task records discovered
   in the release diff. Include applicable remaining steps in the rollout rather
   than leaving them as a handoff note.
3. **Execute in dependency and phase order.** Follow the release guide and each
   task's before-code, fleet, activation, and verification requirements. Reuse
   verified completed steps. Only repeat an operation when its runbook permits
   it; one idempotent command does not make the whole rollout idempotent. A task
   file never overrides an environment gate or expands the authorized release.
4. **Update after every attempt.** Record status and step completion separately
   per environment, including partial success, failures, blockers, and rollback.
   Keep task and index consistent and commit the documentation through the normal
   repository flow. Do not lose an incomplete rollout behind a successful merge.
5. **Close on observed results.** Set `deployed` only with the actual shipped
   commit/release or image digest, verification time, deployment/workflow or
   durable receipt links, and successful task-specific checks. PR/CI/local-test
   evidence establishes implementation readiness, not environment deployment.

Keep links to implementation PRs, plans, runbooks, migrations/scripts, relevant
CI, and actual rollout evidence in the task. Store secret-free summaries and
durable links; credentials, connection strings, and private payloads do not
belong here. Ignored local `tmp/` receipts alone cannot establish completion for
the next agent. If fresh evidence contradicts `deployed`, reopen the environment
status and record the discrepancy and required recovery.

## Production R1 /226 evidence

[The 2026-11-03 shared release summary](evidence/2026-11-03-memory-production-r1-226.json)
binds official 6e application/image, staged226 producer/ref adoption, corrected 783
guard and actual worker/signed-sync proofs. It preserves the failed first grant
attempt, extra formal-catalog diagnostic and archived private fixture residue.
A/B have full coverage; B adds zero new issues and retains the original A lineage,
with the prior issue NOT VERIFIED rather than resolved. Payments is PARTIAL 0/17
after 32 complete requests and 508,896 tokens; a versioned successor and future
fresh normal acceptance remain pending. Ordinary release
is complete while semantic Memory qualification and genuine self-hosted
artifact/configured-HTTPS acceptance remain separate and unfinished.

Release 227 supersedes the historical Payments-pending statement in the R1/226 section above. See [the actual capacity128 rollout and live acceptance](2026-11-03-model-dispatch-capacity.md#release227-actual-rollout-and-live-acceptance); separate Memory successor and GitLab work are not claimed complete.

Current completed Action/private ordinary review rollout is recorded in [provider errors and findings](2026-11-04-provider-errors-and-findings.md). The [account concurrency rollout](2026-11-03-account-concurrency.md) retains the preceding application/Gateway history.

## Bounded disk cleanup checkpoint (2026-11-14)

On production machine `b28fc7b17042414386eb9b114046e50c`, the initial exact default-daemon regular BuildKit cleanup reclaimed 30,460,854,272 bytes. Its inventory at that checkpoint was preserved; ten old mutable regular records lacked matching pre-GC source/lock/local-dependency provenance, so retained timestamps/identity/reclaimability do not retroactively prove full reproducibility. Evidence remains `/srv/platform/operations/disk-cleanup-20261114-prod-docker` and `...-stage2`.

Later bounded retirement removed exactly 20 obsolete 233/234 containers and 2 local images with no force, adding 5,968,531,456 bytes. **Total measured stage gains were 36,429,385,728 bytes**, not the whole-filesystem net change. Free space was 11,439,943,680 bytes at 10:43Z; a later 8.756 GB observation overlapped concurrent writes, with no causal attribution. These are observations, not a promised final balance. Historical 233/234 container/image IDs in rollout receipts are no longer local recovery instances. Worker recovery tags and 102 root-private production configuration/log/signed-proof items remain preserved under `/srv/platform/operations/retired-rr-cohorts-20261114` (root-owned, mode 0700); native 95 artifacts, current 235, source/state/credentials, unknowns, semantic stands and the CI 217 nested daemon remain retained. No broad GC or unrelated image/container/volume deletion is implied. Free space was not remeasured in the positive cleanup receipt; the checkpoints above are retained without another audit or cleanup.

Production NVIDIA connection availability is now **enabled**: normal authenticated Gateway catalog/capabilities expose the old seven profiles plus `nvidia-build-chat-apikey-v1`, and API relay policy retains its old three entries/defaults plus the qualified NVIDIA entry. This is configuration availability, with **zero production NVIDIA accounts and zero production NVIDIA model calls**. The immutable synthetic-only trial/export fence remains unchanged; bounded fixture semantic qualification does not authorize customer-source export or establish broad model quality.

Final availability receipt: `/srv/platform/projects/review-router/releases/nvidia-profile-activation-20261115-v3/final-availability-receipt.json`, SHA256 `d4e4ccedb36ba117ead9e94fa14ae8fb36a66a53365c32066ebe9bc8f3c4e3bc`. Final measured free space was **2,426,544,128 bytes**; it is a point observation, not net reclaimed space. Native origin is ready with 65 receipts retained.

Pending: [Review runtime database permission repair](2026-11-29-review-runtime-acl-repair.md) — API/worker/PostgreSQL; candidate tested in disposable PostgreSQL, production rollout pending; webhook migrations and writer-drain prerequisites reconciled in the task record.
Production migrations 169/170 and canonical ACL are installed; restricted-role behavior/error-rate acceptance remains separate. See [current production evidence](2026-12-01-paired-action-246.md). Staging is unverified.
