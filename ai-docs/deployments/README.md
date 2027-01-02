# Deployment tasks

[Managed SCM reviews and self-managed GitLab registration](2026-12-26-scm-managed-reviews.md) — deployed on production `ec4bbfd08` (2027-01-02); live E2E qualification continues on the stands.

[Automatic marketing analytics](2026-12-28-automatic-marketing-analytics.md) — Web `ec4bbfd08`; automatic collection and browser verification pending.

[SEO guides and GA4 landing measurement](2026-12-27-seo-ga4.md) — historical consent-based record; consent steps superseded by [automatic marketing analytics](2026-12-28-automatic-marketing-analytics.md).

Older per-task records keep the status they had when written. A `pending` or
`in_progress` value in a historical file is not open work unless the list above
links to it. The 2027-01-02 audit found no open deployment work in those files:
production runs `ec4bbfd08` (web, api, worker, scan; image `sha256:78fa9d4d…`)
and the only remaining item is the browser-level analytics verification in the
record above.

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
FAQ full width with the code animation behind it; Web-only, `deployed`, verified on RR `f8b25265`.

[Sign-in false error](2026-12-12-signin-false-error.md) redirects a browser that already has a session instead of showing "Sign-in didn't finish" after a repeated sign-in. Reported production release `9fc82926`; current version and final fix need verification.

[GitLab account connections and managed reviews](2026-12-13-gitlab-account-connections.md)
tracks the OAuth registration, database, API, Web and GitLab runtime prerequisites.
Production is `in_progress`: the account connection works, protected review is
configured, and the complete E2E is not recorded.

[GitLab install: first real run fixes](2026-12-13-gitlab-install-real-run.md) fixes the install provisioning defects found by the first real gitlab.com run (broken and duplicate setup MRs, replaced pipelines) and lets the web wizard record GitLab projects through an owner routine (migration 000175) and its post-ACL web grant. Production is `pending`.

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

[Review risk indicators](2026-12-27-review-risk-indicators.md) tracks the production Web route and the paired Action and GitLab rollout. Production serves both SVG layouts, uses Action `v1.0.251` on `workflow-v1`, and has both selected managed GitLab branches on the attested image.

[Paired Action 250](2026-12-25-paired-action-250.md) tracks producer registration,
the Action refs, the GitLab runtime image and the `workflow-v1` promotion. Production
is `in_progress`: 250 is registered and selected, `workflow-v1` is promoted
and the GitLab image is published; selecting that image and the E2E checks remain. Staging is `pending`.

[Merged setup webhooks and repeated GitLab reviews](2026-12-26-webhook-lock-gitlab-rereview.md) -
API webhook lock, bounded GitLab read retries and a new GitLab runtime image; production `installed` (RR `f7b5b7b5`), a live repeated GitLab review is not checked yet; staging `pending`.

[Batch rollout f8b25265](2026-12-25-batch-f8b25265.md) - #1144, #1145 and #1147 with
Action 250; production `installed`, previous release `9dd056a1`.

[Batch rollout a4b71f34](2026-12-20-batch-a4b71f34.md) - #1125-#1128 with Gateway
`efdcd87` and native `1e855791`; production `installed` on 2026-12-20, RR since
replaced by later releases.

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

The final NVIDIA profile/API configuration window ungated at `2026-11-15T01:50:12.132Z` (admission 142.293 seconds/full 106.377 seconds). Catalog/capabilities expose the old seven plus NVIDIA; API policy preserves its old three/defaults plus NVIDIA. Service config `49ba7d0e…`, bootstrap `b3f0c8f4…`; same signed image/source/FILE 66, no migration, production NVIDIA account or model call. [Full recovery/availability evidence](2026-11-14-producer-registry-file.md#final-nvidia-availability-and-native-98-recovery) records the refused 128-vs-640 candidate, premature proxy restoration and real outage, native 98's 64-receipt count-cap repair, all retained state and rollback limitation. The bounded PR 35 semantic reply and complete Usage stands remain the live model qualification; no production inference is claimed.

## Task index

[GitLab repository transfer](2026-12-27-gitlab-repository-transfer.md) - R05, migrations 000207 and 000208 and optional operator cutover. Staging `pending`, production `pending`.

[Progress comment removal](2026-12-20-progress-comment-removal.md) - a finished review deletes the GitHub progress comment; failed or cancelled reviews get a separate outcome notice. Worker-only ordinary rollout; staging `pending`; production `installed` (RR `2372422a`, 2026-12-20), feature acceptance unverified. No migration or configuration.

[Review merge-risk score](2026-12-19-review-merge-risk-score.md) - summaries show "Review score N/5" with reasons and the banner shows the score; Web must ship before publishers send `risk`. Staging `pending`; production `installed` (RR `a4b71f34`, 2026-12-20), feature acceptance unverified. No migration or configuration.

[Plain-language progress comment](2026-12-19-progress-comment-plain-language.md) - the GitHub progress comment shows a step bar while the review runs, ends as one short line, and explains unusual endings simply; counts move to a hidden state line read by the hosted canary. Worker-only ordinary rollout; staging `pending`; production `installed` (RR `a4b71f34`, 2026-12-20), feature acceptance unverified. No migration or configuration.

[Identity GitHub/GitLab.com/Google sign-in](2026-12-01-identity-social-sign-in.md) — shared Identity contracts `0.1.0` are now published with verified registry integrity, signatures and attestations; ReviewRouter R6 production composition remains under exact-head native/actual-host qualification. Joint SSO uses the pinned GetTok consumer. Staging is pending. Production is `installed` on RR `5fc2a884` (2026-12-11) with the central selection and GitHub/GitLab brokers (Google is not offered); the owner's real GitHub sign-in is verified, a completed GitLab sign-in and real sign-ins of the 11 migrated owners are not. See the [adoption rollout](2026-12-04-shared-identity-adoption.md#production-rollout-2026-12-11-actual).

[Coordinated Action 1.0.246 release](2026-12-01-paired-action-246.md) — production runtime `d524c09d` / image `8fc0b00b`, Gateway `0cd89a48` and Native `8f47de2c` installed; legacy16 drain and 12 migrations/ACL verified. Action 246 is registered and `workflow-v1` is promoted; ordinary-case exact 246 App publication/native closure are verified (1/1, one Major,7/7 ACK). The intentionally buggy fixture correctly blocked merge; legacy quality issues remain tracked. Staging is unverified.

[Production incident diagnostics](2026-11-29-production-incident-diagnostics.md) — worker, Gateway and native diagnostics published on main; Gateway/native profile CI and all 24 earlier Skills browser cases passed. The dependent verifier, API diagnostics and additive repository-webhook authority fix now include the owner f867 recovery-main integration. Fresh combined 179-migration HTTP/fenced/handler 110, API/privacy/relay 249 executed assertions, release/catalog 518 and a separate 50-checkpoint modern/legacy/closed-gate/tamper grant contract passed. 38 additional API/relay cases were not executed. Exact published-head CI and normal main adoption are tracked on PR #1041; earlier 176/106, 102, 370 and 18-verifier-PG evidence retain their own source boundaries. Staging and production are `pending`. Adopt #1040 migrations 169/170, then this task's 171 and canonical grants before the new API/verifier. Production readers/emitter/schema were adopted at `d524c09d` in paired 246; role/correlation and signed-webhook acceptance remain separate. See [current production evidence](2026-12-01-paired-action-246.md). Staging is unverified.

[Identity actual Web central-auth composition](2026-11-29-identity-actual-web-composition.md)
connects the selected auth owner to the real Web routes, RSC readers, dashboard,
and worker. Current completion requires 27 actual-host observations (19 central
Web, seven lifecycle and one existing native baseline), six joint GetTok/RR
cases, 15 lifecycle PostgreSQL cases and 26 actual screenshots. Only the
`identity` scope is accepted; the removed full GitLab profile is not executable.
The native auth gate requires 28 cases (13 central-session PG, 12 native-user PG,
three workspace units), with eight closure units and 15 isolated browser cases.
Focused source qualification selects 17 unit files/595 cases. Current-source
native and runtime qualification remain required; no old receipt certifies this
changed input. The disposable TEST checkout selects exactly two construction
modules; checked-in activation defaults, production deployment and the published
SDK gate are unchanged.

[Identity R5 ordinary lifecycle inbox and denial floor](2026-11-29-identity-r5-ordinary-lifecycle.md)
is a source-only successor of native namespace source `739f3dd6` (tree
`71ac9490`, 5,240 files). It adds exact additive SQL172, immutable
consumer-scoped receipts, a tuple-keyed monotonic denial floor and authenticated
status reconciliation through two transactions, followed by confirmed broker
ACK. Pending denial cannot be discharged by a human login; ACTIVE status cannot
renew original session facts or rehydrate lost proof. The fixed worker operation
and explicit TEST-only Web/worker construction use actual public Connect and
NATS adapters without changing checked-in activation defaults.
Its 23 new unit cases, 15 PG cases, 16 catalog additions, seven actual-worker
cases and complete joined-host execution are authored but not run. The native
predecessor's 22 phases/608 selected units and earlier R3/R4 results remain bound
to their original source; they do not qualify this successor. Native locks,
full strict/lint, migration/PG, actual Web/RSC/restart and worker evidence,
ordinary CI, deployment and production policy admission remain pending.
Production code is now `installed` on RR `5fc2a884` (2026-12-11) with the
central lifecycle worker; its actual denial, replay, drain and recovery cases
remain unverified.
The separate terminal closure record and all historical entries below are
preserved.

The earlier joined source `817fde7670198668a29ba0bec5065dbeed6ad8cc`, tree `3be468991f3ba9f82bfca12327472b2cce7897e2`, contained 5,248 files and 181 migrations. The current source preserves all 179 main migrations and adds only `000169_central_identity_sessions`, `000170_github_connection_consent` and `000172_central_identity_lifecycle_inbox`, for 182 SQL migrations. The removed GitLab namespace/product-consent candidate does not alter existing GitLab behavior. Select its exact reviewed commit from PR #1039; its native and browser qualification remains pending. No staging or production operation is recorded.

The historical fully executed Identity consumer below is `2365b0d69b8e58afc6213ba306fe0eb76121397d`,
tree `bd88ed2d4c0accdf8ca6ded2da427ce2b8954cb3` (5,230 files, 178 migrations).
Its [R3 ordinary receipt](2026-11-29-identity-r3-live-proof.md#latest-executed-source-consumer-2365)
in run `46297744909` passed all 20 phases, 25 real PostgreSQL, three workspace
unit, eight closure unit and 15 browser cases. Its [R4 native/UI receipt](2026-11-29-identity-r4-github-consent.md#latest-executed-source-consumer-2365)
in run `46297964828` passed all 45 phases, 52 PostgreSQL / 40 unit cases,
the full migration chain, six viewport/theme contexts, 200% text witness,
18 inspected images and cleanup. Independent durable verification bundles are
`d86517413a6718feaec2004d02c46993878b3166` (R3) and
`496ce46530954cfaac7a37bac403c8e8b318b393` (R4).
These receipts remain exact-source evidence as further implementation proceeds.
Actual-Web central authentication, ongoing lifecycle delivery, selected
legacy-owner proof and R6 production readiness retain their own accepted-plan
gates. New GitLab instance/product-consent work is outside this delivery; its
historical receipts and failures keep their original scope and outcomes. Protected merge and natural main checks remain separate
from TEST qualification and application deployment. Earlier records follow.

[Identity R4 explicit GitHub consent](2026-11-29-identity-r4-github-consent.md)
has an earlier complete source/UI qualification on joined consumer `840212f1`
(main `661c8dd3`, native merged lock `df33cc52`, shared toast-title correction)
plus six-file fixture `c6d559a4`. Run `46277398834`, job `141391623600`,
passed all 45 phases and all 52 PostgreSQL / 40 unit cases, full migrations,
six viewport/theme contexts, 200% text witness and cleanup. All 18 actual PNGs
were inspected: light/dark error titles are legible, the long account label
wraps, controls and focus stay visible. Artifact `15316259841` has SHA-256
`a01062fdb0b2d6f22921bbd91cd6821f113308bb6c18c305ed9ad54791e1b474`.
The exact fixed homepage poster was locally fulfilled six times, once per
context; unexpected external requests and runtime errors were zero. The
executed six-file fixture is preserved byte-for-byte; the four later doc
updates do not change its executed source scope. Separate fresh R3 on the same
consumer also passed, as recorded below. Final ordinary
[PR #1039 checks](https://github.com/777genius/review-router-ai/pull/1039/checks)
remain separately owned. Staging and real provider registration remain pending;
production code is `installed` on RR `5fc2a884` (2026-12-11). Hosted Actions now
execute and the billing interruption is historical.

The following R4 history retains each original source boundary. The increment
separates sign-in from repository grants and adds migration `000170`, revision-fenced
reconnect/disconnect and consent-only logout generations. Historical R4
`f7ce5f86` passed 30 preparation phases and 50 PostgreSQL / 29 unit cases in
run `46234674625`. Historical source `59ee5bfa` passed all 52 PostgreSQL /
40 unit cases, owning static/strict gates, full migrations and cleanup in run
`46251107938`. That first browser attempt stopped before any screenshot.
UI run `46253891178` retained the exact source proof, passed 37 fresh phases
and produced one missing/390/light PNG before the controlled consent redirect
timed out. With the corrected fixture, run `46256873158` passed 37 fresh
phases with zero external browser requests and runtime errors, then failed
the viewport assertion before the connected screenshot; numeric geometry was
not retained. Product `43463c0c` adds one paragraph-wrapping class. Its fresh
run `46258379066` passed all 52 PG / 40 unit cases, owning static/strict gates,
full migrations, cleanup and source custody. Its browser attempt stopped inside
the text-geometry callback before clipping assertions, with zero external
requests/runtime errors and one inspected missing/390/light image. Later run
`46264316645` retained those exact 92 source cases and passed 37 of 38 executed
fresh phases, then located the missing second-tab Disconnect target after the
first real disconnect and its database/session assertions. Its two PNGs match
the inspected missing/connected images; no DOM/navigation cause was retained.
Separate `46263975478` failed metadata preflight before native/browser execution.
The held-request run `46266229420` then timed out at its expired-URL/default-load
wait without retaining an HTTP response or cause. Run `46268316047` observed that
the exact original Request produced no Response object before the later load
check. Both retained the same two PNGs, zero external/runtime errors, 37 of 38
fresh phase passes and the exact current-source 92 cases; neither completed UI.
The pre-browser OPTIONS readiness run `46270141856` then passed the exact
original-POST 303/expired and stale-tab recovery checks before the immediate
End-key Sign out focus assertion failed at journey line 603. It passed 37 of
38 executed fresh phases; `actual-ui` failed after 26,028 ms. Closed 14 files/
all 13 outputs, source custody, retained 92 cases, migrations and cleanup were
verified. The same two PNGs and zero completed contexts do not complete the
six-context/18-image matrix or 200% text witness. Run `46271696443` then passed
the focus and synthetic signout-failure/cookie/SQL checks, but timed out at the
page-heading wait with the menu open before the error-state capture. It passed
37 of 38 fresh phases; the 58,541 ms UI failure retains two PNGs and zero
completed contexts, with source custody, migrations and cleanup verified.
Separate visual run `46273210651` completed six progress contexts and all 18
images, but its final assertion failed on six unexpected external requests.
Those URLs were not retained. Actual light-theme error images exposed a pale
notification title; the follow-up adopts the body's existing theme-aware text
class. That new source and the local poster fixture were subsequently qualified
by the exact `840212f1` run recorded above; no full UI pass is claimed for the
earlier candidate. Earlier transport causes and unrecorded external destinations
remain unknown. The published join `65ec60fa` with main `661c8dd3` changed
shared runtime and the root lock, requiring fresh R3, ordinary CI and all
45 R4/UI phases including 52 PostgreSQL and 40 unit cases. The current R4
run satisfies its fresh qualification requirement. Exact-`43463c0c` proof
`14c74682` cannot qualify that new baseline and was not substituted for
the fresh reports. Prior RR59 and `43463c0c` passes retain their scope.
Callback registration, ordinary rollout and environment evidence remain pending;
the existing GitLab connection path is unchanged by this increment.

The [durable R4 receipt](https://api.github.com/repos/777genius/review-router-ai/git/blobs/1c57a2530d0fc0180ed9801698f45ab735531a9d)
retains the sealed manifest, exact 52/40 projections and both full independent
audits plus the all-18-image review. The six-file README remains its immutable
prequalification note, now satisfied by actual `55df5b6e`. Three subsequent
ordinary-CI TEST-harness corrections address the provider-accounts loader/public
auth bridge and strict 175-entry migration inventory. Product code and the six
UI blobs stay exact; these later test inputs require separate validation and
ordinary final-head/resulting-main CI.

The later [catalog and runtime follow-up](2026-11-29-identity-r4-github-consent.md#current-catalog-admission-and-generated-runtime-follow-up)
records actual C1 qualification (48 unit / 27 PostgreSQL cases) and both Operator S
cases on `a518fed7` in run `46284600066`; the separate existing H-mode skip
remains explicit. Ordinary CI then exposed checkout admission limited to 173
migrations and a stale generated conflict runtime. The checksum-bound correction
preserves historical catalogs, and native run `46289892447` passed all 342
targeted cases, owning formatting, runtime generation/parity and Action smoke.

The six later TEST fixture corrections passed all 84 existing cases in [native qualification](https://github.com/agent-teams-ai/identity/actions/runs/46291971079) on helper `ccf924b1b7b86d1b6924e677860b7cdc19d89b0a`, with zero failures, skips or todos. Native formatting and source closure were also verified; product auth code remains unchanged.

The ordinary final-head and resulting-main checks retain their own scope.
Staging remains pending. Production code is `installed` on RR `5fc2a884`
(2026-12-11); callback registration and the consent journey remain unverified.

[Identity R3 TEST live proof](2026-11-29-identity-r3-live-proof.md)
retains the earlier qualification on joined consumer `840212f1` and producer
`5b51856e`. Run `46279056085`, job `141396835011`, through Identity caller
`1898c00b` passed all 20 phases, 28 auth cases (25 real PostgreSQL plus three
workspace unit), eight closure application and 15 actual browser cases,
strict, mandatory cleanup and complete source custody. Artifact `15316714180`
is 463,650 bytes, SHA-256
`192741dbeb5b4a01a4819f7d414dc50b35880178262126bf8f57bd772714d279`;
the closed 12 files/all 11 outputs and full consumer/producer trees were verified.
The running host is the checked-in isolated TEST composition; this does not
enable central authentication in product Web or publish its TEST SDK.

The fixture
retains the public P5 pin in the isolated Next host and qualifies process-restart
denial while original facts remain live, followed by a new genuine login.
Historically qualified R3 consumer `59ee5bfa` with Identity `5b51856e` passed all 20 phases in
the R3 job of run `46245053148`: 28 mandatory auth cases (25 real PostgreSQL and three mocked
workspace unit cases), eight closure application cases, 15 browser cases,
strict, mandatory cleanup and source custody. Its SDK and frozen lock reproduce
preparation run `46242751556` on `25d62051`.
Predecessor `fad4e23b`, using Identity `5d8a3e62`, passed 15 browser,
27 auth cases (24 real PostgreSQL and three workspace unit) and eight application
cases in run `46219450725`; that remains historical evidence.
The earlier `43463c0c` + main `661c8dd3` join is consumer `840212f1`
with changed shared runtime and root lock. The fresh owning R3 result above
fulfills its original case, strict, cleanup and source-custody requirements.
The fresh R4/UI run is a separate result and did not run R3. Final ordinary
PR gates remain distinct. No production authentication activation or
deployment is included in this increment. Production code is now `installed`
on RR `5fc2a884` (2026-12-11) under the central Identity selection; the
restart-denial witnesses were not exercised there.

[Identity R5 terminal participation](2026-11-29-identity-r5-terminal-closure.md)
adds a bounded auth-owned closure use case and TEST loss/reconciliation cases.
Exact consumer `2365b0d6` passed the ordinary R3 suite above. Protected merge,
natural main checks and ordinary application rollout remain separate. It reports
only `repair-required`; ongoing product lifecycle delivery and physical erasure
are not established by this terminal-participant receipt. Production code is
`deployed` on RR `6e4f9872` (2026-12-12): a terminal closure of a disposable test
account was exercised live (fence, revoked sessions, `repair-required`, refused
sign-in); erasure does not exist and was not exercised.

[Identity R0 compatibility](2026-11-28-identity-r0-compatibility.md) — the original nine-case qualification remains historical. Ordinary run `46297744909` on consumer `2365b0d6` passed the current 15-browser, 25-PostgreSQL, three-workspace-unit and eight-closure-unit contract, strict before/after Next, owned cleanup and full source custody using checked-in source and the frozen lock. Natural resulting-main verification remains required. This task installs repository CI; it does not select production policy or activate application authentication.

[Landing walkthrough update](2026-11-28-landing-video-update.md) — new Mux asset, Web rollout and production playback verification pending.
[Landing walkthrough with GitLab sign-in](2026-12-19-landing-video-gitlab.md) — production serves the new playback ID (RR `f8b25265`); browser playback verification pending.
[Already connected OAuth account sign-in](2026-12-20-oauth-already-connected-sign-in.md) - an unconfirmed new OAuth sign-in points to refreshing the existing connection. Web-only ordinary rollout; staging `pending`; production `installed` (RR `2372422a`, 2026-12-20), feature acceptance unverified.
[Unconfirmed sign-in never blocks the connect form](2026-12-20-unconfirmed-signin-never-blocks-connect.md) - an unconfirmed or declined request stays a status line above the form, rechecks itself and hides after 10 minutes; Add provider stays unlocked. Web-only ordinary rollout; staging `pending`; production `installed` (RR `6f2a83a9`, 2026-12-20), feature acceptance unverified.

[Repository and connection experience](2026-12-21-repository-and-connection-experience.md) - repository controls, pause autosave and reconnect/recovery presentation; production `installed` (RR `f8b25265`, 2026-12-25), feature acceptance unverified. The principal conflict and Identity redirect remain separate.

[Persistent sign-in](2026-12-25-persistent-sign-in.md) - the server renews sessions with an Identity refresh token instead of sending people through sign-in. Needs an Identity release, one Keycloak client scope, migration 000196 and a Web setting, in that order; staging and production `pending`.

[Session return and Repositories page](2026-12-25-session-return-and-repositories-ui.md) - an open page returns by itself after the short session ends, and Repositories sources move into the Add workspace dialog. Web-only ordinary rollout; staging `pending`; production `installed` (RR `f8b25265`, 2026-12-25), feature acceptance unverified.

[Signed-out return to sign-in](2026-12-20-signed-out-return.md) - an ended Identity session returns through sign-in instead of the home page or a false "access changed". Web-only ordinary rollout; staging `pending`; production `installed` (RR `6f2a83a9`, 2026-12-20), feature acceptance unverified.

[Consistent GitLab sign-in and flat repository sources](2026-12-20-consistent-signin-flat-sources.md) - the landing GitLab CTA signs in with one click and lands on the dashboard, the account sign-in keeps its subsection, and Repository sources is a flat list. Web-only ordinary rollout; staging `pending`; production `installed` (RR `2372422a`, 2026-12-20), feature acceptance unverified.

[GitLab authority check transient retry](2026-12-20-gitlab-authority-transient-retry.md) - a throttled, erroring or timed-out gitlab.com revision check returns the retryable 503 instead of a final 401, and a successful check is shared for 10 s. API-only ordinary rollout; staging `pending`; production `installed` (RR `2372422a`, 2026-12-20), feature acceptance unverified.

[NVIDIA relay GitLab source gate](2026-12-20-nvidia-gitlab-source-gate.md) - the NVIDIA relay gate accepts a bound gitlab.com repository (not only GitHub) and local refusals before native preparation are logged with `stage:"resolve"`. API-only ordinary rollout; staging `pending`; production `installed` (RR `6f2a83a9`, 2026-12-20), feature acceptance unverified.

[GitLab publication after a revoked run](2026-12-25-gitlab-revoked-publication-reconcile.md) - migration 000198, the matching custody grant and the worker confirm comments GitLab already accepted, read-only; staging and production `pending`.

[GitLab publication on the managed review branch](2026-12-20-gitlab-publication-managed-branch.md) - migration 000194 admits the ready managed review branch; the subsequent custody ACL grant gives the trusted definer owner the exact configuration and pause reads it needs. Production image `9cf99cd3` and ACL `91fcb213` are `installed`; real GitLab publication acceptance remains pending; staging `pending`.

[Scale and recovery](2026-11-27-scale-and-recovery.md), [PR #1021](https://github.com/777genius/review-router-ai/pull/1021) — merged as `ef1d8be5`; the integration keeps the fenced webhook default from PR #1027 and ports the distinct failure cases. Source qualification checkpoints keep their original bindings. Additive indexes 165/166 were applied in the paired 246 migration window (2026-12-02); production code is `installed` on RR `5fc2a884` (2026-12-11). Task-specific rollout acceptance and staging remain unverified.

The [bounded dependency follow-up](2026-11-27-scale-and-recovery.md#bounded-dependency-security-follow-up-2026-11-29)
selects source-map-js 1.2.2, Vitest/mocker 4.1.12 and Vite 8.1.7 with its patched
Rolldown 1.1.8 dependency. Shared PostCSS 8.5.23 fixes the affected map-loading
line and matches Next 16.4.6's exact contract; the old Vite-specific override
is removed. SDK source pins and the separate upstream prepack warning remain
unchanged; current-source CI and ordinary image rollout remain pending.

The same task corrects the Historical89 alternate-checkout executable list:
the canonical Prisma URL helper is included in source-integrity validation and
the existing regression rejects a modified helper. A complete local PostgreSQL
17.12 migration/retention rehearsal passed with cleanup; hosted checks and the
real encrypted archive remain separately unqualified.
On published `c3ada8fa`, the unchanged original coordinator suite passed all
12 cases on Node `24.22.3`; full strict tooling, hosted checks, the real
encrypted archive and rollout remain pending.

Subsequent [CI on `c3ada8fa`](https://api.github.com/repos/777genius/review-router-ai/git/blobs/ed8dcca7a531aa322b3aef3141d42f29c5322222)
passed full Static, all 12 coordinator cases and the real encrypted PG/GPG
case (1/1). The full Vitest run still had two fixture failures, and the Review v2
credential round trip failed. Reviewed corrections in `ebdb8bec` and `047bd975`
require fresh aggregate CI on the integrated source; no full qualification or
staging/production deployment is claimed.

The same task repairs the canonical UTC credential-file round trip into
secret-safe PostgreSQL children. Only the exact owned UTC option is consumed;
caller, duplicate and noncanonical options remain rejected, and PostgreSQL
children keep the owned UTC environment without forwarding startup options.

The same task aligns two owning unit fixtures with their execution contracts:
the Prisma-envelope VM receives the real diagnostic helper and requires
assertion errors; the UTC PostgreSQL child consumes and checks its stdin SQL.

The same task integrates the accepted worker failure diagnostics from main
while preserving retained processor ownership and shutdown admission. The logger
uses the existing shared package; combined-source qualification remains required.

The same task refreshes the deterministic conflict runtime bundle after that
source integration. The original parity gate failed before rebuilding and passed
afterward; an independent rebuild matched, and all eleven original bundle/sync
tests passed. Current-source full CI and ordinary runtime release remain required.

The same task includes the account lifecycle cache-subscription correction and
its original-operation regression. Final-source checks, browser qualification
and the merged paired Action cold/joined executions remain required.

The captured v4 assignment-v1 restore correction and retained legacy-response
regression are included in the same task. The failed cold recovery run remains
recorded; final-source runtime qualification and rollout remain pending.

[Gateway management ingress](2026-11-27-gateway-management-ingress.md): production `installed`; native V2/V3 routes restored and read-only account metadata verified. Browser enrollment and connection mutations remain unverified.

[Provider and repository UI](2026-11-27-provider-and-repository-ui.md) — production `installed` on RR `5ab12e2d`; public readiness passed, authenticated UI verification remains pending.

Gateway close readback 2026-11-26: Gateway `a3dafad` installed; isolated joined relay/PostgreSQL/Gateway lost-ACK restart passed. Original admission expiry and bounded retries remain limitations; staging and production-observed recovery pending. Root disk approximately 1.67 GB free. See [evidence](2026-11-22-relay-completed-close-recovery.md#gateway-close-readback--2026-11-26).

Production relay update 2026-11-26: RR `f20a75ed` and compatible Gateway/native installed, fleet readiness passed; task-specific verification remains pending. Approximately 2.4 GiB remained after that earlier installation; see [installation](2026-11-22-relay-completed-close-recovery.md#production-installation--2026-11-26).

Multi-tenant reliability: [authorization, bounded recovery/maintenance, inventory and ruleset concurrency, usage pagination, workspace selection and Action streaming](2026-11-25-multi-tenant-reliability.md), [PR #1007](https://github.com/777genius/review-router-ai/pull/1007) — Web/API/worker, four additive migrations and the ordinary public Action runtime release; staging `pending`, production fleet and migrations `installed` on RR `5ab12e2d`. Live task-specific verification and the public Action runtime release remain pending; external-effect evidence is retained.

Scoped dashboard/worker modular refactor: [combined delivery and qualification](2026-11-25-scoped-modular-refactor.md), [PR #998](https://github.com/777genius/review-router-ai/pull/998) — combines #999, #1000, #1001, #1004 and the agent-workflow/suppression portion of #1002; the separate global Markdown/repository-tooling follow-up [#1002](https://github.com/777genius/review-router-ai/pull/1002) merged as `56a8b27c`. Historical checkpoint `ff30c381` passed production PostgreSQL E2E 17/17 and targeted native/static checks; its separate browser acceptance is not completed by the later tooling merge. Ordinary Web/worker rollout only, no migration or activation change; the recorded production code is `installed` on `6271ebe1`, while task-specific verification and staging remain pending.

Review dispatch past busy pull requests: [filter already occupied scopes before limiting due work](2026-11-23-review-requested-busy-scopes.md), [PR #994](https://github.com/777genius/review-router-ai/pull/994) - API/worker ordinary rollout; production code `installed` on `6271ebe1`, task-specific verification and staging remain pending. No migration; transactional claim and fencing remain authoritative.

PR #977 current CI correction (2026-11-25): [bounded installer, Skills and compiler-pilot repairs and recovered E2E](2026-11-23-architecture-phase2.md#current-ci-corrections-and-recovered-e2e--2026-11-25), [source-bound evidence](evidence/2026-11-25-pr977-ci-corrections.json) — `03aef06c` passed native Action72, exact OCR, complete fresh PostgreSQL paired45 and actual Native Accounts34. Its main installer failures and Skills23/24 timeout remain recorded. Exact reviewed workspace decisions, the held-response helper and the stale compiler-pilot wrapper check are corrected; all 35 installer cases, all 19 compiler-pilot cases, original full tooling strict and scoped lint/format pass with TypeScript 7.0.2 only. Corrected-head CI and full Skills/browser acceptance, protected merge and post-merge verification remain pending. Ready, unmerged; no deployment.

PR #977 earlier native paired qualification checkpoint (2026-11-25): [consumer-owned native profile](2026-11-23-architecture-phase2.md#earlier-consumer-native-paired-qualification-checkpoint--2026-11-25) — preserve immutable Action `1112a0f1`, all five suites and runtime assertions; first check the original project with TypeScript 7.0.2, then use its existing Babel/Jest with pinned Next's compiler-free TypeScript/CommonJS transform. Three local native/configuration regressions pass; actual Action transformer/suites, current browser/paired45 and required exact-head CI remain pending. Earlier [guard-only/source-bound results](evidence/2026-11-25-pr977-final-gate-followthrough.json) retain their actual sources; the earlier proposed producer-only resolution is superseded by this bounded consumer qualification. Ready, unmerged, no deployment.

PR #977 native adoption checkpoint (2026-11-25): [published Stack and remaining acceptance](2026-11-23-architecture-phase2.md#published-native-lint-adoption-checkpoint--2026-11-25), [source-bound evidence](evidence/2026-11-25-pr977-native-adoption.json) — Statistics `6378ee3f` and Stack `29e8386e`; ordinary frozen installation, 9 regressions, original full tooling/lint-format strict, complete 47+90 lint qualification and whole-repository guarded lint pass. The 20-rule oracle and 624-row ledger remain intact; six expected negative loads are blocked before initialization. First install/strict/qualification failures remain recorded. Full architecture still fails at the final metadata compiler SIGKILL after earlier subgates pass. Ordinary Ready CI, complete current E2E, merge and deployment remain pending; earlier reports keep their original sources.

PR #977 E2E follow-through (2026-11-25): [current evidence](evidence/2026-11-25-priority-e2e-followthrough.json) — incomplete. On `29e8386e`, frozen install and 9 Statistics regressions pass; complete lint/qualification bind to the recorded source/graph. Latest full tooling/architecture fail with SIGKILL. Corrected current backend and browser workloads are resource-blocked, with no new complete E2E lane; an aborted setup retains unverified old-namespace cleanup, with credentials removed and owned cluster/logs preserved. Historical `6b6f1d0` qualifies 62 backend cases and full tooling/architecture; its asset-restored UI fails 12/4 and Statistics fails before browser. Later `fcf03b67` changes CI/docs only. Draft, immediate `[skip ci]` publication; no CI wait, complete 78/78, merge or rollout claim.

PR #977 scoped review continuation (2026-11-25): [execution/evidence API ownership and qualification](2026-11-23-architecture-phase2.md#scoped-review-continuation--2026-11-25), [review receipt](evidence/2026-11-25-pr977-scoped-review.json), [source-identity mapping](evidence/2026-11-25-pr977-source-identity.json) — composition 3,129→166 lines, eight API-owned modules; independent 86-declaration/11-export parity, 250 focused tests, 157 architecture cases, three routing cases, original strict projects, actual production emission/import and fresh 17-case PostgreSQL E2E passed. Source `1169070c` and normalized `fd1089e6` have identical trees. Full lint and the final metadata native compiler remain unqualified; complete architecture failed with SIGKILL at that last step. No merge or deployment is claimed; original UI16/paired45 evidence stays historical.

Priority expansion of PR #977 (2026-11-24): [execution/context host decomposition and typed architectural policies](2026-11-23-architecture-phase2.md#priority-refactoring-checkpoint--2026-11-24), [scoped evidence](evidence/2026-11-24-priority-refactor.json) — source `a5ed3e93`, 14,288 new source-batch changes; 450 existing tests passed without skips, including real PostgreSQL recovery and Fastify transport. Original native strict projects, API emission/import and two independent reviews passed. Draft publication only; staging/production and full release acceptance remain pending.

ReviewRouter architecture phase II: [narrow Action and workflow feature ownership, conflict-runtime bundle parity, qualified Foundation/Get Modular dependency adoption](2026-11-23-architecture-phase2.md), [PR #977](https://github.com/777genius/review-router-ai/pull/977) — exact `e3a2e9d` passed 732/732 local PostgreSQL/host/recovery tests, three complete native owner checks and 165 maintained Prisma migrations; two generated builds match both committed Action bundles. Skills adds 144 actual module/PG/API cases; the complete paired lifecycle on `6013a91a` / Action `1112a0f1` passed 25/25. Statistics CI passed its frozen install, offline Prisma and Web native typecheck, then completed 18 journey records but failed metadata cleanup; its correction still needs a full browser rerun. The restored whole build passed 56/56 tasks, maintained production HTTP passed 12 pages/two redirects, and the complete Action artifact check passed; published frozen native-lint, corrected browser and final-head CI remain pending. Web/API/worker and source-bound Action bundle have **staging/production pending** and no deploy authorized. No schema or activation changes; join an approved coherent rollout only after final qualification.

Shared native compiler: [shared build/typecheck explicitly select the isolated TypeScript 7.0.2 helper](2026-11-22-shared-native-compiler.md), [PR #967](https://github.com/777genius/review-router-ai/pull/967) - production `installed` in `f20a75ed` after successful image build; staging remains `pending`. Next/ESLint retain classic APIs.

Native authority contracts: [eight feature packages select native compilation for 23 routes, retaining the original run-control declaration API](2026-11-22-native-authority-contract-compilers.md), [PR #972](https://github.com/777genius/review-router-ai/pull/972) - closed unmerged; its compiler selections and annotations reached main through #977 (`319e98fd`). Production `installed` on RR `5fc2a884` (2026-12-11); CI/staging `pending`. No runtime body, configuration, migration or activation change. Classic Next/ESLint/AST/formatter consumers remain.

Web build native checking: [qualify Next's supported TypeScript 7 CLI route](2026-11-23-next-native-typecheck.md) — Draft #983 publishes coherent dependencies and the contract-test loader; frozen setup, canonical Prisma generation, full production Web build, Next's own deliberate-error rejection, 180 contract scenarios and 8 compiled HTTP checks pass locally on inputs matching `cc455f2`. Browser scenarios remain pending after local Chromium socket denial and official installer HTTP 403; the existing CI Chromium lane is the ordinary continuation. Architecture/parser and compiler-cohort integration remains with its owners. No production rollout is authorized by this record.

Native TypeScript formatting: [retain the full Prettier gate and protocol generator through the official Oxc parser and the pinned public printer](2026-11-23-native-prettier.md), [PR #984](https://github.com/777genius/review-router-ai/pull/984) — full formatter corpus, 43 native regression checks, strict TS7 and 65 unchanged protocol outputs verified locally; full CI/compiler prerequisite and merge `pending`. The hero whitespace repair exactly reuses #959. No application rollout or production configuration change.

Provider fixture native AST: [dedicated-database oracle migration](2026-11-23-provider-fixture-native-ast.md) — [Draft #986](https://github.com/777genius/review-router-ai/pull/986), local provider suite **38/38** and bounded strict TS7 passed; main CI `pending` until the exact native parser/toolchain prerequisite and full required checks are integrated. Test infrastructure only, with no application deployment or database migration.

Native-only compiler entrypoint: [CLI and manual pilot migration](2026-11-23-native-only-compiler-pilot.md) — [#977 integration](https://github.com/777genius/review-router-ai/pull/977) preserves the [#987](https://github.com/777genius/review-router-ai/pull/987) implementation and original attribution. The original six-file native strict check and 18 tests are `verified`; the pilot termination correction, complete integrated tooling/pilot and main CI remain `pending`. Ten real emitted files, public/type/runtime contracts and unchanged historical source-bound receipts are recorded; no application rollout.

Runtime dependency remediation: [reviewed request-validation and subscription-runtime dependency versions](2026-11-23-runtime-dependency-remediation.md), [PR #959](https://github.com/777genius/review-router-ai/pull/959) — production `installed` in `f20a75ed`; staging and live provider acceptance remain `pending`. The coordinated rollout also updated Gateway/native and applied migrations.

Updated landing walkthrough: [the hero video uses the new 48.2-second 1080p Mux asset](2026-11-23-hero-video-v96.md) — production Web `deployed` previously; it is retained in the `f20a75ed` fleet.

Native provider parity: [catalog-driven connection forms, pinned recovery, native lifecycle and runtime identity](2026-11-21-native-provider-parity.md), [PR #959](https://github.com/777genius/review-router-ai/pull/959) — coordinated native/Gateway/SDK/RR implementation; apply additive migration `000161_native_connection_intent` and install compatible readers before native-method writers. Immutable-reader qualification preserves the exact SQL dependency closure across unrelated lockfile updates. Native provider edits retain their binding and model authority; personal enrollment validates recoverable nonces before side effects. Regenerated conversation source metadata follows the installed SDK; full-thread conversations require qualification against that source before rollout. Owner acceptance on 2026-11-25 excludes the exact TypeSafe row `typesafe-systemone-apikey-v1/api_key/provider_api_key` and still requires the other 52 provider/method scenarios; the original 53-row inventory and historical outcomes remain intact. Production `installed` on `f20a75ed`; ten native profile catalog entries including Anthropic and Gemini API are available, but live 52-scenario qualification remains pending. Staging remains `pending`.

A review without a GitHub runner keeps its place in the queue: [a review whose GitHub Actions job has no runner is no longer cancelled after 30 minutes; the same run waits up to 90 minutes after dispatch, the progress comment says it is waiting, and if no runner comes it says once that the review did not start and how to retry](2026-11-21-runner-starvation-requeue.md), [PR #955](https://github.com/777genius/review-router-ai/pull/955), analysis in [plan 88](../architecture/88-runner-starvation-requeue.md) - worker-only ordinary rollout, rides in the next bundle; staging and production `pending`. No migration, configuration, Web, API, Gateway, native or public Action change.

Native logger and tooling compiler routes: [logger build/typecheck and four root noEmit projects explicitly select the pinned native helper](2026-11-22-native-logger-tooling-compiler-routes.md), [PR #969](https://github.com/777genius/review-router-ai/pull/969) - merged as `7f2a331b`; production `installed` on RR `5fc2a884` (2026-12-11); CI and staging `pending`. Existing strict configs, source coverage and build ordering are preserved; classic API integrations remain. Separate from the shared compiler change in PR #967.

Fifth bundled rollout of 2026-11-21: [ReviewRouter `a02b1607` on all four roles, public Action 245 with FILE 73 and producer 245, and the host runbook clone URL](2026-11-21-bundle5.md) (#950, #952, #953; [review-router#408](https://github.com/777genius/review-router/pull/408) with #407) - production `deployed`: image `sha256:8d9dd8f3…`, no migration (ledger 168; #914 with migration `000160` is not in it); `v1.0.245` = `v1` = `workflow-v1` = `e0e5f8fa`, promoted after the canary (PR 146: App publication on producer 245, one run per revision, one progress comment and one summary edited in place, progress terminal equal to the summary; revision 1 red only by the merge gate on a major finding). The operator machine rebooted after the release dispatch; a read-only reconstruction found nothing applied before the windows. Old containers retained as `*-before-ovl-20261121122821519` and `*-before-file73-retained`. Not observed live: the #407 partial result at the allowance and the #952 incomplete progress line.

A review that reaches its model-request allowance keeps what it finished: [a managed OCR review refused at the 128-request allowance (or at the 4th output-limit turn) publishes the groups it already reviewed as a partial review instead of 0 of N files, partial summaries stop counting unfinished files as reviewed, and an incomplete progress comment with accepted parts drops its "Files fully reviewed" line (a lost review keeps "0 of N"); inference stays fenced and every unknown effect still fails closed](2026-11-20-ocr-request-budget-partial.md), [review-router#407](https://github.com/777genius/review-router/pull/407), analysis in [plan 87](../architecture/87-nvidia-large-pr-stability.md) - public Action runtime plus one worker formatter line; production `installed` in [bundle 5](2026-11-21-bundle5.md): `v1.0.245` = `e0e5f8fa` (FILE 73, producer 245) and RR `a02b1607`; neither the allowance case nor the incomplete-with-accepted-parts comment has been observed live yet; staging `pending`. No migration, configuration, Web, API, Gateway or native change.

Centered provider row on the landing hero: [the hero strip shows "POWERED BY OpenCodeReview" above the nine providers, both centered, and wrapped rows stay centered on desktop, tablet and phone](2026-11-21-landing-centered-providers.md), [PR #953](https://github.com/777genius/review-router-ai/pull/953) - Web-only ordinary rollout; production `deployed` in `a02b1607` ([bundle 5](2026-11-21-bundle5.md)), checked live at 390 px and 1440 px; staging `pending`. No migration, configuration, API, worker, Gateway, native or public Action change.

Native contract and review-state foundations: [seven packages select the isolated native compiler for 15 build/typecheck/contract-source routes](2026-11-22-native-contract-foundation-compilers.md), [PR #971](https://github.com/777genius/review-router-ai/pull/971) - merged as `8b63574e`; production `installed` on RR `5fc2a884` (2026-12-11); CI and staging `pending`. Protocol/capability/lock/review-state outputs preserve runtime and declaration contracts; scoped source-map differences and retained classic AST/API owners remain explicit. Separate from #967/#969.

Native service foundations: [ten independent feature packages select native build/typecheck for 20 routes](2026-11-22-native-service-foundation-compilers.md), [PR #973](https://github.com/777genius/review-router-ai/pull/973) - closed unmerged; its compiler selections reached main through #977 (`319e98fd`). Production `installed` on RR `5fc2a884` (2026-12-11); CI/staging `pending`. No source, config, dependency, export, migration or activation change. Classic API/formatter owners remain.

Native independent runtimes: [five packages select native build/typecheck for ten routes](2026-11-22-native-runtime-foundation-compilers.md), [PR #974](https://github.com/777genius/review-router-ai/pull/974) - closed unmerged; its compiler selections reached main through #977 (`319e98fd`). Production `installed` on RR `5fc2a884` (2026-12-11); CI/staging `pending`. Codex tuple declaration maps and the conflict-runtime production closure are explicitly deferred; their scripts remain unchanged. No source, config, dependency, export, migration or activation change.

Native UI, installation and Codex compilation: [three packages select native build/typecheck for six routes, with pinned UI alias identity and exact AST-derived Codex map anchors qualified](2026-11-22-native-ui-installation-codex-compilers.md), [PR #975](https://github.com/777genius/review-router-ai/pull/975) - closed unmerged; its compiler selections reached main through #977 (`319e98fd`). Production `installed` on RR `5fc2a884` (2026-12-11); CI/staging `pending`. DB prerequisite is compilation only. No source, style, config, dependency, export, migration or activation change.

Repositories page without a reload after setup confirmations: [the repository rows answer a burst of setup events with one server refresh instead of one each, so Next no longer falls back to a full document reload after the search rewrote the URL; the provider dialog keeps its other views disabled while a connect request waits, and an open connect form survives a failed account list reread](2026-11-20-accounts-line-review-followups.md), [PR #950](https://github.com/777genius/review-router-ai/pull/950) - Web-only ordinary rollout; production `installed` in `a02b1607` ([bundle 5](2026-11-21-bundle5.md)), the signed-in dialog check needs the owner; staging `pending`. No migration, configuration, API, worker, Gateway, native or public Action change.

- [Relay stale close capability recovery](2026-11-27-relay-stale-close-capability.md): exact pre-expiry retry after a definite 401; production installed on `6271ebe1`, live recovery verification and staging pending.
- [PostgreSQL automatic restart deferral](2026-11-27-postgresql-maintenance-deferral.md): production override installed; actual unattended-upgrade observation and staging pending.
- [Durable GitHub webhook delivery](2026-11-27-webhook-effect-fence.md): all six production paths and bounded known-delivery recovery implemented; recorded checkpoint `7bb2a59d` passed PostgreSQL 160/160 and matched the 127-test unit inputs. The final-source follow-up preserves live lease duration, rejects malformed pagination relations and qualifies exact race/rollback and pre-admission query work; native and current-head CI gates remain required. The PR #1021 catalog has 176 migrations; the joined Identity checkout has 178. Staging and production remain `pending`; controlled writer drain includes index construction, with no operational rollout or replay performed.
- [Unconfirmed webhook acknowledgement](2026-11-27-webhook-unconfirmed-delivery.md): do not acknowledge an unfinished delivery as successfully processed; staging and production pending.
- [Relay close and pressure-batch diagnostics](2026-11-22-relay-close-diagnostics.md): #962 preparation observations plus an aggregate continuation; API observability is pending staging and production rollout. Production fenced readers, migrations and ACL were adopted in paired 246; live-event/outbox, restricted-role and widening verification remain separate. See [current production evidence](2026-12-01-paired-action-246.md). Staging is unverified.

Bound close-authority database work and drain restored closes on shutdown: [relay close authority bounds](2026-11-23-relay-close-authority-bounds.md) - API-only, depends on #970 and #988; staging `pending`, production `installed` on `f20a75ed`, with live verification pending. Limits close-authority phases, not all DB traffic or tenant fairness.

Retained completed Gateway closes recover before expiry: [a v4 review with a lost close acknowledgement retries the same operation under pressure and with bounded background backoff, preserving publication authority and unknown custody; the restored-session followup retains its first close intent and original deadline after durable-binding recovery](2026-11-22-relay-completed-close-recovery.md), [PR #970](https://github.com/777genius/review-router-ai/pull/970) plus its required restored-session followup - API-only ordinary rollout; staging `pending`, production `installed` on `f20a75ed`; real Gateway qualification remains pending. The wider f20 rollout included migrations and compatible Gateway/native changes; recovery after bearer expiry remains unqualified.

Fourth bundled rollout of 2026-11-20: [ReviewRouter `be5c879d` on all four roles, public Action 244 with FILE 72 and producer 244](2026-11-20-bundle4.md) (#947, #948; [review-router#406](https://github.com/777genius/review-router/pull/406) with #405) - production `deployed`: image `sha256:02248832…`, no migration; `v1.0.244` = `v1` = `workflow-v1` = `b4d64b2f`, promoted after the canary (PR 145: App publication on producer 244, one run per revision, one progress comment and one summary edited in place, progress terminal equal to the summary; revision 1 red only by the merge gate on a major finding). Old containers retained as `*-before-ovl-20261120144913561` and `*-before-file72-retained`. Quiet rule: a completion process counts as new by `createdAt`, not `updatedAt`. Observed UI e2e timing flake under CPU load in `review runtime readiness` (theme click outside the spec's retry loop), follow-up.

A sole free OpenRouter reviewer gets a daily limit notice: [the reviewer roster says once that an OpenRouter `:free` model has a daily request limit when it is the only reviewer, and offers Add a second reviewer; saving is never blocked](2026-11-20-daily-limit-notice.md) - Web-only ordinary rollout; production `installed` in `be5c879d` ([bundle 4](2026-11-20-bundle4.md)), notice string served, the signed-in check needs the owner; staging `pending`. No migration, configuration, API, worker, Gateway, native or public Action change.

GitHub revision reads survive a few seconds of GitHub trouble: [the API reads a pull request revision again after a transient GitHub failure (5xx, 429, rate-limit 403, dropped connection), at most 3 times with jitter within the existing 15 s read deadline; everything else refuses exactly as before](2026-11-20-revision-read-retry.md), plan 86 step 5 - API and worker ordinary rollout; production `deployed` in `be5c879d` ([bundle 4](2026-11-20-bundle4.md)) together with the Action side (review-router#405) in `v1.0.244`: one retry line on 2026-11-20 16:31:02 (503) and no refusal after it ([bundle 5](2026-11-21-bundle5.md)); the Action side has not met a blip yet; staging `pending`. No migration, configuration, Web, Gateway, native or public Action change.

Third bundled rollout of 2026-11-20: [native 105 (sub2api #104 five-minute model snapshots, #105 NVIDIA status behind the bare 502), ReviewRouter `1d92ee85` on all four roles, public Action 243 with FILE 71 and producer 243](2026-11-20-bundle3.md) (#943, #945; [review-router#404](https://github.com/777genius/review-router/pull/404) with #403) - production `deployed`: native `d6ecc3d2…` swapped under the admission gate (about 5 s fenced, `READY_FENCED`, NVIDIA snapshot lifetime 60 s to 300 s), Gateway 115 unchanged, image `sha256:abf7f4a9…`, no migration; `v1.0.243` = `v1` = `workflow-v1` = `1db48dfa`, promoted after the canary (PR 144: App publication on producer 243, one run per revision, one progress comment and one summary edited in place, progress terminal equal to the summary). Old containers retained as `*-before-ovl-20261120072018496` and `*-before-file71-retained`. Quiet rule: a publishing attempt counts only with an active claim or when new (stuck attempt on PR 944).

Native chat bridge reports the NVIDIA status behind its bare 502: [a rejected NVIDIA request or a lost upstream connection now leaves one closed `gateway_native_response_failure` line (`http_status` with the status, or `transport`) in the Gateway journal; the caller's answer is unchanged](2026-11-20-native-chat-bridge-status-diagnostic.md), [sub2api#105](https://github.com/agent-teams-ai/sub2api/pull/105) `f10a3801` - native only; production `installed` in native 105 together with `7438a489` (#104) ([bundle 3](2026-11-20-bundle3.md)), no bare NVIDIA 502 since, so not observed yet. No Gateway, API, worker, Web or Action change.

Relay returns the real cause of a failed companion request: [an OCR or other Account Gateway model request that fails inside the relay now reports its closed cause (`upstream_failure`, `forbidden`, `authorization_denied` or `relay_unknown`) as `cause` next to the unchanged `companion_request_failed` and as `relayCode` in the API log; code, status and effect are unchanged](2026-11-20-relay-companion-real-code.md), plan 86 class 3 - API-only ordinary rollout; production `deployed` in `1d92ee85` ([bundle 3](2026-11-20-bundle3.md)): four companion failure lines with `relayCode` seen since bundle 4 ([bundle 5](2026-11-21-bundle5.md)); staging `pending`. No migration, configuration, Web, worker, Gateway, native or public Action change.

Fully covered review stays complete when a quote has no unique span: [a managed OCR review that covered every file no longer ends red only because a finding's quote matches no unique HEAD span; the finding stays at file level without an anchor or patch](2026-11-20-ocr-unverified-span-advisory.md), [review-router#403](https://github.com/777genius/review-router/pull/403), analysis of the other failure classes in [plan 86](../architecture/86-review-failure-classes-fixes.md) - public Action runtime only; `deployed` in `v1.0.243` ([bundle 3](2026-11-20-bundle3.md)) and kept in `v1.0.245`: the [bundle 5](2026-11-21-bundle5.md) canary had an unverified span and stayed a complete review (1/1 files, no `context_inspection_incomplete`). No migration, configuration, Web, API, worker, Gateway or native change.

Progress comment ends with the summary's coverage verdict: [when the published summary says "Review incomplete" (for example unverified native spans with every part finished), the progress comment ends as "Review incomplete" instead of "Complete", from the same verdict the summary shows](2026-11-20-progress-terminal-coverage-truth.md), [PR #943](https://github.com/777genius/review-router-ai/pull/943) - worker-only ordinary rollout; production `installed` in `1d92ee85` ([bundle 3](2026-11-20-bundle3.md)), canary Complete next to a complete summary, the incomplete case not observed yet; staging `pending`. No migration or configuration.

Second bundled rollout of 2026-11-20: [ReviewRouter `d2f42908` on all four roles, public Action 242 with FILE 70 and producer 242, and 883 expired private material rows deleted](2026-11-20-bundle2-action-242.md) (#939, #941; [review-router#402](https://github.com/777genius/review-router/pull/402) with #401 and the #931 conflict runtime bundle) - production `deployed`: image `sha256:3da99827…`, no migration; the private material expiry (883 rows of 46 investigations, count-guarded, one transaction) and the image swap ran in one strict quiet window, FILE 70 and the producer registration in the next; `v1.0.242` = `v1` = `workflow-v1` = `cea507a8`, promoted after the canary (PR 143: App publication on producer 242, one run per revision, one progress comment and one summary edited in place, no unfinished-parts line on Complete). Old containers retained as `*-before-ovl-20261120033036871` and `*-before-file70-retained`. Owner finding: a Complete progress comment next to a "Review incomplete" summary when quoted spans cannot be verified (pre-existing on 241).

Complete progress comment without an unfinished-parts line: [a Complete comment no longer also says "Parts that could not be finished" for an optional part or a reviewer another one covered](2026-11-20-progress-complete-unfinished-line.md), [PR #941](https://github.com/777genius/review-router-ai/pull/941), seen on social-monitor#782 after rollout `9ee93eb1` - worker-only ordinary rollout; production `deployed` in `d2f42908` ([second bundled rollout](2026-11-20-bundle2-action-242.md)), canary Complete comments without the line; staging `pending`. No migration or configuration.

Bundled rollout of 2026-11-19/20: [ReviewRouter `9ee93eb1` on all four roles, progress comments on for every repository](2026-11-19-progress-comments-enabled.md) (#926, #934, #933, #938, #935, #930, #932, #937; tooling #927, #929) - production `deployed`: image `sha256:a032a165…`, no migration; 1144 historical progress rows expired in one guarded transaction right before the swap; the four `REVIEW_ROUTER_PROGRESS_*`/`HOSTED_PROGRESS_*` keys unset on api, worker and scan in the same fleet run; old containers retained as `*-before-ovl-20261120000752907` (they carry the old env with writes off). Canary PR 142 and real reviews: one progress comment edited in place, one summary edited in place on a second push. Before it, a bounded build cache cleanup raised free space on the host from 12.9 to 91.4 GB. Owner items: stale publication operations, completion processes and investigation turns, expired private material kept past expiry, unused images.

Private material prune past an unverifiable dossier: [the private-material retention step fails only the investigation whose dossier cannot be verified and keeps pruning the rest of the batch](2026-11-20-private-material-prune-isolation.md), [PR #939](https://github.com/777genius/review-router-ai/pull/939) - worker-only ordinary rollout; production `deployed` in `d2f42908` ([second bundled rollout](2026-11-20-bundle2-action-242.md)): no private-material failure, 100 rows pruned per pass; staging `pending`. No migration or configuration. The 883 expired private-material rows that no code path can prune were deleted by owner decision in one guarded transaction during that rollout.

No manual refresh in provider setup: [the reviewer roster, the setup dialog and the public model catalogs read their data again by themselves and show one status line with Try again only after a failure; the "Refresh accounts" buttons are gone](2026-11-20-no-manual-refresh-provider-setup.md), [PR #937](https://github.com/777genius/review-router-ai/pull/937) - Web-only ordinary rollout, bundled with the next Web release; production `installed` in `9ee93eb1` ([bundled rollout](2026-11-19-progress-comments-enabled.md)), the signed-in check needs the owner; staging `pending`. No migration, configuration, Gateway or native change.

Oversized pull request explained on the PR: [when hosted admission refuses a review over the changed-line ceiling, the pull request gets one ReviewRouter comment with the real numbers and where the limit lives; the refusal itself is unchanged](2026-11-20-oversize-review-notice.md), [PR #938](https://github.com/777genius/review-router-ai/pull/938) - API-only ordinary rollout; production `installed` in `9ee93eb1` ([bundled rollout](2026-11-19-progress-comments-enabled.md)), notice not observed yet; staging `pending`. No migration, configuration, Web, worker, Gateway, native or public Action change.

Progress comment terminal promotion and retries: [a posted progress comment moves from "Assembling results" to its final state after the review is published, because a sweep retries lost terminal promotions and ordered-fallback reviews count as Complete; database serialization conflicts are retried and repairs get a fresh failure budget](2026-11-20-progress-terminal-promotion-retry.md), [PR #934](https://github.com/777genius/review-router-ai/pull/934), fixes from the open review threads on [PR #821](https://github.com/777genius/review-router-ai/pull/821) - worker-only ordinary rollout; production `installed` in `9ee93eb1` ([bundled rollout](2026-11-19-progress-comments-enabled.md)), one historical row (padelapp #833) did not drain in the first hour; staging `pending`. No migration or configuration.

One review summary comment per pull request: [every new run rewrites the pull request's existing ReviewRouter summary comment instead of posting another one; summaries of other revisions stay untouched](2026-11-20-sticky-review-summary.md), [PR #933](https://github.com/777genius/review-router-ai/pull/933) - worker-only ordinary rollout; production `deployed` in `9ee93eb1` ([bundled rollout](2026-11-19-progress-comments-enabled.md)), summary edited in place on a second push; staging `pending`. No migration, configuration, Web, API, Gateway, native or public Action change.

Expired investigation turn recovery: [the worker's retention maintenance recovers each expired investigation turn on its own, logs an allowlisted cause (`dossier_digest_invalid` for the 42 rows written by the unmerged hosted v4 relay build) and backs failing rows off up to once a day](2026-11-20-expired-turn-recovery.md) - worker-only ordinary rollout, production `deployed` in `9ee93eb1` ([bundled rollout](2026-11-19-progress-comments-enabled.md)): 6 recovered, 42 failing rows backed off; staging `pending`. No migration or configuration. The new worker recovers 6 of the 48 rows stuck in `turn_leased` by itself; the other 42 stay parked until the owner decides on the production-only hosted v4 relay schema (an optional, owner-approved SQL step is in the record).

Account model list keeps itself current: [an NVIDIA account's model list is read again before it lapses and on open, with one status line and Try again only after a failure, instead of every model greyed out until "Refresh models"](2026-11-20-account-model-list-auto-refresh.md), [PR #932](https://github.com/777genius/review-router-ai/pull/932) - Web-only ordinary rollout; production `installed` in `9ee93eb1` ([bundled rollout](2026-11-19-progress-comments-enabled.md)), the NVIDIA dialog check needs the owner; staging `pending`. No migration, configuration, Gateway or native change.

Conflict runtime language and decomposed file names: [a conflict review gets the repository's review language, and a decomposed Unicode file name gets its real patch](2026-11-19-conflict-runtime-language-and-nfc.md), the two pre-existing CodeRabbit findings on [review-router#400](https://github.com/777genius/review-router/pull/400) - public Action runtime only; `installed` in `v1.0.242` = `workflow-v1` = `cea507a8` ([second bundled rollout](2026-11-20-bundle2-action-242.md)), no conflict review observed yet. No migration, configuration, Web, API, worker, Gateway or native change.

Usage wording in plain language: [the Usage tooltip, table, legend, KPI and notes say "so far, until HH:MM UTC", "at least N" and "some calls may not have reported all their tokens" instead of "partial day", "(known part)" and "some token data incomplete"](2026-11-19-usage-plain-wording.md), [PR #930](https://github.com/777genius/review-router-ai/pull/930) - Web-only ordinary rollout; production `installed` in `9ee93eb1` ([bundled rollout](2026-11-19-progress-comments-enabled.md)), the signed-in view needs the owner; staging `pending`. No migration, configuration, Gateway or native change.

Public Action 241 of 2026-11-19: [release, FILE 69, producer 241, canary and `workflow-v1`](2026-11-19-action-241-cce9dd98.md) ([review-router#400](https://github.com/777genius/review-router/pull/400)) - `deployed`: `v1.0.241` = `v1` = `workflow-v1` = `cce9dd98`, carrying #399 and the current `index.cjs` and rebuilt `conflict-runtime.cjs` of ReviewRouter main; FILE 69 (`925997a7…`) and Action refs 241 on the unchanged `061f04bc` image, applied in a window with no running review, old containers retained as `*-before-file69-retained`; producer 241 registered through the trusted materializer. Canary on the exact commit (App publication, one run per revision, superseded runs cancelled or green) PASS before the promotion. Two pre-existing conflict runtime findings are left for the owner.

Live progress comment on by default: [every repository gets the plain-language progress comment without setup; `REVIEW_ROUTER_HOSTED_PROGRESS_COMMENT_WRITES=0` is the kill switch and the four `REVIEW_ROUTER_PROGRESS_*` keys no longer need to be set](2026-11-19-progress-comments-default-on.md) - worker and API ordinary rollout, production `deployed` in `9ee93eb1` ([bundled rollout](2026-11-19-progress-comments-enabled.md)) after 1144 old progress rows were expired; staging `pending`. No migration.

Rollout of 2026-11-19, second release: [ReviewRouter `061f04bc` (#919)](2026-11-19-rollout-061f04bc.md) - production `deployed`: Web-only change, image `sha256:c196f4fb…` on all four roles, no migration (ledger 168), FILE 68 and Action refs 240 unchanged, swapped in a window with no running review, old containers retained as `*-before-ovl-20261119165922140`.

Rollout of 2026-11-19: [ReviewRouter `7c176ef7` on all four roles](2026-11-19-rollout-7c176ef7.md) (#901, #904, #910 to #913, #915 to #917, #821, #918) - production `deployed`: image `sha256:a2c03f03…`, no migration (ledger 168), FILE 68 and Action refs 240 unchanged, old containers retained as `*-before-ovl-20261119155615177`. Canary review with App publication and one run per revision PASS. The #821 worker refactor is dormant (hosted progress comment writes are off); the signed-in dashboard checks of the task records are owner steps.

Add provider in one step, OAuth: [Codex (device code, browser) and Grok sign in inside the Add provider dialog, and the round trip through Connections is removed](2026-11-19-one-step-add-provider-oauth.md), [PR #919](https://github.com/777genius/review-router-ai/pull/919), [plan 79](../architecture/79-one-step-add-provider.md) stage 2 - Web-only ordinary rollout; production `installed` in `061f04bc` ([rollout 061f04bc](2026-11-19-rollout-061f04bc.md)), staging `pending`. No migration, configuration, Gateway or native change.

Add provider in one step: [an API-key provider is connected, added to the workspace, given its model and saved inside the Add provider dialog, without the trip to Connections and back](2026-11-19-one-step-add-provider.md), [PR #917](https://github.com/777genius/review-router-ai/pull/917), [plan 79](../architecture/79-one-step-add-provider.md) stage 1 - Web-only ordinary rollout; production `installed` in `7c176ef7` ([rollout 7c176ef7](2026-11-19-rollout-7c176ef7.md)), staging `pending`. No migration, configuration, Gateway or native change.

Conflict runtime bundle rebuild: [the committed `action-dist/conflict-runtime.cjs` is rebuilt from current source after PR #890 left it stale](2026-11-19-conflict-runtime-bundle-rebuild.md), [PR #918](https://github.com/777genius/review-router-ai/pull/918) - public Action runtime only; `deployed` with [Action 241](2026-11-19-action-241-cce9dd98.md) (`v1.0.241`, `workflow-v1` promoted). No migration, configuration, Web, API, worker, Gateway or native change.

Worker progress comment refactor: [the worker's progress comment flow is split into small policies with claim-fenced writes, stale-claim repair and settled-only terminal promotion; users see the same comment](2026-11-19-worker-progress-comment-refactor.md), [PR #821](https://github.com/777genius/review-router-ai/pull/821) - worker-only ordinary rollout; production `deployed`: installed in `7c176ef7` and active since the bundled rollout of `9ee93eb1` turned writes on ([bundled rollout](2026-11-19-progress-comments-enabled.md)), staging `pending`. No migration, configuration, Gateway, native or runtime change.

Plain connection statuses: ["Status unknown" instead of "Outcome not confirmed yet" when no operation is behind a row, the fallback Connections list uses the main list's status words and workspace-use line instead of raw states and fence wording, one status order for all lists](2026-11-19-status-vocabulary.md), [PR #915](https://github.com/777genius/review-router-ai/pull/915), [plan 82](../architecture/82-status-vocabulary.md) - Web-only ordinary rollout; production `installed` in `7c176ef7` ([rollout 7c176ef7](2026-11-19-rollout-7c176ef7.md)), staging `pending`. No migration, configuration, Gateway or native change.

Account limits age: [a quiet "as of 12m ago" instead of the yellow Outdated badge, Ready explained in Details, one domain owner for the five minute threshold](2026-11-19-limits-observation-age.md), [PR #916](https://github.com/777genius/review-router-ai/pull/916), [plan 78](../architecture/78-automatic-freshness.md) - Web-only ordinary rollout; production `installed` in `7c176ef7` ([rollout 7c176ef7](2026-11-19-rollout-7c176ef7.md)), staging `pending`. No migration, configuration, Gateway or native change.

Repository setup states: [Needs attention, Setting up, Ready and Not set up instead of "Need setup" for every untouched repository, a first-run guide, Create setup PR waits for a provider, and a merged Gateway setup stays on its verify step](2026-11-18-repository-setup-flow.md), [PR #913](https://github.com/777genius/review-router-ai/pull/913), [plan 81](../architecture/81-repository-setup-flow.md) - Web-only ordinary rollout; production `installed` in `7c176ef7` ([rollout 7c176ef7](2026-11-19-rollout-7c176ef7.md)), staging `pending`. No migration, configuration, worker or Gateway change; the unused repository search route is removed.

Native account information and selected imports: [native email, actual plan, dates, Codex imports/reconnect and qualified Anthropic/Gemini API profiles](2026-11-19-native-account-info-imports.md) - merged as `9c52c250` (#914, main CI green); staging and production `pending`, to ship with the [bundle 6 plan](2026-11-21-bundle6-plan.md) (native `14f500eb`, Gateway 116, Caddy SDK routes, migration `000160`). No production deployment is authorized by this task; `9c52c250` is in the running revision `5fc2a884`, but production stays `pending` because the task excludes production rollout. Native and Gateway producers precede the exact SDK consumer; final hydrated account metadata receives a live authorization fence. Qualification maintenance includes strict Hindsight operation pagination, now backed by a fresh native/API/PG17 receipt on cf900602, and stable existing-installation Skills fixtures with a same-document stale-editor assertion; the corrected browser gate still must execute. Any later authorized Hindsight rollout must bind the exact qualified derivative image and receipt.

Dead account exports and one shared provider mapping: [four uncalled exports removed, Providers list and setup dialog share one saved-provider mapping](2026-11-18-remove-dead-account-exports.md), [PR #910](https://github.com/777genius/review-router-ai/pull/910) - Web-only refactor with no visible change; production `installed` in `7c176ef7` ([rollout 7c176ef7](2026-11-19-rollout-7c176ef7.md)), staging `pending`. No migration or configuration.

One removal entry per connection row: [one confirmed "Remove from this workspace", no extra "Access" button on other owners' rows, the row offers "Add to this workspace" again after removal](2026-11-18-single-account-stack.md), [PR #912](https://github.com/777genius/review-router-ai/pull/912), [plan 77](../architecture/77-single-account-stack.md) - Web-only ordinary rollout, with or after PR #901; production `installed` in `7c176ef7` ([rollout 7c176ef7](2026-11-19-rollout-7c176ef7.md)), staging `pending`. No migration, configuration, Gateway or native change.

Simpler repository reviewer list: [the dialog explains workspace inheritance and its copy on save, names the reviewers "Use workspace reviewers" switches to, hides multi-reviewer controls for one reviewer and lets parallel reviewers be reordered](2026-11-18-simple-repo-roster.md), [PR #911](https://github.com/777genius/review-router-ai/pull/911), [plan 80](../architecture/80-simple-repo-roster.md) - Web-only ordinary rollout; production `installed` in `7c176ef7` ([rollout 7c176ef7](2026-11-19-rollout-7c176ef7.md)), staging `pending`. No migration, configuration, Gateway, native or runtime change.

Skills catalog text import: [agent-style catalog skills add as text with a named acknowledgement; unsupported ones show the reason](2026-11-18-skills-catalog-text-import.md), [PR #904](https://github.com/777genius/review-router-ai/pull/904), [plan 84](../architecture/84-skills-flow-audit.md) - ordinary rollout of Web and the skills-scan worker (same image); production `installed` in `7c176ef7` ([rollout 7c176ef7](2026-11-19-rollout-7c176ef7.md)), staging `pending`; the live catalog check in the task (production has never run a catalog scan). No migration or configuration.

One Connections list: [no "For this workspace" / "All <login> connections" tabs, each row says whether it is used here, and Codex limits never stay silently Outdated](2026-11-18-single-connections-list.md), [PR #901](https://github.com/777genius/review-router-ai/pull/901), [plan 76](../architecture/76-single-connections-list.md) - Web-only ordinary rollout; production `installed` in `7c176ef7` ([rollout 7c176ef7](2026-11-19-rollout-7c176ef7.md)), staging `pending`. No migration, configuration, Gateway or native change. After rollout, open the Seventeen Codex card and record whether it refreshed or which reason it shows.

Verification residuals of 2026-11-17: [Usage polls only for fresh pending calls, relay/run policy check at API start, 422 for a mismatched reviewer profile, Gateway facade stream line, summary cause for a stopped reviewer, green CI](2026-11-17-verification-residuals.md), [ReviewRouter #899](https://github.com/777genius/review-router-ai/pull/899), [account-gateway#115](https://github.com/agent-teams-ai/account-gateway/pull/115) and [review-router#399](https://github.com/777genius/review-router/pull/399) - second small release (ReviewRouter, then Gateway) and the next public Action release; production ReviewRouter and Gateway `deployed` in the [second rollout](2026-11-17-second-rollout-afa74c8f.md), Action `installed` with 241 on 2026-11-19 ([Action 241](2026-11-19-action-241-cce9dd98.md)), the #399 summary cause not observed yet; staging `pending`. Check that every relay profile is in the run policy before the API step. No migration.

Repository scan progress: [the Repositories list shows a running, failed or stuck GitHub scan and updates by itself](2026-11-17-repository-scan-progress.md), [PR #898](https://github.com/777genius/review-router-ai/pull/898), [plan 73](../architecture/73-repository-scan-progress.md) - Web-only ordinary rollout; production `installed` in `afa74c8f` ([second rollout](2026-11-17-second-rollout-afa74c8f.md)), staging `pending`. No migration or configuration. Before the release, read-only check of installations whose newest sync event is dead-lettered (#761): they will show "scan failed" with Retry.

First-run fixes from the get-tok onboarding audit: [one Gateway model catalog status, connection links to Review providers and a precise Usage footer](2026-11-17-first-run-flow-fixes.md), [PR #897](https://github.com/777genius/review-router-ai/pull/897) - Web only, ordinary rollout; production `installed` in `afa74c8f` ([second rollout](2026-11-17-second-rollout-afa74c8f.md)), staging `pending`. Remaining audit items (Gateway quarantine reason, repository sync after App install, overlapping dialogs repro, repeated finding title) are listed in [74](../architecture/74-first-run-flow-fixes.md).

Second rollout of 2026-11-17: [ReviewRouter `afa74c8f` first, then Gateway 115, then Action 241](2026-11-17-second-rollout-afa74c8f.md) - production ReviewRouter (image `sha256:178a7be6…`, no migration, ledger 168) and Gateway `1dce5c32` `deployed` (admission fenced 5 s); Action 241 was blocked on the GitHub Actions queue and finished on 2026-11-19 ([Action 241](2026-11-19-action-241-cce9dd98.md), `workflow-v1` = `cce9dd98`). Acceptance: real NVIDIA review with App publication, live NVIDIA list, one run per revision and MiMo usage attribution PASS; quota skip and fallback need an owner-set two-reviewer policy on a disposable repository.

Coordinated rollout of 2026-11-17: [native 100 then Gateway 112, ReviewRouter `974295ea` with migrations 158/159, native 102 last, then Action 240](2026-11-17-coordinated-rollout-974295ea.md) - production `deployed`: native, Gateway, database (ledger 168), all four app roles (image `sha256:596eb430…`), public `v1.0.240` = `3a256b15`, FILE 68 with producer 240 (reviewer plan v2) registered and `workflow-v1` = 240. Acceptance: real NVIDIA reviews with App publication on 239 and 240, the NVIDIA live list and one run per revision PASS; quota skip and ordered fallback are not run (they need a two-reviewer policy set by the owner). A second small release (#896 with Gateway #113/#114, ReviewRouter first) is pending.

Provider quota does not drop a parallel review: [skip a quota-exhausted reviewer while another completes](2026-11-17-provider-quota-nonfatal.md), [PR #888](https://github.com/777genius/review-router-ai/pull/888) and [runtime PR #394](https://github.com/777genius/review-router/pull/394) - additive migration 000158 and API/Web rollout first, then the paired runtime release; production `installed` (000158, API/Web `974295ea` and runtime `v1.0.240` with `workflow-v1` = 240 shipped in the [coordinated rollout](2026-11-17-coordinated-rollout-974295ea.md); the quota skip check is not run yet), staging `pending`. No configuration change.

Review error classes of 2026-11-17: [one run per revision, superseded dispatched runs not red, real stream stop phases, OCR history under 1 MiB](2026-11-17-review-error-classes.md), [#891](https://github.com/777genius/review-router-ai/pull/891) - worker, Action, native and Gateway ordinary rollouts; production worker `deployed` (same-revision join observed), native and Gateway `installed`, Action `installed` as `v1.0.240` ([coordinated rollout](2026-11-17-coordinated-rollout-974295ea.md)); staging `pending`. No migration or configuration change.

All providers in all workspaces: [GLM and every other plan can be added and used in any workspace](2026-11-17-all-providers-in-all-workspaces.md), [PR #887](https://github.com/777genius/review-router-ai/pull/887) - API and Web ordinary rollout, together with the connect-attach change below; production `installed` in `974295ea` ([coordinated rollout](2026-11-17-coordinated-rollout-974295ea.md)), dashboard checks not run; staging `pending`. No migration, configuration or Gateway/native change.

NVIDIA live model list: [512-model catalogue bound and typed model names](2026-11-17-nvidia-live-model-catalog.md) - native, Gateway and ReviewRouter; production `installed` in the required order ([coordinated rollout](2026-11-17-coordinated-rollout-974295ea.md)): NVIDIA reads 18 models, anchor first; a non-anchor NVIDIA review is not run yet. Staging `pending`. Ordered rollout: native with this change goes last, after Gateway and ReviewRouter; undeployed 64/65 catalogues go first.

Reviewer roster mode: [together or fallback in order](2026-11-17-provider-interaction-mode.md), [PR #890](https://github.com/777genius/review-router-ai/pull/890), [PR #892](https://github.com/777genius/review-router-ai/pull/892) and [runtime PR #396](https://github.com/777genius/review-router/pull/396) - paired rollout after the provider quota task: migrations 158 and 159, Web and API, runtime release with reviewer plan v2, producer registration, then `workflow-v1`; production `installed`: migrations 158/159, Web/API `974295ea`, runtime `v1.0.240`, producer 240 with reviewer plan v2 and `workflow-v1` = 240 shipped in the [coordinated rollout](2026-11-17-coordinated-rollout-974295ea.md); fallback rosters are admitted, the fallback checks are not run yet. Staging `pending`. Do not deploy #890 alone.

Review run error triage: [NVIDIA reviewer authorization outage, actionable refusals and ingress lane gate](2026-11-17-review-run-error-triage.md) - code (PR #884) production `installed` in `974295ea` ([coordinated rollout](2026-11-17-coordinated-rollout-974295ea.md)); the run policy entry for `nvidia-build-chat-apikey-v1` has been in place since the API recreation of 2026-11-17 01:01, and the worker now ignores repositories without an active hosted lane. Staging `pending`; the 422 refusal path and step 3 remain.

Connect from a workspace adds it there: [personal connection is attached to the current workspace](2026-11-17-connect-attaches-to-current-workspace.md), [PR #886](https://github.com/777genius/review-router-ai/pull/886) - web-only ordinary rollout, in the same release as PR #887 above; production `installed` in `974295ea` ([coordinated rollout](2026-11-17-coordinated-rollout-974295ea.md)); staging `pending`. No migration, configuration or Gateway/native change.

Dashboard Providers tab fixes: [NVIDIA mark, roster highlight and list refresh](2026-11-17-dashboard-provider-ui.md), [PR #883](https://github.com/777genius/review-router-ai/pull/883) - web-only ordinary rollout; production `installed` in `974295ea` ([coordinated rollout](2026-11-17-coordinated-rollout-974295ea.md)); staging `pending`. No migration or configuration change.

Codex limits refresh on open: [refresh outdated Codex limits when a card opens](2026-11-17-codex-limits-refresh-on-open.md), [#880](https://github.com/777genius/review-router-ai/pull/880) - Web-only, production `installed` in `974295ea` ([coordinated rollout](2026-11-17-coordinated-rollout-974295ea.md)), staging `pending`; no migration, configuration or native/Gateway change.

Usage page clarity: [not reported labels and even filters](2026-11-17-usage-not-reported-labels.md), [#882](https://github.com/777genius/review-router-ai/pull/882) - Web-only presentation change; production `installed` in `974295ea` ([coordinated rollout](2026-11-17-coordinated-rollout-974295ea.md)), staging `pending`. No migration or activation.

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
