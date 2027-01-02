# Managed SCM reviews and self-managed GitLab registration

- Task ID `2026-12-26-scm-managed-reviews`
- Goal — Show the effective review configuration and publication status, allow authorized repository changes and connect self-managed GitLab through a personal OAuth application.
- Targets — web, API, worker, PostgreSQL schema and runtime grants.
- [Plan and acceptance matrix](../plans/2026-12-26-scm-onboarding-and-managed-reviews.md). Development baseline `d1ba2a609`. Implementation on local branch `feat/scm-managed-reviews`. No release selected.
- Dependencies — [GitLab account connections](2026-12-13-gitlab-account-connections.md) and [repeat review verification](2026-12-26-webhook-lock-gitlab-rereview.md).
- Last updated 2026-12-30.

## Environment status

| Environment / target | Status                | Actual deployed version / image                                                    | Last verified (UTC) | Evidence / next step / blocker                                                                             |
| -------------------- | --------------------- | ---------------------------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------- |
| Temporary Hetzner    | Public exposure ended | Last Web `8b7ae2b0a`, API with role fix `3436db4b2`, worker from the R09 candidate | 2026-12-27 10:10    | Public tunnels expired. Web, API, worker and the isolated Gateway were stopped. Durable evidence retained. |
| production           | `deployed`            | Web/API/worker/scan `ec4bbfd08313735bd39b3c7ca2ad504f4d607539`, image `sha256:78fa9d4db7a9d67f12835247ea5da10eb8bfe3939ac53523f803da780c3a6e7a` | 2027-01-02 11:55 UTC | `release.sh all --apply`: backup `20270102-115011F`, migrate ledger `237`, canonical runtime ACL pass (api 27/worker 66/web 17 checks), all four roles running with no restarts at revision `ec4bbfd0`, `/ready` 200. |

### Isolated E2E attempt, 2026-12-30

The separate Hetzner Cloud test project used GitLab CE 19.7.0 and a dedicated
runner. GitHub App installation and user consent completed for the selected
test repository; its setup PR was merged and the dashboard reported Ready.
The test pull request did not start a review: intent ingress was disabled,
and its installed `workflow-v1` resolved to `6ba25b76361e430310b9783e803da926f69e2999`
while the sole registered test producer was `a02d68ad7d7cc2ba57677bdd8034358192d5172c`.
The documented dispatch readiness check and intent creation need a safe,
reproducible bootstrap procedure before this is retried.

Self-managed GitLab registration completed, the one-time registration PAT was
revoked, and the test project reached `v2_active`. One merge request produced
one intent and one protected pipeline, but no review ran: its workspace had no
account binding or review configuration, and the Accounts view reported that
management was unavailable. The precise failure was not established. The
pending job and pipeline were canceled and verified before cleanup. The
tested image digest `sha256:1959304f2627d604bc9a8376e24de9e74db2869f8f8a5949900da05fb8adb0b603`
was an isolated test artifact without GitHub provenance, not a qualified
production release. No live model call was established in this attempt.

The three temporary Cloud servers and their six primary IPs were deleted;
the test project subsequently reported zero resources. Temporary GitLab.com
OAuth grants and applications were removed and the test GitHub App installation
was uninstalled. Three test-only GHCR versions remain because deletion returned
403 without `delete:packages`. Evidence for the self-managed attempt is retained
in `tmp/r01-e2e-evidence/status.md`; it does not close earlier independent
binding or unknown-effect obligations recorded below. Production remains pending.

Follow-up commits add redacted account-inventory failure-stage diagnostics and
stop a first protected GitLab setup when an unclaimed managed-name branch is
found. The latter does not establish branch ownership or close races with an
external writer. On exact commit `584a84945245dc2056526273e4c1c20417d99923`,
web typecheck, targeted lint and 111 tests across six affected suites passed;
no live retry was performed.
Commit `be2678b18` replaces the initial 1,000-branch scan limit with GitLab's
filtered branch API; 62 focused tests, package typecheck and lint passed. This
was not tested against a live instance in this attempt.

A follow-up PostgreSQL 17.10 test exercised the generated web-role grants: a
GitLab workspace with no account binding returned empty workspace and personal
inventories without exposing another workspace's Codex account. The test also
passed in a fresh disposable database after the migration handoff through
`000224`; its restricted-role case is now in the web PostgreSQL suite. It did
not reproduce Accounts unavailable or exercise the real login session, Gateway
or browser. On Linux with Docker, the reproducible isolated check uses
`RR_ACCOUNTS_DISPOSABLE_CLUSTER=1 node --import tsx scripts/check-accounts-web-role-pg17.mjs`.
It uses the existing migration handoff and runtime ACL fixtures; its synthetic
schema-owner setup does not qualify the complete production role handoff.
Temporary databases and containers were removed.

Release qualification also has an open build-provenance gap: in a disposable
Action fixture based on `a02d68ad7d7cc2ba57677bdd8034358192d5172c`, replacing
the committed bundle with an older one did not prevent the manifest generator
and checker from accepting it. This does not establish that the actual `a02`
bundle is stale. A trusted build proof bound to the exact source and bundle,
enforced at registration and admission, remains required before promoting the
R01 producer; a test image or an unverified caller-provided receipt is not that
proof.

On 2027-01-01, a separate GitHub test stack on the existing worker used app
image `6f319d3beb1749cfe690923e8658b388788184dd` and the test-only a02 release
receipt. With global stop held closed, one scoped App dispatch produced
[run 53105824002](https://github.com/777genius/rr-saas-fresh-e2e-20260601-github/actions/runs/53105824002):
its logs confirmed PR 4, head `e58b81519d89b8f8aa77a3aebaffefaa59002b8a`,
and reusable workflow `a02d68ad7d7cc2ba57677bdd8034358192d5172c`. The run
failed authorization; no authorization, execution or Gateway request was
observed. This verifies dispatch and input identity only, not a review, model
access or production attestation. The exact authorization failure is unknown.
The user-scoped GitHub API later returned a rate-limit 403; no retry was made.

The same isolated stack subsequently received one real user-authored test
[PR #6](https://github.com/777genius/rr-saas-fresh-e2e-20260601-github/pull/6)
at head `ff129be3432c10175629e0ee0b955d5458700279`. Its webhook created one
intent and a workflow run. Two no-authorization failures were followed by the
configured automatic recovery, not a manual replay. The third run authorized
but produced a partial execution: its frozen Gateway allowance was 16,384
tokens while the test relay allowed 8,192, so the relay denied the request
before it reached the Gateway. Readback showed zero Gateway requests,
executions and usage. The run ended in failure; its summary publication later
reached `terminal_unknown`, with no recorded receipt or external effect. A
read-only GitHub snapshot showed only the App's progress comment, but does not
prove that the uncertain publication had no effect. Do not replay that
publication or treat this attempt as a completed review. The test API allowance
was subsequently reduced to 8,192 for future authorizations; the PR 6 snapshot
remains unchanged. This attempt used the test-only release receipt described
above and does not qualify production.

On the same test image, one synthetic cancellation for each GitHub ingress
event type was processed once by the fenced worker without creating an intent,
authorization or model request. A separate disposable PostgreSQL test covered
positive handler-to-intent persistence and replay for both event types with
synthetic provider facts. Neither check establishes a successful live review.

## Applicability and prerequisites

Record the exact candidate SHA, trusted image digests and previous versions per environment. Verify active installations and producer bindings, available runner capacity, callback origins and dedicated test identities. Preserve the current trusted images used by existing branches. Keep the public Basic template and operator CLI until [consumer reconciliation](../operations/18-gitlab-basic-migration.md) is complete.

## Ordered rollout

1. Follow the [release process](../operations/07-environments-and-release-management.md). Back up the database before schema changes. Rehearse the additive migrations and runtime ACL changes on PG17, with the intended migration role.
2. Apply the registration-attempt schema and restricted GitLab evidence function before the new web process starts. Confirm runtime roles can perform only their intended operations. Verify existing personal clients and instance defaults are unchanged.
3. Update API, worker and web through the approved release process. Check instance settings and image support consistently across roles. Verify revision labels, readiness, no restarts or grant errors and correct routing for an existing GitHub installation.
4. On isolated projects, confirm self-managed consent with a personal application and an existing application, GitLab.com hosted execution, GitHub App execution, authorization, pause, and actual usage. Confirm that repeating a review reuses the open discussion. Record the matrix and any unverified items before promotion.

Before a worker may emit the nonterminal `publicationChecking` progress field,
stop or update all older progress publishers and verify fleet convergence. An
older formatter ignores the field and can mark the old message as delivered.
Do not roll back those publishers while such active snapshots remain without
first safely reconciling and republishing their versions.

## Recovery and partial completion

Stop new admissions for affected installations on uncertain dispatch, duplicate effects or authorization discrepancies. Reconcile by request, execution, publication and SCM object IDs before retrying. Keep uncertain registration attempts for recovery. Never reissue a creation request just because its response was lost.

Use the [fleet rollback procedure](../../deploy/hetzner/README.md#rollback) after verifying compatibility with automatic personal apps. A previous build may try to promote a personal app on admin consent. Block affected reconnects until a compatible handler is restored. Retain additive data, active image bindings and provider receipts. Follow [managed branch recovery](../operations/17-gitlab-managed-branch-update-recovery.md) when necessary.

## Execution log

| Environment | Observation                                              | Next action                                                                     |
| ----------- | -------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Local PG17  | Baseline review v2 harness passed 21 tests on d1ba2a609. | Repeat against the integrated candidate and document live scenarios separately. |

## Temporary staging evidence

The isolated GitLab CE 19.7.0 instance and dedicated runner use separate guests. Project 1 belongs to the synthetic test user and exists to verify protected execution independently of hosted GitLab. No production identity or production workspace was used. Retire these resources after provider reconciliation and account disconnection.

- U03 partial. The browser entered the dashboard through GitLab OAuth, registered one personal application and granted project setup. GitLab returned 204 for revocation of the temporary PAT before project installation. Installation completed with one webhook, one service account, two CI variables and a protected review branch. The test push webhook returned 202. This does not establish MR dispatch.
- Runner verified online for the project with the required tag. Pulled the attested GitLab runtime `sha256:42ece7622811281b07bb7541597acf7a9c4b43879664f26ca502ecc31b91272b` tied to producer `f079ae41bd5bd96c7a51d8c4b51fe31ce13111d7`.
- U07, U11 and U12 partial. Chrome with synthetic account data covered a project override across reload without changing workspace settings, keyboard pause and resume, and light and dark views at 390, 900 and 1440 px. These checks do not establish live model usage or event suppression.
- PostgreSQL 17 accepted the candidate schema and the five Review V2 migration ledger stages. A separate role rehearsal verified the web evidence function and restricted table access. The initial integration harness passed 21 cases.
- Candidate `b6992c485bd7b026aed032b05bf286e401f70c45` built in a separate directory on Hetzner. The Git source archive SHA-256 was `9c716e92753583f1cb8c29c28234689f35ea362a48de8a1d3631374fdc25224f`. All 57 build tasks passed. Runtime smoke passed for API and worker using the isolated harness database. The same build passed all 21 Review V2 scenarios. The running development snapshot is separate from this build.

The disposable database was checked for the single expected repository before configuring the five global capabilities through the safety management service. The worker independently established the five project policies and activated the hosted lane in `v2_active` mode. GitHub App credentials remain placeholders. No live GitHub App coverage is established.

- The web build through `95d525914` passed 57 build tasks, runtime smoke and 21 PostgreSQL 17 Review V2 cases. The separate PG17 qualification run passed 210 checks. These integration tests are separate from live provider runs.
- U02 partial. Temporary GitLab.com applications completed login and staged OAuth consent for project 90739571 only. Setup completed and the worker activated its mutation authority. This confirms neither hosted runner execution nor model inference.
- U03 partial. Jobs 1–4 exposed missing OCR vote configuration. Jobs 5–7 required Gateway consumer-control read access. Jobs 8–9 could not start the isolated engine on the Ubuntu runner. A separate stock Debian 12 runner passed isolation with the same image. Job 10 at `c1d7f48` acquired both work slots and published note 4 on MR !1. Publication succeeded but the review was partial with zero of two files reviewed. Gateway recorded no inference or usage. This does not qualify as R01.

All remaining matrix items are unverified on the live candidate. No production promotion, public Action update or Basic retirement is authorized by this evidence.

## Live GitLab.com qualification update

The disposable project `rr-e2e-ns-20261225/rr-ns-root` (90739571), MR !1,
used the protected managed branch and GitLab-hosted runner.
Pipeline 3250195955, job 19327431662, reviewed head
`46fc9ab89026b0d1e088957e825d1e5a5ec36bb0` and completed publication.
It created inline note 4578915418 in discussion
`8c04237a3f9939a595a358cbeafb1eeef6adfc5f`.
Both Gateway and ReviewRouter reconciled 15119 tokens over five requests.

R01 failed on adjacent change `eea5c4c9`. Pipeline 3250201983 completed but
created duplicate discussion `318ee097badb64c348565d478273da34f241a411`.
Its five requests consumed 15029 tokens. After the fix at `10551402`,
pipeline 3250208473 completed with two requests and 4425 tokens, but left
both earlier issues unverified. Cost was not supplied by the provider.
These outcomes establish live inference and publication, not R01 acceptance.

The API misclassified GitLab system activity as a human reply. Commit
`57ac318bf` corrects that classification while retaining the activity in the
thread count, state hash and publication authority checks. Twelve targeted
tests passed. The recurrence fix in the separately pinned engine remains
pending and must be tested live before R01 is accepted.

Self-managed job 12 received upstream `429 usage_limit_reached`. Its effect
and usage remain unknown. The first test account was subsequently disabled
through the Gateway SDK with owner and revision checks. Its evidence was
retained. The second account remains available for the hosted tests.

Temporary GitHub App `reviewrouter-local-777genius` was authorized for staging.
Its original callback, setup and webhook values are recorded in the ignored
`tmp/staging-clients/github-restore.md`. Browser access currently requires
GitHub confirmation. Verify saved settings and restore them after testing.
Temporary GitLab applications and project resources still require cleanup.
No production rollout or public runtime update has occurred.

## Recurrence candidate awaiting live verification

Engine commit `a2ae1f7772b2445cc29b72609901f5374916502d` is available
in the separate local engine worktree. Its 268 targeted tests passed, together
with TypeScript and ESLint. It links a repeated finding to a unique active
historical lineage when the current anchor and claim agree. It keeps
ambiguous matches and different defects separate. This does not grant
resolution authority to a stale position.

The candidate also contains the provider-neutral pending-request wording.
The GitLab engine pin is updated locally for the next image build. Neither
the source nor the runtime image is published yet. Live R01 must use a fresh
MR in the existing disposable project because the original MR intentionally
retains two historical duplicate threads.

The original synthetic GitLab and Debian runner guests stopped at their
configured lifetime. Restore their existing disks and verify their identities
before reusing the lab. The separate ReviewRouter API and web health
endpoints returned 200 at the continuation check.

## Durable identity receipts for hosted MR !1

All three executions belong to repository connection
`cf3a1f9188f734ab05e9c6d1b` and workspace
`cmy4nmnxa0005l22rpfec9s86`.

| Pipeline   | Generation | Request                                                                         | Execution                                             | Publication                                          |
| ---------- | ---------- | ------------------------------------------------------------------------------- | ----------------------------------------------------- | ---------------------------------------------------- |
| 3250195955 | 1          | review-request-9feee692-2c6a-4a30-9105-7f98570e89c1                             | rr:execution:9326e625238ff8a9a8f7984ae6d380a64d568fb0 | publication-8f7d27c474ba919bb333fb278bfd4c14db28813d |
| 3250201983 | 2          | review-request-baef6a739b5630102ee6dd29b9cb45ca68c8cb28631eb72935158369de81eedc | rr:execution:5b4cd3141bed5d205d8835a483c28be3e8c12459 | publication-39a057f80e49e6ba7ac99f1f6723d544da5094a4 |
| 3250208473 | 3          | review-request-dba07f58a351511e4b50b3291eec0d83f64f8025287ae565102899c3b06198fc | rr:execution:0634b0c7e324acd6315d62cf8829fd6dd0d95f33 | publication-a3700cc1e04b82a7beab584705325e8bef73cfe2 |

All three execution states were `completed` and publication outcomes were
`succeeded` in the staging database. Generations 2 and 3 still fail R01
as described above. Successful publication alone does not imply correct
discussion reconciliation.

## Third provider contract qualification

R10 passed on `6da8f4c02`. The test adapter supplies its own consent form,
string repository ID and summary-only capabilities. It uses the shared
publication planner, authority gates, executor and credential router.
After a write succeeds but its reply is lost, immediate and delayed marker
visibility both recover the same external note ID. The tests assert one
note, one receipt, no built-in provider clients and no cleanup operations.
The production SCM parser still rejects the test source.

The targeted independent review passed 18 tests without skips. The broader
publication suite passed 368 tests with 10 conditional PostgreSQL or paired
Action cases skipped. This proof covers R10 only.

## Final engine artifact candidate

Engine `53d134ddffa069f573cc3aa58cb56988295c09b2` adds the three rebuilt
distribution files to the recurrence repair at `a2ae1f77`. A fresh normal
build, context metadata verification and clean-tree check passed after commit.
The macOS run passed 260 suites and had four platform-dependent failures.
All four failed suites passed separately on Linux, including the 22-case
Docker ground-truth suite on the dedicated Debian guest. Across these runs,
264 suites and 4683 tests passed, with 5 suites and 15 tests skipped.
This is combined evidence from separate runs, not a fully green CI run.
The source pin now targets the final artifact commit. A new image binding
and live R01 verification are still required.

## Candidate build after generic executor qualification

The archive for `6da8f4c02` had SHA-256
`4ce15ee5d05a9f5db2f0becb329265b5a73b14d212904239c0fbee9c3cbc60f4`.
Hetzner verified that checksum before extraction into the separate
`candidate-6da` directory. Frozen offline dependency installation,
database client generation and all 57 build tasks passed. On this build,
all 21 Review V2 PostgreSQL 17 integration cases passed in the isolated
`rr_scm_run_test` database. The running services had not yet switched.

This test snapshot additionally includes the ignored
`tmp/operator-grant-page.tsx` at a temporary authenticated route.
It calls the existing operator grant action and retains its administrator
checks. It is not part of the production commit and must be removed with
the staging snapshot. Its recipient must match the newly enrolled test
workspace before use.

## Staging service switch

The three services switched to the verified `candidate-6da` build after
a drained check showed zero running executions and the browser installer had
no in-flight ReviewRouter mutations. API and web health returned 200.
Each process working directory was verified against the new candidate.
The candidate also passed production API/worker smoke.

The temporary operator grant page was rebuilt with recipient
`cmy5d2r7t000pl22rpmt9pt5l`, the workspace derived from the new synthetic
GitLab origin. The authenticated donor administrator submitted the existing
grant action and the UI confirmed success. The donor is still
`cmy4nmnxa0005l22rpfec9s86`. No account owner was reassigned.
The recipient needs no additional Gateway management scope for model
selection or review execution. Its Connections page remains outside the
configured management scope.

The full local architectural check completed after the generic executor
change, including 23 memory boundary and six statistics boundary cases.

## Additional observed evidence

The GitLab.com job UI for 19327431662 confirms `Job succeeded` and the
runtime image digest
`42ece7622811281b07bb7541597acf7a9c4b43879664f26ca502ecc31b91272b`.
This closes the image-use uncertainty for that historical U02 execution.
It does not qualify the new recurrence image.

U05 local qualification passed 57 existing PG17 cases, two additional
synthetic OAuth cases and four Chromium recovery presentations. The browser
presentations used supplied result states, while the backend transitions
used the local OAuth simulator. The staging OAuth matrix is still open.
Evidence is in `tmp/visual-qa/u05`.

R11 local qualification passed 1384 tests with 12 environment-dependent
skips and three Chromium cases using synthetic canaries. The checks covered
PAT form submission, safe error presentation, private publisher DTOs,
runtime snapshots, log redaction and metadata. Chromium repeated a
same-origin POST after an abrupt connection loss. Reconciliation tests
confirmed that this does not create another application. The deployed
logs, real CI artifacts and skipped checks remain unverified.
Evidence is in `tmp/r11-6da`.

The new synthetic instance installation completed in workspace
`cmy5d2r7t000pl22rpmt9pt5l`. Its model selector shows the donor account,
`gpt-5.6-sol` and Low review depth after reload. No new review was triggered,
and the dedicated runner remains stopped pending the new runtime binding.

For U02, the hosted workspace's saved model was `gpt-5.6-sol`. The immutable
authorization for pipeline 3250195955 contains that model and profile
`openai-codex-oauth-responses-v1`. Gateway readback reported the same
actual model for the five calls. The ReviewRouter usage rows reconcile the
token totals but have no actual-model value. The browser completed hosted
OAuth and project selection without a PAT or a user-supplied OAuth client.

U04 remains partial. The existing client 6 on synthetic GitLab CE 19.7.0
showed the expected callback and active setup access. Two repository
discovery and reload cycles showed one project and no PAT input. Counts
of OAuth applications, active grants, projects, webhooks and publishers
were unchanged. The active connection exposes Disconnect, so a fresh
OAuth exchange and initial manual registration with a ready client
were not exercised in this pass. The sanitized counts are recorded in
`tmp/gitlab-vm/U04-20261227.md`.

The re-enrolled self-managed GitLab CE 19.7.0 project completed protected
job 13 on the dedicated Debian runner after the registration PAT was
revoked. A diff note (ID 10) was observed in MR !1. ReviewRouter recorded
generation 1 for head `ef7c56c040e5634a2b6c9bd26282dea3e3b73001`,
request `review-request-927bda2de60d984132b83fff590bffe27f6d97ccead9ef9abf06bc0b0667393b`,
execution `rr:execution:85335ccf918be94dbdaf144c51617f01f8a88219`,
and publication `publication-f9db72ed845265be97ce8e9f7bca807bb7e0d772`.
Execution completed and publication succeeded. Usage reconciled to
16770 tokens over five calls. This run used the previous runtime for U03.

The R12 rehearsal used a separate PostgreSQL 17.10 instance and a simulated
SCM. After the process stopped between creating a note and saving its receipt,
the prior build recovered the existing note. The current build then returned
`already_completed`. The rehearsal retained one attempt, effect and receipt.
Service rollback with the old image on a real runner is still open.

R04 live evidence is MR !2 on the synthetic GitLab project. Job 14 was
running for head `32cd1c31fdd6f48c60de7fe2bec8a102eda8bde7` when the
fixed head `7c00eeb15e631b592d102a3b96ab19efe313231c` arrived. The prior
intent became `superseded`. Job 14 exited with `gitlab_review_engine_failed`
and had no execution, publication or usage record. Job 15 succeeded for
the new head and published only summary note 14 with no findings. Human
control note 12 retained its original content and timestamp. No other
pipeline was created. The new execution used 4326 tokens over two calls.

Job 15 was generation 1, request
`review-request-7aca1775458774cf50a989bfa21968feb3e1c8b465c62a890bc7b0ce08e3c27a`,
execution `rr:execution:ff6cb8600041bd698d4f022d346f7ba64502b15c`,
and publication `publication-879cd36371fe30262d34475e312c4ec655d3407d`.
The earlier job was superseded before a model execution was registered.

## Repository permission qualification

The isolated Chromium and PostgreSQL 17.11 rehearsal passed 13 U09/U10
scenarios after `9ed065e08` and `1ab75f152`. The first fix allows the
initial confirmed Maintainer grant on read. The second gives distinct
messages for revoked GitLab access and a temporary GitLab read failure.
Existing write checks still revalidate the live role and workspace policy.
The public server boundary test is in `2917d96bf`.

Owner and Admin could save under the administrator-only policy. Maintainer
could save with the normal policy. Developer, a user without access and a
user losing access with an open form could not save. The mixed operation
saved one of two projects. Retrying just the failed project preserved the
successful project version and workspace default. After reloading the page,
the failed project had to be selected manually. This rehearsal used an
isolated admin database role and synthetic provider responses.
Evidence is in `tmp/save-qualification/REPORT.md`.

## Repository identity transfer with retained history

The R05 PostgreSQL 17.11 rehearsal applied all 214 migrations and passed
seven tests. Equal numeric project IDs on separate GitLab origins remained
isolated after a rename. Rotation hid previous success from the current
binding while retaining the historical authorization. Transfer succeeded
for a test repository without prior runs.

With retained review history, migration 000029's foreign key cascades
the attempted null identity into a non-null historical scope. PostgreSQL
rejects the unbind and rolls back the transaction. This keeps history and
authorization fenced but blocks the transfer required by R05. A permanent
fix must preserve the historical connection tuple, provide a new current
connection and update current-only lookup and uniqueness rules together.

## Dispatch recovery and admission pause

R02 passed in isolated PostgreSQL 17.11 locally and PostgreSQL 17.10 on
Hetzner. Four deliveries of one event produced one submission. Killing the
worker after remote acceptance before a receipt produced
`dispatch_outcome_unknown`. Killing it after the pipeline receipt allowed
recovery of the same pipeline and job. Neither controlled case created
a model execution, lease, usage grant or usage row. The fixtures in
`a21596faf` stay outside the production build.

For the self-managed part of U11, project pause and workspace pause each
blocked a fresh event in MR !3. No intent or usage was recorded for either
paused revision. After resuming the workspace, no backlog ran. A single new
head `79b0ac7cb36b02f4ecf530b4db63291213144f25` triggered job 16. Pausing
the project while job 16 was running allowed model execution to finish.
Usage reconciled to 14942 tokens over five calls. Publication
`publication-89875abb4fb7d4c6ad96ebc4a782b862db86cfa0` then stalled with
`publication_mutation_credential_unavailable`. At 05:20:55 UTC the
repository was resumed. The same publication succeeded, creating diff
note 17 at 05:21:34 and summary note 18 at 05:21:39. The original job 16
succeeded at 05:21:43. No new event, job or model call was needed.
U11 remains open because publication required resuming the repository.

## Publication recovery and managed-branch verification

R03 passed 10 isolated PostgreSQL 17.11 cases and 161 existing tests.
All five publication operation kinds recovered the original external ID and
one receipt after a lost response and delayed marker. With a permanently
absent marker, each attempt reached `terminal_unknown` with no second write.
The checks ran sequentially with simulated SCM responses.

R07 exposed a missing attestation check in pending branch update recovery.
Commit `081fc9816` rechecks the pinned target. The regression rejected a
revoked target and completed the original update once verification returned.
The PostgreSQL 17.11 tests covered rotation and branch changes under the
worker role. Three concurrent installation cases verified no duplicate bot
or webhook. Loss of the bot-create response left one bot and required
manual reconciliation before a token could be created.
Evidence is in `tmp/r03/REPORT.md` and `tmp/save-r07/REPORT.md`.

The staging database applied migration 000206 from `bf21a5494` through
Prisma. The PostgreSQL 17.10 rehearsal passed 215 migrations and verified
the existing function owner, OID and permissions after replacement.

The U11 self-managed retest succeeded on job 17. Generation 2 reviewed
head `ecf4e909fdfb04bd757f4e3390e2741511d70056`. The repository pause
was saved at 05:29:20 UTC while the execution was running. Diff note 21
appeared at 05:29:59 and summary note 22 at 05:30:03. Job 17 succeeded at
05:30:07. A subsequent reload confirmed that the pause was still active.

The request was
`review-request-70e6098900862117c5fce906c803bafd5c26f3cfc149db02ac7b9b72c5aee84a`,
execution `rr:execution:135ff91adcdec4a7d78dc04de866b3b6cd7fe815`,
and publication `publication-1b39a54cfaa968ed6fba08cbc29f97614b518690`.
ReviewRouter reconciled 16956 tokens over six calls. The GitHub and
GitLab.com pause scenarios remain open.

## Integrated candidate and self-managed model settings

The `53dedd7ae` candidate was built on Hetzner from the verified
`6da8f4c02` archive and a Git archive of changed paths through the newer
commit. The delta checksum was
`10b3887148c03491ed4e77323096100adfe01c435aa47f2195dc8e27b90ebe9c`.
All 57 build tasks, API/worker smoke and 21 Review V2 cases passed.
The separate PG17 harness applied migrations 000206 and 000207 first.
The main worktree passed `check:fast`.

The drained staging database then applied only 000207, the additive
repository retirement migration. Web, API and worker switched to the
candidate. Both HTTP health endpoints returned 200 and all three process
directories matched the candidate. The operator cutover script has
not been applied and no repository transfer was attempted on the stage.

In the self-managed U08 check, MR !3 job 18 used a repository reviewer
override with Medium depth. It completed with 17974 tokens over six
calls. After returning to workspace reviewers, job 19 used Low depth
and completed with 8114 tokens over three calls. Both used `gpt-5.6-sol`.
The saved workspace version stayed at 1. Repository versions were 1
and 2. The overall snapshot source stayed `repository` after inheritance
was restored. The inherited model and depth were verified independently.
The earlier Medium snapshot remained unchanged. A second reviewer slot
was inspected without saving or running it. GitHub, GitLab.com and the
multi-reviewer run remain open for U08.

## Isolated service rollback rehearsal

R12 rehearsed `53dedd7ae → 6da8f4c02 → 53dedd7ae` on a disposable copy
of the PostgreSQL 17.10 schema with 216 migrations and the configured
database roles. API readiness, web health and a worker-once startup
passed on all three legs. The publication recovery harness used a
simulated SCM and stopped after recording the accepted write. The prior
build recovered the same external ID, the restored build reported
`already_completed` and one attempt, one effect and one receipt remained.

The old attested runtime `42ece762…` reached sandbox-ready offline on
the dedicated Debian guest while the attempt was pending. The harness
did not run a live SCM job against the rolled-back services. The
rehearsal used the compiled executor for recovery and did not rely on
the empty worker-once queue for that result. The isolated database and
processes were removed. Evidence is in `tmp/r12-53d/result.md`.

## Live GitHub App qualification

The temporary Hetzner API, worker and Web ran candidate `2bafb4c13`.
A separate private GitHub App installed on exactly one existing disposable
repository, external ID 1255760274. The user authenticated through the
GitHub callback and connected that installation. ReviewRouter discovered
one repository and initially asked for a model. The owner selected the
shared test Account Gateway profile with `gpt-5.6-sol` and Low depth.

The generated [setup PR](https://github.com/777genius/rr-saas-fresh-e2e-20260601-github/pull/1)
was merged at `391ac4dc5343c9346d405e18842a78f47937d834`. The workflow
dispatches to the public `workflow-v1` release and uses the temporary API.
It contains no credentials. The release resolved to
`0fd13aeef368fa553a6e41150424435e0d1a9500`; the entrypoint digest
`4c03ef812294dedc3e4f28795fa9ffb3476629a106cf47b5514a0d8bf84ca6ae`
matched the release record. The canonical workflow, protocol manifest and
context entrypoint matched the previously attested release byte for byte.

The [synthetic PR](https://github.com/777genius/rr-saas-fresh-e2e-20260601-github/pull/2)
used head `0b4067a1e091ff87205b4df5bf4c6fd9632823b6`. A manual dispatch
preflight was canceled before authorization. Automatic runs 52067894995
and 52068056703 stopped without any model calls because partial rollout
enabled intent ingress before the size admission gate. After enabling
the gate, the same webhook request recovered into
[run 52068294218](https://github.com/777genius/rr-saas-fresh-e2e-20260601-github/actions/runs/52068294218).
The run succeeded. Generation 3, execution
`rr:execution:2c81dd34d36486217335bea3005eeb4ceac83441`, completed.
Publication `publication-d5884ac3c2fa1f1671e080461b44aaa3a11e354e`
succeeded. The test App posted inline finding 5064868516 at
`invoice.py:3` on the reviewed head. Only that run used the model.
Five upstream calls reconciled to 15282 tokens in ReviewRouter. The
provider did not report a currency amount.

Commit `369c5d128` makes the dashboard use the same Account Gateway
release selector as setup. Commit `a80688819` applies the prelease
policy to existing bound GitHub intents during staged ingress. The fixes
passed 36 dashboard and 120 API tests respectively. The successful live
run used the earlier candidate with strict intent admission enabled.

## GitLab Basic baseline

On a separate private namespace on the temporary GitLab CE 19.7.0
instance, Basic project 2 and sibling project 3 each used a
project-scoped nonprivileged runner. Basic pipeline 23, job 21 on runner
3, used pinned image `42ece762…` and reviewed MR !1 at
`07313b2e61677434c49978b3c217fdc09b875c04`. Its OIDC exchange
succeeded and bot 10 published exactly one note, 33. The run used a
prepared model response and incurred no model usage. Sibling pipeline
22, job 20 on runner 4, inherited the group audience and had no
publisher token or Codex credential.

R09 remains open. The protected installer rejects the existing Basic
installation because it records the group path while managed expects
the full project path. The publisher also rejects conflicting
project-local variables before it creates credentials. No migration was
attempted and the shared group audience was preserved. A single-project
handover needs to keep the Basic configuration recoverable until managed
publication and billing have been proved. The group installation must
remain intact for siblings. The PostgreSQL reproduction and live job
receipts are saved in `tmp/save-r09/REPORT.md`.

## GitHub pause and temporary provider cleanup

The repository pause was saved and read back before pushing corrected head
`177213a5c77731ec73a208e2ea4e2bfaa84b2fde`. GitHub delivered the
`synchronize` webhook. It did not create a new review intent, run or
model call. After resuming and reopening the same PR, one new
[run](https://github.com/777genius/rr-saas-fresh-e2e-20260601-github/actions/runs/52069007432)
completed on the corrected head. Generation 4 publication
`publication-0cf36446765e357e4276fac6978ef02a847b54b7` succeeded,
with two calls and 4580 tokens. No second inline finding was posted.
The prior finding retained ID 5064868516. This covers repository pause
and resume on GitHub. The GitHub workspace pause and combined pause
cases remain open.

The temporary GitHub installation 197982384 was uninstalled and its App
deleted. The fixture PR was closed. The two test branches and workflow
were removed, with only the original README on the default branch.
The production-like App used during preliminary setup had already had
its callbacks and webhook restored. The GitHub workspace model grant and
the self-managed R01 grant were locally revoked. Remote binding fence
acknowledgments were pending. The donor test account was independently
disabled through the Gateway and read back at metadata revision 3.

On GitLab.com, temporary OAuth grants and applications for test login
and project connection were removed. For project 90739571, deletion
readback confirmed zero webhooks, project variables and project service
accounts and a closed MR !1. Only stage-created branches were removed.
The default branch and earlier protected branch were preserved. Other
GitLab.com applications were untouched.

Candidate `3a9a77f0e` built on Hetzner with 57 successful tasks.
`check:fast` passed locally. Commit `6cb793ac9` removes the false
workflow-update action in completed GitHub Gateway setup. It passed
58 targeted tests and the Web typecheck after the full check.

The temporary Web, API, worker, public tunnels, Gateway and VM guests
were stopped after readback. The guest disks and recorded evidence were
preserved. The stage database used a tmpfs PostgreSQL data directory.
Its original contents were lost when that container stopped. The empty
schema on restart and the tmpfs mount were independently confirmed.

## R11 GitHub evidence and GitLab contract regression

Reviewed the retained Actions logs for runs 52067894995, 52068056703,
52068294218 and 52069007432. Compared five exact markers from the
revoked disposable GitHub App credentials in memory. Across the four
logs (119202 bytes), there were zero matches. The Actions artifact
inventory returned zero uploaded artifacts for each run. The review
PR, its inline and issue comments, and check results for both tested
commits returned zero matches across 55008 bytes. No raw log, response
body, or marker was written to disk. The audit covers those GitHub
surfaces and exact values. The GitLab CI and staged browser portions of
R11 remain open.

On `20f73cbe9`, the GitLab integration package and the three Web
inventory and installation contract files passed 457 tests in 44 files.
Six opt-in cases skipped. The PostgreSQL inventory suite ran separately.

The local Chromium R11 check at `27d4ed327` exercised the GitLab personal
application form with a decoy token for an aborted submit, a rejected
reconciliation and a successful redirect. The token reached the expected
POST body once in each case. No marker appeared in the URL, headers,
browser output, persisted browser state, or result page HTML. OCR
recognized an independent visible witness and found no marker in six
in-memory screenshots, including before submit with the field filled.
No screenshot or network capture was saved.

The final Web, API and worker log files from the stopped Hetzner stage
contained zero matches for four exact temporary credential markers in
55642 bytes. This checks the retained final logs only. The expected next
evidence for R11 is the GitLab CI trace and artifact audit and an
authenticated browser test against the running stage.

The self-managed GitLab CI trace and artifact audit ran offline against a
read-only mount of a disposable copy of the stopped GitLab guest disk. It
covered jobs 13 and 15–19 in project 1, Basic job 21 in project 2 and the
sibling job 20 in project 3. The eight traces (42069 bytes) and one artifact
archive (one file, 144 uncompressed bytes) contained zero matches for four
exact temporary credential markers. There were also zero matches for
complete GitLab token, signed JWT or private-key PEM patterns. The scanner
kept trace and artifact bodies in memory and returned aggregate counts.
The guest and runners stayed off. The working disk copy was removed after
unmount. This adds self-managed CI evidence. GitLab.com CI and the
authenticated browser on the running stage remain open for R11.

For GitLab.com project 90739571, the three retained protected-review jobs
19327431662, 19327467037 and 19327503832 each had one archived trace and
no other artifacts. The three traces totaled 25227 bytes. The audit
compared exact markers from the two revoked test OAuth applications by
digest and scanned for complete GitLab token, signed JWT and private-key
PEM patterns. All counts were zero. Only the counts and job metadata
left the authorized browser session. No trace was saved and no job
was restarted. R11 still needs the authenticated browser check against
the running candidate.

## R09 durable rehearsal database

A separate PostgreSQL 17.10 instance on Hetzner was initialized with
217 migrations and a named data volume. The transition fixture from
`917f9b897` passed against a disposable copy of that schema. It exercises
the normal Basic installation through a loopback provider fixture before
the operator prepares the inventory, retries the operation and restores
the Basic path. It also verifies rejection with a sibling or Managed
receipt. The test database was dropped. The stage database retained all
217 migrations after a stop/start. The container is stopped and the data
volume is retained. No prior project rows have been reconstructed and
no live GitLab or model call was made for this rehearsal.

## R09 stage restart and authenticated R11 browser evidence

Candidate `f14cc2e46` completed all 57 build tasks on Hetzner. The original
GitLab CE guest recovered projects `r09/basic` (2), `r09/sibling` (3)
and `r09/bootstrap` (4), each with zero unfinished jobs. The Basic
project still has its normal CI path and three project-level ReviewRouter
variables. The sibling still has no project-level variables. Runners
stayed off and no source branch, CI variable or project hook was changed.

The candidate Web and API returned HTTP 200 over new temporary tunnels.
Brave completed GitLab OAuth as the synthetic owner on the candidate.
An intentionally invalid decoy token from the personal application
form reached only the authorized POST body. The response returned
`registration_token_invalid`. The marker was absent from response
headers and HTML, the URL, DOM, browser console and storage, the
retained Web log and the stage database export stream. The password
input cleared, no registration attempt or client row remained and
nothing was submitted to any other project. The stage check complements
the local screenshots and the three provider CI trace audits. It
covers the live rejection path. The successful registration and redirect
with a controlled marker were covered locally.

The previous Gateway's native launcher denied startup under its
retained authority record. The boot and lock inode matched, while the
lock device differed after the container restart. Both underlying
databases were reachable. No retained authority record was rewritten
and no model request was made. R09 still needs a working isolated
Gateway, a test model login and the live Managed cutover.

A new disposable Gateway uses separate empty kernel and native databases
and a bind-mounted launcher authority directory. The previous launcher
receipts remain untouched. Both native readiness and scoped Gateway
readiness passed. Management and execution are scoped to the new
`r09` workspace. Web and API returned HTTP 200 after updating their
Gateway connection settings.

The synthetic owner created the new personal GitLab application through
the product form, revoked temporary PAT 11 with HTTP 204 and completed
setup OAuth. The existing bootstrap project produced its expected
variable conflict, without creating another publisher. The product
created namespace workspace `cmy5jbbrs0002ks2r6svilbn2`. After the
previous database loss, the Basic inventory for the same GitLab project
2 was re-recorded through the inventory adapter from the preserved
project and baseline evidence. The new repository connection is
`c5f6c8977bcf8da86a6aea37c`, installation `cmy5jk3zb00008j2r234p0vk2`.
Its GitLab CI, project variables and runner were left as found.

The first fresh Codex device authorization returned no code. Gateway
reported `native_ack_unknown`; native recorded `unknown / starting`
with deadline 2026-12-27 07:51:06 UTC. No model token was issued and no
model request was made. The same authorization request was not retried.
The live cutover is still open.

The fresh R09 Gateway was initialized from the verified schema with fresh
kernel/native databases, a separate launcher origin and a mounted authority
directory. The canonical singleton accounting seeds were applied to the
empty kernel. The new Gateway reported ready again after a controlled
restart and its management and execution bearers were restricted to
workspace `cmy5jbbrs0002ks2r6svilbn2`. The older Gateway authority and
account history were preserved separately.

The Debian runner guest was restored with its original SSH host key.
GitLab CE project 2 received dedicated protected runner 5 with tag
`r09-managed`. It is locked to that project, rejects untagged work
and verified its registration while paused. Its executor permits only
the known runtime digest `42ece762…`. Basic retained its CI file on
`595e32be84c1ed1b8024ae99ca4891b21feab39b` and its original
project variables. The sibling had no project variables and the
namespace still had its one shared audience variable.

After native readback proved the previous device operation had passed
its deadline, a new Codex device sign-in was attempted. It also returned
`native_ack_unknown`, without a device code. The stage still had zero
review intents and zero model calls. No CI cutover or runner unpause
was performed.

Three subsequent clicks in Brave created three additional device-code
intents, all `unknown / starting`. No code appeared in the form. A new
form was opened with browser sign-in selected and the browser-tab
instruction visible before handing the click back to the account owner.
The Basic CI and credentials remain in place and runner 5 is paused.

A browser-mode click from Brave automation was blocked before it sent a
request. The site displayed the popup error and Brave showed its blocked-popup
indicator. Gateway still had five device-code intents and no browser intent
at that observation. The owner was given the site-specific popup instruction.

## Narrow-screen disconnect and footer checks

Commit `c12098ad6` constrains the command grids on the public Disconnect page.
The staging build before the fix measured 397 px of horizontal scroll width
in a 375 px viewport. Chromium loaded the fixed page from the local Next.js
server at 375 and 1440 px, in both actual ReviewRouter themes. The document
matched the viewport width in all four cases, the footer met the document
bottom within one pixel, and the first Tab reached the skip link. When the
page content was replaced by a short layout fixture, the footer met the
viewport bottom with a 0 px gap.

## R09 account recovery and cutover preflight

The six failed device requests had been quarantined by native custody
within 29–34 ms of start. The disposable Gateway container lacked
its operating system CA bundle. A credential-free malformed client
probe reached the OpenAI HTTPS endpoint over Node's bundled trust.
After installing the Hetzner system CA bundle in the container and
restarting only the isolated Gateway supervisor, native reported ready
and the next device sign-in presented a code. The account owner
authorized it. Native recorded a completed enrollment, and the connection
reported Ready. No login code or credential is retained in this report.

The connection was attached to the test workspace and selected via the
product UI as the workspace default, with model `gpt-5.6-sol` and Low
depth. No separate paid probe was run. For the disposable database,
all five protected activation capabilities were initialized through
the application safety-control service and the initial migration
stop was opened. Its only active repository connection resolved to
GitLab project 2. Basic was still at `595e32be84c1ed1b8024ae99ca4891b21feab39b`
with zero unfinished jobs, and the sibling still had no project variables.
The test tunnels retained their origins and were given a longer runtime
through runtime-only service overrides.

## R09 Basic cutover and first protected dispatches

On GitLab CE 19.7, project 2 was verified as `r09/basic` and its old
runner 3 was paused after the baseline job had completed. Commit
`634d7b47a6acca3a3b1cfe9baa986bfe8a608a2b` removed the Basic CI file
from protected main, with the old file recoverable from its prior commit.
The three project variables were renamed and confined to an inactive
rollback environment. The masked token stayed masked. The namespace
audience variable was retained, and no variable was added to project 3.
The scope-checked inventory operation recorded `r09/basic` without
changing the installation or repository IDs.

The normal product installer verified the webhook and provisioned the
protected review branch at `3d73d752077471c8967baaa41cc25cda00e9999f`.
The recorded runner tag is empty. For this test, dedicated runner 5 was
therefore set to accept untagged jobs, with its protected-ref-only and
project-2-only restrictions verified and runner 3 paused. The temporary
API and worker needed Gateway Relay enabled. After that configuration
was applied, the worker activated the repository at mutation epoch 1.

The first managed MR was !2 at `b7aae5d8f433158aa3384175a2146b3797f4a674`.
Pipelines 24 and 25 used the protected branch and ran jobs 22 and 23
on runner 5. Authorization was recorded. The first job confirmed the
pinned runtime digest and failed while loading runtime configuration.
Neither authorization had a Gateway allocation execution, so these
runs do not prove inference or publication. The first attempt was
superseded by controlled recovery.

When the GitLab loopback relay reached its temporary timeout, the public
GitLab tunnel returned HTTP 502 while Web and API stayed healthy. The
worker could not fetch the MR and the affected webhook events exhausted
their retries. The relay was restored on the same address, normal GitLab
authentication and the existing OIDC issuer were verified, and a fresh
ready event admitted head `6140815378710beb8ed373f2c5b20635f9ee027a`.

The runtime-config diagnostic located a denied Account GET in the model
settings reader. The isolated Gateway permits account reads with the
consumer-control credential and reserves the scoped run-control credential
for run preparation. ReviewRouter used the latter for both. Commit
`3436db4b2` selects the already configured native consumer-control origin
and credential for reads and usage reconciliation, retaining the existing
legacy behavior and the scoped preparation credential. The API production
build and 74 focused API tests passed on Hetzner. Temporary diagnostics
recorded only stable error categories and source locations.

Pipeline 29 on head `310c4af2feb4198f358c0d9552dcfb4c4db58232` passed
runtime checkout and admitted an execution. Both work slots exhausted
without a Gateway allocation, so it ended partial with zero usage. The
isolated run-control grant allowed 30 minutes while the admitted
configuration carried a six-hour authorization ceiling. A shorter
authorization experiment also failed before execution. The Gateway was
restored with the existing workspace and profile scopes, unchanged request
limits, and a run-control lifetime matching ReviewRouter's six-hour ceiling.
During that restart, its two durable worker slots were exhausted. The test
Gateway was provisioned with eight slots through service configuration
and reported ready. No accounting or custody row was removed.

The sibling kept the same main commit and no project variables. Its
post-cutover pipeline 31 used dedicated runner 4. Job 29 passed the
`scope_witness` assertions for an inherited audience and absence of the
project token. It did not run the review engine.

With the Gateway and ReviewRouter lifetimes aligned, two live managed
reviews in MR !2 completed on the migrated GitLab CE project. Both used
the same protected branch, pinned runtime, and dedicated runner 5.
The sibling retained its independent runner and inherited audience.

| MR head                                    | Pipeline / job | Generation | Execution                                               | Publication                                            | Gateway calls | Tokens |
| ------------------------------------------ | -------------- | ---------- | ------------------------------------------------------- | ------------------------------------------------------ | ------------- | ------ |
| `00e865b31115fa5277e395cdb148db509b75cdc5` | 34 / 32        | 2          | `rr:execution:94fe4cbf5aeb8832e38dbe5737af579b38029261` | `publication-3884f561adcab01e6ac2b62c655bb25e32639a7a` | 5             | 12,819 |
| `432aa182b89265f98eeb80d0a0fb9f8681deb17a` | 35 / 33        | 3          | `rr:execution:9c769b34c18bba900dccacf9b4a2c039bd4766a1` | `publication-0a4b34289e7cd095057a20e3456b109d6a25372e` | 6             | 15,263 |

Requests were
`review-request-c9ad02046dcbe4864df5e3c1f7b2fb3914c983b8921fdf237e331050b37ce692`
and
`review-request-80b9f87a02333eb35bbcc4d8cf307e72bdf09f50902d886bb2682370c90e9101`.
Both publications succeeded and all usage rows were complete. The
selected model was `gpt-5.6-sol`, Low, through the workspace Gateway
binding. No monetary amount or actual model identifier was supplied
in the usage observations. The trace of job 32 had zero matches for
complete JWT, GitLab PAT, private PEM key or OpenAI key patterns.

The first successful review created inline discussion
`7cdb236cdaffd3144d19bfe88954c861e702baaf` (note 43).
The second revision changed addition to subtraction on the marked line.
It retained that discussion, added no second inline thread and
published a new summary (note 46). The original discussion remained open.
These runs prove the migrated project's single managed lane and current
Gateway usage on two revisions. They do not qualify the unresolved and
resolved discussion behavior of the unpublished R01 recurrence image.
The previous CI revision and quarantined rollback credentials are retained.

After the two successful jobs, the managed runner was paused, the sibling
runner container was stopped, and the scoped temporary GitLab operator
PAT was revoked. GitLab returned HTTP 401 for that PAT afterward.

## U04 existing self-managed OAuth client

From the authenticated staging session, the synthetic owner submitted the
documented setup-consent action for the already registered GitLab CE
instance with the current grant revision. The product completed OAuth
and returned to the configured instance page with `connected`. It did not
ask for a registration token. The same client and grant rows were retained,
and the grant revision advanced from 0 to 1. Counts stayed at one each
for the client, registration, grant, protected provisioning record and
repository connection. The publisher account and verified webhook remained
on that record. The existing project screen still displayed the verified
review and the link to the last successful result. This checks owner-client
reuse and repeat consent; a separately preconfigured shared client was
not exercised in this run.

### U05 stale consent submission on the live stage

After the successful grant revision advanced to 1, an authenticated
setup-consent form from revision 0 was submitted again for the same
test instance. The product redirected back to the instance setup page
with `expired` and displayed “This connection request expired or was
replaced. Start again.” Setup access remained visible. The existing API
grant remained active at revision 1, the protected project remained
completed and its managed branch ready, and the connection-intent
count remained one. No fresh grant or OAuth intent was created by that
stale submission. This covers the stale-form branch and preservation
of an existing installation, not the complete U05 matrix.

### R11 post-cutover trace and log audit

On Hetzner, an in-memory scan of the 11 retained R09 Web, API and worker
logs (202,969 bytes) found zero matches for five exact temporary
credentials from the running stage configuration. It also found no
complete GitLab PAT, signed JWT, private-key PEM or OpenAI key patterns.
Only counts left the stage. The scanner checked the running API's
worktree and disposable database before reading its configuration.

The GitLab artifact records for successful protected jobs 32 and 33
each contained one 4,899-byte trace and no other retained artifact.
Both traces passed the same credential format checks with zero matches.
The trace check used patterns rather than exact values, and neither
raw traces nor credentials were copied from GitLab. This supplements the
previous browser canary, GitHub and GitLab.com artifact checks. The
stopped sibling runner guest and its retained witness disk were verified
after the audit.

## U11 self-managed workspace pause and live resumption

The disposable project emitted two real GitLab MR synchronization events
while workspace reviews were paused, at heads
`18eeac30bc61f3fd52c4f86927883d9a6ceb1ab9` and
`3bf2816e66fdcaf797c903fa44c41883dc13905a`. The second arrived after
the repository pause alone was removed. Both outbox events processed
on the first attempt. Neither registered a request, authorized a run
or added usage. The browser checkbox appeared checked during automation
without a confirmed write. The rehearsal therefore wrote and verified
the scoped settings through the existing application persistence service,
with the test owner and expected revisions checked. This evidence covers
real admission and scheduling, while the browser toggle write remains
unverified on this build.

After both pauses were removed, the next head
`c2e3041687306bdd62e8b45a7cc3b9247802e092` registered exactly one
request. Pipeline 36, job 34 and execution
`rr:execution:f690e3fb3e38a828c3180d0c17d5e2ea7a18a6b9` were admitted.
The workspace was paused again while that execution was running. It
finished successfully and publication
`publication-954461b3cc00861517ea618f8913df9a2dac73ad` succeeded.
The run recorded six calls and 15,713 tokens, with no monetary cost
reported. The stage runner was paused again after verification, the
temporary GitLab operator token was revoked and both scheduling flags
were restored to unpaused. This adds self-managed U11 coverage.

## Architecture reassessment

Reviewed source at `ec9b66fc9` against plan section 3.1 and baseline
`d1ba2a609`. The ratings are engineering judgments based on the current
boundaries and the integration tests.

| Dimension          | Baseline | Current | Evidence and remaining constraint                                                                                                                                                                                                                                                                                                         |
| ------------------ | -------: | ------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clean Architecture |     7/10 |    8/10 | Protected GitLab installation runs in an application use case that receives lease, project, credentials, inventory, branch and webhook ports. The Web adapter still owns the concrete installation transaction and authorization context.                                                                                                 |
| SOLID              |     6/10 |    7/10 | Publication planning and execution reuse narrow credential and capability ports. A summary-only adapter can omit inline operations. A production SCM still requires explicit composition, schema, authorization and event wiring.                                                                                                         |
| DRY                |     6/10 |    7/10 | Both SCMs use the shared publication recovery and scheduling controls. Provider OAuth, trusted CI dispatch and the GitLab managed branch have distinct adapters. The remaining Basic retirement depends on consumer inventory.                                                                                                            |
| Adding an SCM      |     5/10 |    6/10 | The R10 contract exercised a string repository ID, provider-specific consent and summary-only publication, including recovery of an accepted write after lost acknowledgement. Production parsing deliberately admits only GitHub and GitLab. A real third provider still needs identity, auth, inventory, webhook and checkout adapters. |

The whole branch changed 16,115 lines across 271 files, counting additions
plus deletions. Test and fixture files account for 5,750 lines, migrations
for 265 and Markdown for 1,785. The remaining 8,315 include application
code, governance maps and scripts. This is broader than the plan's
initial application and targeted-test estimate. It includes later UI
work, deployment guards, migration tooling and regression fixes from
the live runs.

For architecture work still needed before a real third SCM, estimate
350–650 changed lines for the typed production registration and
repository/source boundaries, plus 200–400 for contract and negative
cases. Provider-specific auth, event ingress, checkout and publishing
implementations depend on the selected SCM and sit outside that
estimate. Preserve the existing AI selection and accounting contracts.
Extend a provider-specific form or port only for capabilities the provider
actually supports. No broad generic integration layer is needed.

## Current Web candidate on the temporary stand

Built committed tree `ec9b66fc9` in a separate Hetzner directory. The
offline store lacked a pinned tarball, so the candidate used a separate
copy of the existing qualified dependency installation after confirming
the root manifest, workspace configuration and lockfile were identical.
Prisma generation and all 57 build tasks completed. The candidate Web
returned HTTP 200 on a private loopback port before replacing the
temporary Web process. The public stage health endpoint returned 200
after the switch. API, worker and database were left on the verified
rehearsal configuration.

The authenticated Brave dashboard displayed the Accounts tab and the six
table columns with a Ready connection. The selected tab had an 8 px
upper radius and a tinted background. The sidebar measured 224 px, the
table wrapper allowed horizontal scrolling and document width matched
the 1,312 px viewport. There was no repeated Accounts or Connections
heading. This workspace now had only one visible workspace entry, so the
switcher was absent on this page. The workspace icon remains covered by
the earlier two-workspace browser fixture and component regression test.

Thirteen local tests covered dashboard shell and pause controls. The
authenticated stage's workspace checkbox was rendered, but its React
change handler was not attached while the assigned Brave tab was hidden
and unfocused. The browser write still requires verification with a
hydrated foreground page. Live pause admission, continuation and usage
remain covered by the previous application-service rehearsal.

### Foreground browser confirmation

A separate Chromium context signed in through the real GitLab OAuth page
as the synthetic owner. The current Web candidate hydrated the pause
control in the visible page. Pause and resume each sent a real server
action, returned HTTP 200 and persisted across a page reload. The final
workspace record was unpaused at revision 10 after two browser runs.
No merge-request event was sent during this UI check.

The authenticated Accounts page was checked at 375, 980 and 1,440 px in
both actual application themes. It had the six expected column headers
and a current Accounts link. Document width matched the viewport in all
six checks. At 375 px the table was 960 px wide in a 343 px internal
scroll area, which moved with the keyboard. This verifies the current
Accounts layout on the live candidate. The broader U12 coverage for
long subgroup paths and every error and return path remains separate.

### R06 unavailable protected runner on self-managed GitLab

On GitLab CE 19.7, both project runners were paused. The new head
`6fe01d7fbe5898d45480c0f9543e5eabee3a3a35` on project 2 MR !2 produced
one new request and one managed pipeline (37). Its only job (35),
`reviewrouter:protected-review`, was pending with no runner assignment
or start time. ReviewRouter was awaiting authorization. The stage counts
for run authorizations and model usage calls stayed at 11 and 17.
No Basic job was created for the new head.

The test MR was closed and the pending job was verified canceled without
ever starting. Both runners stayed paused. The test operator token was
revoked, verified to return HTTP 401, and removed from the guest.

This verifies dispatch and billing behavior for the runner case. A
runner-specific recovery message in ReviewRouter was not verified. The
other R06 failure modes retain their separate verification status.

The setup guidance now directs users with a pending review job to open
the job in GitLab and check that the project runner is online, unpaused,
allowed on the protected review branch and matches the job tags. This is
conditional troubleshooting guidance. The dashboard does not currently
read live runner assignment for an in-flight pipeline. The presentation
suite passed all 14 tests, including the new guidance regression.

The live database confirmed one intent for the runner-witness head. After
closing the MR, the intent for pipeline 37 reached `superseded` with
neither an authorization nor an execution. This closes the pending
request as well as the GitLab job.

A targeted local rerun of 71 tests covered the dashboard projection,
activation facts, protected credential exchange, GitLab dispatch and
shared presentation. It exercised distinct repair reasons for
unavailable GitLab access, an inactive installation, an unsupported
runtime image, and an unavailable or missing model. It also covered
recovery of the dashboard state when the integration facts returned to
normal. These are local checks. The runner witness above is the live
self-managed check.

## Recovery verification scope

- R02 is covered for the controlled failure on local and Hetzner PostgreSQL
  using the exact worker crash boundary and simulated remote acceptance.
  See Dispatch recovery and admission pause above.
- R05 passed the operator transfer on an isolated Hetzner PostgreSQL database
  with deployed runtime grants. The earlier retained-history and SQL
  privilege failures predate the origin/project lock fix. The temporary
  stage kept transfer cutover disabled. See the
  [transfer qualification](2026-12-27-gitlab-repository-transfer.md#qualification-with-deployed-role-grants).
- R07 has local concurrency, partial installation and verified branch
  update coverage. A separate staging installation and rotation with
  GitLab remains to be verified against the full scenario.
- R12 has isolated service rollback, durable effect recovery and offline
  runner evidence. A real SCM job on the rolled-back stage with the old
  trusted runtime and an outstanding attempt remains unverified.

### U06 workspace creation and reuse

A fresh PostgreSQL 17.11 cluster applied the full migration chain. Three
database tests and seven GitLab role contract tests passed. For both
group and personal roots, a synthetic non-owner could not create the
first workspace. After a proven owner created it, resolving another
project to the same root reused the workspace without adding a member
or granting workspace authority. The concurrent first-owner test
retained one workspace and one owner. These tests use controlled GitLab
role facts and do not replace a live Maintainer consent flow. On the
temporary GitLab stage the owner path created the real `r09` group
workspace, but the live Maintainer and personal namespace sequences
remain open.

### Runner guidance on the live Web candidate

Hetzner built `8b7ae2b0a` in a separate directory from the prior Web
candidate. All 57 build tasks completed. The candidate returned HTTP
200 on a loopback smoke port, then on the public stage after switching
only Web. A full build caught an omitted property in the setup response
parser, corrected in this candidate with three parser regression cases.

The authenticated Brave setup page for project 2 rendered both the
previous verified review status and the new pending-job guidance.
The text named the online, unpaused, protected-branch and job tag checks.
At 1,312 px, the page width matched the viewport. This verifies the
conditional recovery guidance on a project with an existing result.
This does not establish live runner assignment detection. A separate
authenticated foreground Chromium session confirmed the same guidance in
expanded repository details and verified that the last successful review
link still targeted MR !2. The setup page matched the browser viewport at
1,440 px and at 375 px. The check made no configuration changes.

The earlier U06 isolated Chromium fixture covered six screens using
controlled SCM responses and a real PostgreSQL database. For each root
type, the first Maintainer screen disabled setup and explained the Owner
requirement. Setup was enabled for the Owner and then for the Maintainer
on the second project after the root workspace existed. Both projects
used the same workspace and the Maintainer received no workspace role.
The fixture checked the workspace and donor account state, confirming
that no AI account or authority was copied. The browser recorded no
errors. Evidence is in `tmp/visual-qa/u06/{browser.json,run.log}`.

### R08 incomplete and confirmed publication on PostgreSQL

The real evidence function and Web reader ran against a freshly migrated
PostgreSQL 17.11 fixture. A completed computation under the current
repository binding was visible as the latest run in three cases:
awaiting publication, a partial result and an unknown publication
outcome. None yielded a confirmed result link. Only the terminal
succeeded publication paired with completed processing produced a link.
The shared reader also verified that the link follows the current
repository path after a rename. Both targeted suites passed, 13 tests
in total. This covers evidence projection with controlled persisted
states. Production retention and a live provider read outage remain
separate checks.

The PG17 fixture also expired and removed one completion record using
a retention cutoff. The evidence query retained the completed execution
as history but removed its confirmed result link. With the installation
and model still ready, presentation continued to offer a new merge
request. A separate presentation test verified the same next action on
an evidence read failure, retaining the previously known result when
supplied. Targeted runs passed 27 tests and the 14-case presentation
suite passed again after tightening the read-failure assertion. The
retention fixture deletes only its own expired record. It does not
exercise a production retention scheduler.

### Temporary stage drain and resume boundary

All three public tunnels expired after their configured three-hour
lifetime. At drain, the staging database showed zero queued or
awaiting-authorization intents, four terminal publication attempts and
four finished executions (three completed and one partial). Five
historical run authorizations were still active and unexpired. The
isolated worker, API and Web were stopped, their HTTP loopback listeners
closed, and the exact test Gateway container stopped. Both durable
database containers and the GitLab guests were retained. This suspends
the test runtime. It does not revoke the Codex account grant.

A subsequent live run needs a qualified SCM callback origin and GitLab
OIDC issuer, reconciled with the retained installation before resuming
workloads. The previous ephemeral public names are no longer usable.
Recheck the known completed attempts and pending queue before reopening
ingress, and keep the protected runner paused until the next scoped run.

The two U05 consent cases are now in the maintained PG17 suite. An
expired reconnect intent and a callback under a different signed-in user
both fail before exchanging the code. Each case verifies the original
grant and identity/inventory snapshot, and confirms that no second grant
appears. The PostgreSQL and OAuth suites passed all 28 tests. This is
reproducible local evidence with a controlled OAuth provider. The live
stale-form proof remains the staging evidence for U05.

### Current main and Action 251

Application merge `14dfc9f66` incorporates main `4ef691253`, including the
paired risk badges. The upstream Action pin had advanced to
`51ed28d64b880d492e6a2705f4501f8c32ab6c90`. The local engine branch
`fix/scm-gitlab-recurrence-action251` applies and rebuilds both the
recurrence and pending-message changes on that base. The application
now pins the rebuilt candidate
`7dae5900bca28d31db5d5b04e276c8a1674ed75b`. Engine typecheck, the
release workflow's build command and 166 focused tests passed. The
application passed 21 risk rendering and publication tests after
resolving the main overlap. The existing stage evidence still refers
to the prior running version and attested digest. The new engine has
not been published and there is no attested runtime image for this pin.

## E2E acceptance index

This index describes historical evidence on the revisions named above.
A pass applies to the stated scenario and environment. Cases affected by
the Action 251 candidate still require the release reruns in plan §9.3.

| Case | Status  | Verified scope or remaining condition                                                                                                                                                                                                                                                                                        |
| ---- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U01  | pass    | GitHub isolated App with one selected repository, merged setup PR, one model-backed result on the intended head. Initial preflight retries made no model calls.                                                                                                                                                              |
| U02  | pass    | GitLab.com OAuth without PAT or personal client, hosted protected job, matching workspace model and published discussion on the old trusted image.                                                                                                                                                                           |
| U03  | pass    | GitLab CE 19.7 personal application, PAT revoked before funded protected job 13, scoped dedicated runner and recorded publication. Other CE/EE versions require their own qualification.                                                                                                                                     |
| U04  | pass    | A preconfigured manual app completed first live setup consent without a PAT. Prior live replay with an existing client preserved installation, publisher and webhook counts. The new grant also persisted through browser sign-in and reload.                                                                                |
| U05  | pass    | Local PostgreSQL covered expiration, cross-session and registration refusal. Live GitLab verified cancellation, replay, invalid registration credential, a pending callback returning after its stage deadline and a different GitLab user, without changing the prior grant.                                                |
| U06  | pass    | Live role and namespace responses confirmed personal Owner/Maintainer and group Owner/Maintainer on existing projects. Controlled Chromium and PG17 verified first creation, subgroup reuse and no role or account copying.                                                                                                  |
| U07  | blocked | Model and account readiness branches and PostgreSQL isolation between GitHub and GitLab workspace defaults passed. Complete live browser transitions on both SCMs remain open.                                                                                                                                               |
| U08  | blocked | Self-managed override and natural inheritance each completed with expected depth and usage. GitHub, hosted GitLab and an actual multi-reviewer run remain open.                                                                                                                                                              |
| U09  | pass    | Controlled Chromium and PG17 verified the role/save matrix, stale cache and data hiding. Live GitLab CE confirmed direct/inherited Maintainer, Developer and lost access against the product permission adapter.                                                                                                             |
| U10  | pass    | Controlled stage and PG17 saved one of two, retained the successful version on reload and retried only the failed project. Server checks reject foreign repository IDs and incompatible GitLab reviewer configuration.                                                                                                       |
| U11  | blocked | GitHub repository pause and self-managed workspace hierarchy ran live. GitLab.com and the remaining GitHub workspace hierarchy require live rechecks.                                                                                                                                                                        |
| U12  | pass    | The live browser covered OAuth success, cancellation, expired and conflicting returns, setup and repository details. Chromium verified long paths, failure recovery, keyboard and narrow/wide layouts in both themes. The managed status projection regression checks the row/filter states.                                 |
| R01  | fail    | Older live GitLab.com runtime duplicated an open discussion. The upstream runtime is attested. The broader stale-position recurrence fix remains local. Three live revisions on both GitLab targets are required.                                                                                                            |
| R02  | pass    | Isolated local and Hetzner PostgreSQL crash cases preserved one submission and either recovered its receipt or recorded unknown outcome.                                                                                                                                                                                     |
| R03  | pass    | PostgreSQL simulated response loss and delayed or absent markers across all five publication kinds. A second publication was never issued.                                                                                                                                                                                   |
| R04  | pass    | Self-managed live head change superseded the stale job before execution; fresh head published and the human control note was unchanged.                                                                                                                                                                                      |
| R05  | pass    | Distinct origins with equal IDs, rename, retained history and operator transfer validated on PG17 with deployed grants. Transfer cutover remains disabled on the shared stage.                                                                                                                                               |
| R06  | blocked | Runner unavailability, no fallback or model use and conditional recovery guidance verified on self-managed. Remaining live access, installation, image and model states require stage.                                                                                                                                       |
| R07  | blocked | PG17 controlled failures, live concurrent setup and live publisher rotation on the old trusted image passed. Two signed images were switched on a real protected branch and the lost write response recovered without a second commit. Full worker authority, persisted transition and the post-switch pipeline remain open. |
| R08  | pass    | Local and PG17 projection passed incomplete, partial, unknown, success, expired evidence and read-failure presentation cases.                                                                                                                                                                                                |
| R09  | pass    | Same isolated project exercised Basic and then managed protected execution with model usage; sibling kept inherited audience and no project token. Basic rollback artifacts remain quarantined.                                                                                                                              |
| R10  | pass    | Local contract third adapter with independent consent and summary-only recovery, without calls to GitHub or GitLab APIs.                                                                                                                                                                                                     |
| R11  | pass    | Local marker tests and scoped stage browser, log and three-provider trace evidence passed. Scope is limited to the enumerated test data and retained artifacts.                                                                                                                                                              |
| R12  | blocked | Service rollback, ledger recovery and offline startup of the old image ran while a real SCM job was unassigned. Executing that job against the rolled-back services and observing its real effect remain open.                                                                                                               |

### Post-merge build on Hetzner

Candidate `1f64cf090` built in a separate directory from the previous
qualified Web tree. The manifests, workspace configuration and lockfile
matched. The delta contained no removed or moved paths. All 57 package
tasks passed. The candidate Web returned HTTP 200 on a private loopback
smoke port and was stopped immediately after the response. The drained
public stage remained offline.

The post-merge application passed `pnpm check:fast`: lint, 57 typecheck
tasks and the architecture checks, including 23 memory and six statistics
real-workspace boundary fixtures. The diagnostics about historical
absolute documentation references were informational. No source fixtures
remained after qualification. The existing local deletion of the bundled
Linux Codex archive was outside these commits.

### Local GitLab runtime and Action release checks

Hetzner built an amd64 image locally with the checked-in Dockerfile and
exact application `1f64cf0906dbdc0ac291f4cc2757b4c664d9047f` and engine
`7dae5900bca28d31db5d5b04e276c8a1674ed75b` labels. The local image ID is
`sha256:d6c109d5a6b5d00375760ff3d5cd7e144e8b74f124befaf9965ef505c37c5291`.
The host's default build bridge was unavailable. Host networking was used
for dependency download only. CLI help and the managed engine entry point
ran with networking disabled. Git, bubblewrap and the two packaged Codex
versions reported their versions from a read-only container. This local
image was not pushed, enrolled or substituted for a trusted runtime.

Node 24 on Hetzner regenerated the committed Action bundles byte for
byte from the exact candidate. The unit run in the exact Git checkout
passed 4,463 tests and reproduced one timing-dependent case. Its
fixture emitted invalid protocol responses, allowing parsing to fail
before the cumulative limit depending on stream chunking. Engine
commit `aa1423e830663bd3798f7e9dfa704e2f84ccd8e1` changes the fixture
to send bounded batches of ignored lines and leaves runtime sources and
bundles unchanged. The isolated suite passed all ten tests. The complete
Linux unit rerun is required before qualifying this new source commit.

The complete Linux rerun on engine `aa1423e830663bd3798f7e9dfa704e2f84ccd8e1`
passed 248 suites and 4,464 tests, with two suites and eight tests skipped.
The application pins that revision. Its only difference from the engine
in the local runtime above is the test fixture. The application rerun
passed 78 focused tests with five live-only cases skipped.

The locally built image also converted a synthetic model result into a
one-finding artifact. The CLI reported `artifact_written` and the
artifact had mode 0600. The test container ran with a read-only root,
temporary in-memory output and no networking, so no review was published.

### R06 recovery states against the drained stage

Ran the real GitLab setup and project-status readers from application
`1f64cf090` against the retained PG17 test database, limited to the exact
`r09/basic` installation. The baseline was active. A read-only GitLab
grant produced `gitlab_access_unavailable`; an installation marked with
a permission error produced `gitlab_installation_inactive`. Each change
was confined to a rolled-back transaction, and a fresh read returned the
active baseline after each rollback. A reader with no supported image
returned `gitlab_runtime_unsupported` while leaving the installed image
binding intact.

With the real saved policy and evidence, controlled model availability
responses produced `publication_confirmed`, `account_unavailable` and
`configuration_status_unavailable` respectively for an available,
denied or unreachable model resolver. The Gateway and public listeners
stayed stopped. The database retained 13 intents, 11 authorizations and
17 usage rows. This verifies the product's stage status readers with
controlled faults. It does not exercise new event delivery under those
faults or a live Gateway grant revocation.

The same two database faults were exercised through the worker's
production GitLab ingress handler and authority adapter on Hetzner. A
synthetic post-authentication synchronize event for the exact repository
was rejected before asking for an OAuth lease or calling either intent
mutation. In both cases the active ingress scope and scheduling permission
returned after the transaction rollback. This verifies handler behavior
with real database state. It does not deliver an external HTTP webhook.

The protected dispatcher read the real saved binding for pipeline 36
from the retained PostgreSQL state. The test supplied a separate current
image that intentionally excluded the saved digest from its supported
set. Preparation failed with `gitlab_managed_branch_update_required`
before any revision read, GitLab setup, receipt write or pipeline start.
The worker's 16-case dispatch suite also passed with explicit zero-call
assertions. This witness used the real durable dispatch scope with
controlled SCM and receipt ports. No old attempt was replayed.

For the existing authorization from pipeline 36, the API model settings
reader reached the controlled Gateway boundary with the original model
binding. A rollback-only transaction applied a local binding revocation,
including the required revision increments and pending fence fields.
The same captured selection then failed with `binding_unavailable`
before any Gateway call. The rollback restored the exact binding state
and revisions. The stage retained 13 intents, 11 authorizations and 17
usage rows. The focused model settings and multi-reviewer checkout
suites passed all 78 tests. This exercises local revocation against
real stage records. No remote Gateway revocation or new job was issued.

The U09 Chromium/PG17 fixture covers both a fresh cached Maintainer
role that changes while the form is open and a role cache expired before
save. Its GitLab simulator returned Developer, then a separate run
returned 404 at save. In both the previous configuration version remained
unchanged after reload. Real direct and inherited role verification on
the temporary GitLab remains separate.

The mixed assignment and reviewer roster now display a generic
repository label if the server withholds its name after access changes.
The retry action still targets only the failed selection. The dialog
regression checks the generic label, absence of the internal ID in the
result and the exact retry target. It and the permission suite passed
87 tests.

### U09 direct and inherited GitLab roles on Hetzner

On the isolated GitLab CE 19.7 instance, one synthetic user was assigned
direct Maintainer, inherited Maintainer through group `r09`, and direct
Developer on project 2, then removed. The loopback GitLab API returned
effective access levels 40, 40 and 30, then HTTP 404. The production role
adapter consumed the sanitized project and membership responses from
these requests. Both Maintainer cases allowed direct configuration and
Developer did not. The removed user could not read the project. The
previous Chromium and PG17 witness covers save behavior with the expired
permission cache and with administrator-only policy.

Only the synthetic user's memberships changed. They were removed, the
user was blocked and the temporary read-only token was revoked and
verified to return HTTP 401. The first aborted fixture's membership and
temporary credential were also reconciled. No project settings or model
resources were written during this provider role witness.

### U10 mixed assignment and cross-workspace lookup

The dashboard repository detail query now applies workspace and current
binding constraints before returning any selected fields. On the
retained Hetzner PG17 database, the known project ID resolved for its
own workspace and returned no row under the other workspace. The
server validation suite rejected direct providers in GitLab, including
an inherited default and a mixed roster, before model catalog requests
or configuration writes. The dashboard and action suites passed 46
tests, and Web typechecking passed.

This complements the earlier controlled Chromium/PG17 batch. One of two
projects saved after the other lost its GitLab permission. The dialog
retried only the failed project and the successful version stayed
unchanged. After a full page reload the tester selected the failed
project manually, then confirmed that the successful project and
workspace default were still unchanged. No cross-workspace details
were returned.

### U06 live role facts and persisted namespace reuse

Reused self-managed projects 1, 2 and 3. The GitLab API returned the same
personal namespace Owner for both viewers of project 1. It returned
level 50 for the group Owner on project 2 and inherited level 40 for the
Maintainer on project 3. The setup gateway consumed those sanitized API
responses against the retained stage database. It allowed first setup
for the personal Owner and rejected the personal Maintainer. When the
group workspace already existed, the sibling project resolved to it
for the inherited Maintainer without management authority.

The controlled subgroup and personal browser/PG17 fixtures above
add the first-connection and reuse writes, including unchanged donor
model access. The new live witness was a permission and target read.
It did not create projects, apps or workspaces. The two read-only test
tokens returned 401 after revocation and the synthetic user's
memberships were removed before blocking the user again. The setup,
namespace and role suites passed all 42 tests.

### U12 long GitLab subgroup path and keyboard recovery

Chromium used the current GitLab setup component and the CSS from the
post-merge Hetzner Web build. A controlled same-origin route first
returned 503, then returned the selected project with a 393-character
path. In dark and light themes at 375 px and 1,440 px, Tab reached the
retry button and Enter recovered the project. The alert cleared, setup
became available, and reload still showed the selected path. The page
width equaled the viewport in all four cases, without script errors.
The synthetic screenshots and measurements remain in
`tmp/visual-qa/u12`. The test did not perform an OAuth exchange or apply
GitLab setup.

The dashboard readiness regression checks that the repository row
receives the expected shared GitLab presentation and that the filter uses
the corresponding state. It covers missing, incompatible, denied and
unreachable models, the first-review state, and a prior success, pause
or pending setup. A denied model remains in Needs attention even with a
successful historical review. A temporarily unreachable catalog remains
unverified. The wizard, repository details and readiness suites passed
65 tests. This verifies the projection locally. It does not repeat the
browser OAuth return with live provider state.

### Isolated OAuth rehearsal restarted

Started two bounded temporary tunnels for Web and GitLab. The new
GitLab tunnel initially returned the expired origin as its discovery
issuer. The isolated GitLab guest was reconfigured to its new public
origin after saving the exact previous configuration for restoration.
Discovery now matches its new origin. Web returned HTTP 200 using a
separate PostgreSQL copy `rr_scm_oauth_resume_test` with all 217
migrations. The original R09 database is retained independently.
The Gateway and review workers were not started for this OAuth-only
rehearsal. The live browser proof and restoration of the original guest
and app configuration remain to be completed.

The dedicated login application's callback was temporarily moved to the
new Web origin, with the original callback retained inside the GitLab
guest. A foreground Chromium session signed in as the synthetic test
owner, visited the actual new GitLab authorization origin and returned
to ReviewRouter's repositories page. It offered the self-managed GitLab
connection action. This verifies a real browser return on the resumed
stage. Both test tunnels are time-bounded. The callback, guest origin
and temporary synthetic password still need cleanup after the next
OAuth cases.

### Live existing application, consent cancellation and callback replay

The resumed stage rejected an invalid PAT and showed corrective text.
No app or grant was saved for the new origin. A separate preconfigured
test OAuth app then matched the callback displayed by ReviewRouter.
Manual registration saved one app. The setup consent control appeared
without a PAT prompt.

The browser cancelled the real GitLab consent screen. ReviewRouter
reported the cancellation. Reopening the same callback returned the
expired-state recovery message. A fresh consent then succeeded, and a
separate browser sign-in and reload confirmed setup access on the exact
new origin. The clone contained one active API grant at revision 0.
Its manually registered app was not promoted to an instance default.
Installation, run authorization and usage counts stayed at 1, 11 and 17. The original R09 database was never the writable target. This
completes the U04 manual and existing-client sequence in combination
with the earlier live repeat consent. U05 still requires a live
account-switch or genuinely expired pending callback, separate from
replaying a consumed callback.

### U05 live expiry and GitLab account switch

The real OAuth provider returned a code for a new pending intent.
Before that callback reached ReviewRouter, the rehearsal moved only
the matching intent's deadline into the past on the isolated database
copy. The expired callback showed the recovery message and preserved
the existing setup grant.

A separate browser context signed in to GitLab as the second synthetic
user. The original ReviewRouter session then began setup consent while
using that GitLab session. The real OAuth callback returned the
owner-conflict message and left the existing setup access visible.
The isolated database still held one grant for the original GitLab
user, active with API scope at revision 0. Installation, authorization
and usage counts stayed at 1, 11 and 17. Together with cancellation,
replay and registration refusal evidence above, this completes U05.
The second synthetic user was blocked again and its temporary OAuth
access revoked. The first test login and app remain scoped to the
resumed stage for the remaining OAuth-dependent checks.

### R07 live concurrent installation

On the resumed OAuth stage, Web and API used the isolated database copy.
One new private fixture project, `r09/rr-r07-rotation-test` (5), supplied
a clean protected branch and no existing ReviewRouter service account,
webhook or review history. Project 5 was needed to isolate installation
from the already qualified Basic cutover project. Its default branch
allows Maintainer pushes and pipeline variable overrides are disabled.

Two concurrent authenticated browser setup requests produced a 200
`protected_setup_ready` and a 409
`gitlab_project_setup_existing_or_repair_required`. GitLab had one hook
on the temporary API origin, one managed protected branch, and one
service account. PostgreSQL showed one completed setup with account 14,
token 21, verified webhook and ready branch at
`381afb545ec849c37cf6d2564a3cde6e277212bf`. The test kept workers and
Gateway stopped. The database still had 13 intents, 11 authorizations
and 17 usage rows. Rotation and the new-image switch remain separate.

### R07 live publisher rotation

The isolated project's token 21 was brought into the normal seven-day
rotation window by changing only its test expiration in GitLab and
resealing that credential with the matching expiration in the cloned
database. The production identity synchronizer bound the exact project.
The rotation sweep verified that the only due candidate was project 5
on the resumed GitLab origin, then reported one scanned, one rotated,
zero failures.

GitLab confirmed token 21 revoked and token 22 active. PostgreSQL
retained the completed phase, service account 14 and the exact protected
branch commit. The service account, hook and branch counts remained
one each. Review intents, authorizations and usage remained 13, 11 and 17. This run used the temporary stage database credentials. The earlier
controlled PG17 worker-role qualification remains the restricted-role
evidence. The stage has only one signed self-managed runtime binding
(`42ece762…`), so switching to a second attested image is still open.

### U07 live self-managed setup without a model

Ran the standard worker on the isolated stage copy after rotation. It
activated project 5 as `v2_active`. The new workspace had no saved
review configuration. The authenticated wizard displayed Review
configuration required and exactly one Set up an AI provider link.
The link led to the workspace's provider settings. No dispatch was
pending and usage remained at 17 records. The stage Gateway remained
stopped, so this witness does not establish live catalogue discovery or
a compatible default in the new workspace. The page's Accounts link
and account table were verified in the previous authenticated browser
checks.

### Resumed Hetzner stage teardown

The isolated clone had no pending connection requests or nonterminal
publication before shutdown. Stopped the clone API, Web, worker, model
Gateway and the four temporary tunnel units. Verified the tunnel units
inactive and the three stage listeners closed.

Restored the original GitLab login callback and confirmed removal of
the dedicated manual OAuth test application. Revoked temporary OAuth
grants and rotated the synthetic login passwords. Restored the original
GitLab configuration byte for byte, ran reconfigure and checked that
Puma was running. Archived project 5 as evidence, revoked its final
publisher token and removed its temporary webhook. Preserved the
isolated database evidence for reproducibility.

This closes the resumed stage only. The remaining acceptance cases in
the matrix still require their respective live qualification.

### Second signed runtime baseline

[Main CI 52086619564](https://github.com/777genius/review-router-ai/actions/runs/52086619564)
completed for source `4ef691253b82423a544ce76fff98336cdf5ae349`.
The managed PG17 scenarios, DB contracts and private PG16-to-PG17
rehearsal passed.
[Runtime publication 52090314732](https://github.com/777genius/review-router-ai/actions/runs/52090314732)
published `sha256:d3da7e96f3d299d82cfc3a5a84ceb29e20e1b6322c531040db4461c978503247`.
The attestation check succeeded with the exact workflow, main ref,
source SHA and GitHub-hosted runner restriction.

Pulled the immutable digest on the dedicated Hetzner Debian guest and
matched the source and engine image labels to the producing commit.
The image's engine is `51ed28d64b880d492e6a2705f4501f8c32ab6c90`.
With networking disabled and no host mounts or provider credentials,
the sandbox probe returned `sandbox-ready` protocol version 1 and
verified the context-gateway entrypoint hash.

This establishes a second signed baseline for an isolated switch
rehearsal. It has not been bound to a self-managed project or exercised
by a GitLab pipeline. The branch pins the later recurrence fix
`aa1423e830663bd3798f7e9dfa704e2f84ccd8e1`. R01 requires a signed
runtime with that engine and real review revisions on both GitLab
targets.

The exact signed image also passed a protected publication origin probe
on the same isolated guest. The bundled CLI accepted the instance from
the synthetic control-plane session, revalidated before requesting the
publisher token, and used that token only at the verified self-managed
GitLab origin. A competing CI URL override received no requests. This
used an injected HTTP adapter inside the container with networking
disabled. No live project, credential, trusted binding or GitLab
pipeline was touched.

### R07 real GitLab protected-branch image switch

On the Hetzner GitLab CE 19.7 guest, reused private project 5 and a new
disposable branch with the production managed-branch and protection
adapters compiled from `1f64cf090`. The adapters were unchanged on the
branch under review. The only transport was the private GitLab guest
connection. The harness used a temporarily scoped service-account
credential and invoked the provider adapters directly.

1. Created and protected the rehearsal branch at
   `7330de4164aedfa0001fc96338fdb33cdb990b80` with signed image
   `42ece762…` and an isolated runner tag.
2. Updated it to signed image `d3da7e96…` at
   `9f44d0d1ddb2f7a9846eac43393d474995e700ec`. The harness discarded
   GitLab's real HTTP 201 commit response. The retry recovered the exact
   commit through the production reconciliation path, with no additional
   commit. Protection inspection succeeded.
3. Switched the branch back to `42ece762…` at
   `1f33472c810d2f048f643349d4b6feb4942d7dda`. Verified that protection
   and the runner tag remained, the file referred only to the old image,
   and the default branch head was unchanged.

The run observed exactly three accepted commits: fixture creation,
switch, and rollback. Removed the temporary protected branch and its
rule, revoked the rehearsal token, reverted the original service-account
role, and verified the project archived again with no webhook.
No merge request, managed dispatch or model call was requested. This
covers the live provider write and reconciliation. A complete run through
the worker lease, database transition and a funded post-switch pipeline
remains open. The focused local CLI and worker run passed 23 tests with
five environment-gated cases skipped.

### R07 worker restart with a persisted target

Extended the real PG17 worker test to recover the lost provider response
with a fresh sweep instance, an empty rollout allowlist and a different
default image. The worker inspected only the persisted target, retained
the sole accepted provider commit, moved the receipt to ready, cleared
the target and let the waiting request capture the new commit. Earlier
assertions in the same run verified that an active job, a publication
within its effect-reporting window and parallel capture block the claim.

The inventory contract replayed the schema and grants on a fresh local
PG17 instance. Both gated worker tests and the full inventory SQL
contract passed. The worker TypeScript check passed. The worker restart
used a controlled GitLab adapter, and the separate Hetzner rehearsal
exercised the real GitLab write. These runs do not establish the
combined production worker and live post-switch pipeline.

### Release integration preflight

Merged application upstream `9eb1b3eed` locally. The resulting tree
`cfa35ea823bd8ac3e7d0f9799a1bd179539dea8b` passed `pnpm check:fast`,
including 57 package typechecks and the architecture checks. The isolated
Action branch merged its upstream `28c75d0e` as `af7d27c4`. This
added only README changes to the tested candidate and retained the exact
engine pin as an ancestor.

Verified on GitHub that the exact engine pin was still local. The runtime
workflow requires that pin to be an ancestor of engine main, so the
authorized release sequence starts with the engine PR. If its merge
rewrites the commits, repin the resulting reviewed engine SHA before
application main CI. The latest successful published baseline remains
`d3da7e96…`. Both draft descriptions are prepared locally. No branches,
PRs, runtime tags or deployment changes were published in this preflight.

### R12 pending protected GitLab job fixture

Reused private project 5 on the isolated GitLab CE 19.7 guest. Created
MR !1 and submitted an API pipeline to a disposable protected branch
with old trusted image `42ece762…` at
`dc63feb56c4b0c4f877c5a7774256646b4d742ee`. GitLab created pipeline
38 and exactly one `reviewrouter:protected-review` job, id 36. The job
was pending with the isolated tag and no assigned runner. The fixture
used the managed CI input schema and an actual MR head.

Cancellation was asynchronous. Confirmed both the pipeline and the job
were canceled, with no runner assigned. Closed the MR, removed its
source branch and the protected test branch, revoked the temporary
service-account tokens, restored the account role and rearchived the
project. No webhook or model call was used. This qualifies a live
pending job fixture for the rollback rehearsal. The isolated application
rollback and this fixture ran separately, so R12 remains open.

### R12 rollback while a real protected job was queued

GitLab CE 19.7 project 5, MR !2, pipeline 39 and job 37 used protected
commit `3ac6c054878eae9870d98af7fe10035093a6ff0c` and trusted digest
`42ece762…`. GitLab reported the job pending without a runner before
starting the application rehearsal. The isolated PG17.10 replay then
ran `53dedd7ae → 6da8f4c02 → 53dedd7ae`. Each API and Web readiness
check returned 200, the worker started with its restricted role, and
the old trusted image reached sandbox-ready on the Debian runner VM.

The older build recovered one already accepted simulated note and wrote
one receipt. Returning to the newer build gave `already_completed`.
The real GitLab job was held by its isolated runner tag and did not
execute. It was later confirmed canceled, with no runner assigned. A
follow-up cleanup closed the MR, removed the two disposable branches,
revoked the cleanup token and restored the archived project and original
service-account role. The disposable PG container was removed.

This run overlapped the application rollback with a real queued GitLab
job. The publication harness still used a simulated provider effect on
the isolated database. The queued job never exchanged its identity with
the rolled-back API or published through it.

### U07 action for an existing policy that needs repair

Found that GitLab setup and dashboard readiness collapsed
`resave_required` into missing configuration. The wizard could then
offer to add a provider even though the workspace had already selected
one. Both projections now preserve the resolver outcome and use shared
repair copy. The wizard leads to the project's settings. A genuinely
missing configuration still leads to workspace provider setup.

The wizard, dashboard projection and shared presentation suites passed
77 cases. Web and GitLab integration typechecks passed. The combined
live browser transitions on both SCMs remain open.

### U07 adjacent workspace configuration isolation on PostgreSQL

On a disposable migrated local PG17 database, saved a Gateway default
for the GitLab workspace and verified that the GitHub repository still
needed a selection. Saved a different model and binding in the GitHub
workspace, then reloaded both repositories with the production policy
reader. The GitLab policy was byte-equivalent in the returned values,
including its revision token. Trying to select the adjacent workspace's
profile was refused and neither version changed. This was a storage and
application contract check. The browser and live Gateway were outside
this run. Nine storage tests and the review-config typecheck passed.

### PostgreSQL CI migration frontier

The inherited-policy and compare-and-swap gate still expected 208
migrations through `000198_gitlab_revoked_publication_reconcile`.
Updated the pinned test inventory to 217 migrations, including the SCM
instance, branch recovery and project transfer changes. The CI command's
inherited-policy scenario passed on disposable PostgreSQL 17.10 on
Hetzner, including the legacy backfill, scoped binding rejection and
versioned policy saves. The separate write-authority scenario remains
behind its own environment gate. Removed the temporary container and
test overlay after the run. The local replay was abandoned after the
test disk ran out of space and its scratch database was removed.

### Hetzner build with the U07 readiness fix

Built application tree `b49830239486d37d2d01de42bdf1d3e3282e6984`
in a separate Hetzner directory, overlaying the committed source changes
on the previously qualified `1f64cf090` baseline. Root dependencies
and the lockfile matched. All 57 package build tasks succeeded. The
production Web artifact started on loopback and returned a successful
`/api/health` response. The smoke process exited after the check.
The preserved PostgreSQL stage was idle and its previous test OAuth app
was revoked. This verifies the new build and unauthenticated startup;
the authenticated browser cases remain open.

### U07 GitLab wizard browser actions

In Chromium, ran the current wizard against controlled responses on both
the hosted and self-managed install paths. The five cases on each path
were missing configuration, incompatible provider, existing policy
requiring repair, unavailable selected account and a ready model.
Asserted a single scoped action where appropriate and followed its
link. The ready model offered no additional provider action.

Without leaving the mounted wizard, changed the controlled repair status
to ready and clicked Check review status. The repair action disappeared.
For a user without workspace management rights, an unavailable account
showed the administrator instruction instead of a settings link. The
repair view fit at 390 CSS px with no horizontal overflow. This exercise
uses the actual browser component, a fixture API and the snapshot CSS,
so GitHub, live OAuth and Gateway-backed model transitions remain open.

### U07 GitHub provider choice after workflow installation

When a GitHub workflow is already installed and no model is selected,
the provider line is the available action. The progress step now points
to it and omits the locked Enable review action and premature credential
instruction. For a selected provider with missing credentials, the
credential action remains available. The provider progress suite passed
43 cases.

Built `edf968d8b` on Hetzner with all 57 tasks passing. Chromium
exercised the actual production-build preview route on loopback. With
no default, there was exactly one provider chooser in the setup panel
and it opened the provider dialog. With an existing provider, the card
showed the selected model and Add secret opened its credential dialog.
The mobile setup panel fit the viewport. The fixture route uses a local
catalogue, with no real GitHub authorization or account mutation. The
preview process was stopped after the run.

### Retained Gateway restart check

The isolated Gateway database container is retained and publishes the
management port over loopback. Both retained Node containers use a
sleep command as their container entrypoint. Starting this wrapper
does not bring up the Gateway listener. The management catalogue probe
returned a transport failure, and a probe inside the shared namespace
confirmed connection refused at the configured service port. The
temporary wrapper was stopped again.

A new live catalogue run requires the original Gateway service launch
configuration or a freshly provisioned isolated Gateway. The transport
result does not determine the state of the previously authorized Codex
account. No account credential or inference request was sent.

### Retained Gateway catalogue restored

Found the original R09 service configuration and proxy in the stopped
test container. Verified the configuration still pointed at the
isolated Gateway database, its dedicated authority directory and the
matching management role. Started the real service and proxy in the
original namespace. The service reported ready and the management
client returned one Codex OAuth profile with one model.

The exact owner allowed by the test management bearer returned one
active and six quarantined connections for that profile. A separate
read outside that owner's scope returned HTTP 403. These are live
Gateway inventory results and do not establish provider token
redemption, browser binding or inference. Sent no inference request.
Stopped the service processes and the temporary wrapper after the check.

### U07 live Gateway loss and binding isolation

Ran the production model-account reader against the retained test
PostgreSQL database with read-only sessions. The old Basic workspace had
a saved Gateway policy and active local binding. The adjacent rotation
workspace had neither. Looking up the Basic binding in the adjacent
workspace was denied before any Gateway request. Reading it in the
authorized workspace attempted one real Gateway read, returned
unavailable and left the selected model unready without a fallback.

The earlier catalogue recovery was verified, but a later restart of the
same Gateway service returned startup_denied during native startup.
The readback was run with that Gateway offline. No policy, binding,
native authority or account state was changed, and no inference was
requested. The live account-selection and review paths still require
a healthy Gateway run.

### U07 live selected-model readiness

Recovered the original isolated Gateway by letting the supervised
service become ready before starting its loopback proxy. The protected
launcher used its existing evidence and configuration; no authority
journal or credentials were reset. Ran the production account and
policy readers with read-only connections to the retained PG17 stage.

The saved workspace default for r09/basic resolved to its exact active
account and a fresh live Gateway model snapshot. The production
readiness rule returned available. The adjacent workspace still had
no model selection. Trying the same binding there returned denied
before any Gateway request. In the authorized scope, the account was
read on both sides of model discovery.

Sent no inference request. The service shut down through its original
supervisor, the native authority reported retired and the test wrapper
was stopped. This establishes live backend readiness and isolation; it
does not exercise an authenticated browser policy change or paid review.

### Live diagnostic with separated Gateway roles

The first bounded diagnostic reached account authorization and then
received access denied before requesting inference. On the live Gateway,
the preparation role returned HTTP 403 for the account read. The scoped
consumer-control role could read the same exact account and the native
catalogue. The native API probe now uses consumer-control readback and
retains the existing run-control credential solely to prepare execution.
The legacy path retains its existing configuration.

Replayed the production private API route and Web diagnostic client
on Hetzner with the corrected source and a disposable copy of the test
database. The signed application request passed binding validation. One
bounded live Codex request streamed, validated and closed successfully
in 2524 ms. No SCM data was sent. The disposable database and staged
source overlay were removed. The Gateway authority was retired and the
test container stopped. The API suite passed 12 tests and typecheck.

This proves the saved test account can still answer through Gateway.
It does not substitute for a real GitHub PR or GitLab MR review.

### Stage build with corrected diagnostic authority

Built application commit 498b5b12d on Hetzner. All 57 package build
tasks passed. The isolated PostgreSQL 17.10 smoke replayed every
migration and the deployment inventory grants. The API and Web
returned 200 from their private readiness endpoints. The worker
completed one cycle using the restricted worker login. The three
roles ran in the disposable database network namespace without
external connectivity. Removed the database and application containers
after the checks. This is build and startup evidence only.

### U07 authenticated browser on the resumed Hetzner stage

Started build 498b5b12d against a separate stage database copied from
the retained evidence. The baseline had 13 intents, 11 authorizations
and 17 usage rows. Chromium followed the real temporary GitLab OAuth
login and returned to the signed-in repositories page. The existing
Basic workspace displayed its saved Codex model. The adjacent rotation
workspace displayed No providers yet and did not show that model.

The Accounts navigation preserved the workspace, but an active row was
not verified on that screen in this run. No model was changed and no
review was submitted. The live Gateway was stopped after the read. The
temporary Web and GitLab entry points have bounded service lifetimes and
an armed timer to restore the original OAuth callback and GitLab URL.

### U08 repository override in the authenticated GitLab browser

Enabled dashboard writes in the stage copy only. Signed in through the
isolated GitLab provider, opened the reviewer editor for `r09/basic`,
changed the inherited review depth from Low to Medium, and saved.
Chromium reloaded the page and reopened the repository editor with
Medium selected. PostgreSQL recorded a new repository version with
Medium and preserved the workspace version with Low. The intent,
authorization, and usage counts stayed at 13, 11, and 17.

This verifies the repository override path in the self-managed browser.
GitHub, GitLab.com, and a live multi-reviewer run still require their
own verification.

Stopped the temporary public endpoints and restored the GitLab URL
and OAuth callback. The database clone is retained as test evidence.

### Qualification after synchronizing the candidate with main

Merged application main `fe85e4abf` into the local candidate at
`d015f927e`. Web typecheck and six targeted suites passed
(490 tests passed, one skipped). The suites covered the reviewer editor,
provider setup, Gateway execution limits and persisted execution
evidence, plus the risk-banner changes from main.

The temporary Web and tunnel units were no longer active. The dedicated
runner guest rejected the local SSH connection at port 38542. The
runner needs to be brought up and checked against the isolated GitLab
project before scheduling another live pipeline.

### Runner recovery preflight

Both dedicated Hetzner guests booted and accepted SSH. The older
`gl-runner` container was stopped and pointed to an expired temporary
origin. Its GitLab registration (runner 1, project 1) was inactive.
The R09 guest retained separate stopped Docker runner containers
`r09-basic` and `r09-sibling`. The GitLab database had no pending or
running jobs during inspection. Both inspected guests were stopped
afterward. A live run needs the matching project runner and a reachable
isolated GitLab origin.

The next runner recovery probe located the retained Basic runner config
at `/srv/r09-basic` inside the R09 guest. The GitLab guest also booted
and its stopped GitLab container could be started. The existing QEMU
forward to guest port 80 timed out. The container actually publishes to
guest loopback port 8080, where the HTTP response advanced from 502 to
404 on the health path as services started. Verify the real sign-in
route over the guest connection and use a private forward to port 8080
before enabling the runner. The bounded probes stopped both guests.

Verified the GitLab sign-in route on Hetzner over a loopback SSH
forward to guest port 8080. It returned HTTP 200 after GitLab startup.
The forwarding process and guest were stopped after the probe.

With GitLab and R09 running together, the host-side SSH forward again
returned HTTP 200. The R09 guest could not reach that host loopback
listener through its default QEMU gateway (HTTP 000). The probe stopped
before reading or verifying the registration token, and stopped both
guests. The next transport needs an explicit guest forward limited to
the existing allowed host alias and the single test listener.

The loopback-only SSH forward into the GitLab guest and reverse SSH
forward into the R09 guest worked together. R09 received HTTP 200 from
the GitLab sign-in route. GitLab Runner 19.7 verified the retained
Basic runner registration using a temporary config with that route.
The original config was unchanged. The probe started no job polling
or pipeline and stopped both guests and both forwards afterward.

A read-only runner inventory confirmed that the verified
`/srv/r09-basic` registration is runner 3, the previous Basic lane.
The sibling config is runner 4. The funded managed jobs used runner 5,
a protected, project-2-only registration that accepts untagged jobs.
Runner 5 is absent from the preserved R09 guest configs. Reuse the
project and recover its managed registration or create an equivalent
scoped replacement before dispatching a managed job.

Recovered the location of the original managed runner on the isolated
Debian guest. Container `r09-managed-runner` is stopped, and
`/srv/rr-r09-managed-runner/config.toml` identifies Docker runner 5.
The other container on that guest is runner 2 for a different project.
No registration was changed. The guest was stopped after inspection.

GitLab confirmed the original managed runner 5 on the Debian guest
over the private forward. The database showed it locked to project 2,
protected-ref-only, configured for untagged jobs and paused. Verification
used a scratch config and did not start job polling. Both guests and
forwards were stopped.

The source and cloned stage inventories both retain 13 protected
review configs and the same two enabled temporary GitLab origins.
Neither registered hostname resolves on Hetzner anymore. The private
runner route proves connectivity but cannot stand in for either bound
OIDC issuer. A new live managed pipeline requires registering the
temporary instance at its new reachable origin through the product and
provisioning a protected branch for that registration. The frozen
evidence retains its original origins and was not edited.

A fresh bounded HTTPS tunnel to the isolated GitLab passed the OIDC
discovery probe. The returned issuer matched the new origin exactly and
its JWKS URL used that same origin. The original GitLab configuration
was restored and compared byte-for-byte, then the guest and tunnel
were stopped. No ReviewRouter registration or pipeline was created.

A paired temporary Web and GitLab deployment verified the first OAuth
step on the cloned stage. Auth.js accepted the CSRF-protected sign-in
request and generated the authorize URL on the exact issuer returned
by discovery. The test stopped at the authorization redirect, before
consent or registration. The GitLab config was restored, verified and
synced to disk before shutdown.

The browser signed in as the isolated GitLab user on the new issuer
and returned to ReviewRouter. It verified the callback shown on the
manual OAuth setup screen against the test application configured in
GitLab. GitLab CE 19.7 required the application's organization ID.
After assigning the test login application's organization, the browser
reached the setup consent step. The harness stopped before consent;
the new issuer had no persisted grant. Teardown restored the login
callback and guest config and removed the temporary test app.

A repeat browser run verified login and the new setup callback again,
then timed out before the manual application save was confirmed. The
next probe captures the form result code instead of relying on the
success notice. The guest configuration was restored after the run.

A later rehearsal stopped at public OIDC discovery before Web or the
registration form. It restored the guest configuration and stopped the
tunnel. The two local instance registration suites passed all 25 tests.
The stage harness now records the HTTP status when discovery fails.

The warmed stage got through discovery and browser login. The manual
application form returned `gitlab_instance_limit`: that clone already
contained three GitLab instances for the test user. Created a new
disposable PostgreSQL clone, `rr_scm_e2e_fresh_issuer`, from the earlier
stage snapshot. It has two instances and retains the 13 review intents.
No prior instance was deleted and the temporary GitLab settings were
restored.

The fresh-clone retry stopped before GitLab configuration or Web startup
because Cloudflare Quick Tunnel allocation was rate-limited. A separate
allocation probe reported the rate limit without allocating an origin.
Stopped the guest. The fresh clone remains available for a later
registration run with a reachable HTTPS origin.

No named tunnel or dedicated staging GitLab service was present on the
Hetzner host. Independently integrated engine main `6ba25b76` into the
local recurrence branch at `f6212068`, rebuilt the Action and T0 bundles,
and ran the three changed-path suites: 236 passed and one skipped. The
signed runtime still requires the reviewed upstream engine pin.

The integrated engine candidate `f6212068` compiled and loaded the
GitLab managed entrypoint using the release Dockerfile build flags.
Context Gateway release metadata verification and all 33 application
release-gate tests passed. The workflow still requires the selected
engine revision on upstream main before publishing and signing.

Direct temporary HTTPS on Hetzner worked for two dedicated test
hostnames using Caddy and publicly trusted certificates. The fresh
clone passed discovery and browser login. Its registration form
returned `gitlab_instance_unreachable`. The GitLab address resolves
to the same worker public IP included in the application's outbound
deny list. The next ingress must present a distinct reachable address
while keeping that protection. Caddy, the guest, and the temporary
applications were removed or stopped, and the GitLab config restored.

The full engine Jest run with isolated Git configuration passed 4,768
tests, skipped 40, and failed 13 in five suites. The failures were in
hosted pool failover, Account Gateway process lifecycle, native OCR
publication, Skills diagnostics, and the ground-truth E2E suite.
The separate Git-fixture rerun passed 180 tests in two suites.

Replayed all five suites with local failures from an exact archive of
engine `f6212068` on Hetzner Linux with Node 26.11.1. Hosted pool failover,
Account Gateway lifecycle, native OCR publication and Skills diagnostics
passed all 61 tests. The ground-truth suite initially lacked Docker
access. After using the host's existing operator Docker access and
local PostgreSQL 17 image, the suite passed. These checks cover the
local failures on the release host platform. Live SCM qualification
remains open. No second accessible HTTPS ingress host was found among
the checked worker aliases.

The full Hetzner run reported 4,778 passing tests, 34 skipped and nine
failures in three suites. The archive lacked the Git index required by
the reusable-workflow and committed-entrypoint tests. The OpenRouter
fixtures hit a shared temporary rate-limit directory with different
ownership. Installed the exact shallow Git metadata, restored the
candidate's generated bundles after the preceding run and isolated
temporary state. All 63 tests in those three suites then passed.
This is split-run evidence. Live SCM and signing gates remain open.

The full exact checkout passed on Hetzner Linux with Node 26.11.1,
private temporary state and the local PostgreSQL 17 test fixture.
Jest reported 278 suites passed, nine skipped, 4,787 tests passed and
34 skipped. Cloudflare still did not allocate a temporary origin for
the fresh-clone SCM run, which stopped before applying configuration.

The reusable private GitHub fixture 1255760274 is reachable and has only
its default branch, zero open PRs and zero workflows. A separate fresh
PG17 container on Hetzner passed the scheduling-pause persistence,
server action and control suites (35 tests). The checks did not dispatch
a GitHub workflow. A scoped App installation and temporary API are still
needed for the live workspace pause and combined pause scenarios.

Read-only GitHub App authentication confirmed that the available
`reviewrouter-local-777genius` app has two installations with all
repositories selected. Its webhook cannot be redirected to the
isolated fixture without affecting other repositories. The previously
scoped app was deleted during teardown, and the alternate test slug
was not visible to the current GitHub API credentials. No app or
installation was modified.

Prepared a private single-fixture GitHub App manifest and a separate
PostgreSQL clone for the next GitHub run. Direct HTTPS validation
passed on both dedicated Web and API hostnames. Brave could not open
the manifest form because its task-group extension was unavailable.
The local form awaits manual confirmation. The existing broad-scope
GitHub App was not modified.

The GitHub-isolated candidate API served health over the dedicated
HTTPS hostname on Hetzner. The temporary proxy exposed only health
and returned 404 for the webhook route. Standalone Node could not
load an extensionless workspace import from the compiled entrypoint;
the source entrypoint with the existing tsx loader passed. The API
and proxy were stopped. GitHub App confirmation remains pending.

The compiled API starts on Hetzner when invoked with the deployment
command's `--conditions=production` flag. The earlier direct Node probe
omitted this flag. The stage branch was also synchronized with main,
combining the upstream analytics component with the flex footer layout.
Web typecheck passed.

After the application main merge, `pnpm check:fast` passed and the
focused dashboard tabs, provider list and pause suites passed all
38 tests. The GitHub App manifest still awaits confirmation.

The configured ngrok account served a plain HTTPS preflight after
updating a disposable copy of the local agent. The Hetzner host
rejected workstation SSH forwarding under its existing policy.
An approved direct HTTPS reverse proxy returned HTTP 200 through
ngrok, but the OIDC discovery body did not verify the selected issuer.
Both routes were stopped and the isolated GitLab configuration was
restored. Neither route changed the ReviewRouter denied CIDRs.

The corrected ngrok-to-Hetzner proxy preserved the GitLab issuer host.
Public discovery returned the exact allocated HTTPS issuer and a JWKS
URL under it without changing the ReviewRouter egress deny list.
The paired Web hostname then returned a TLS error before the OAuth
form could run. The probe stopped both proxies and restored the
original GitLab configuration.

The separated HTTPS stage passed Web TLS and GitLab OIDC discovery.
Chromium signed in through GitLab and the manual registration form
returned `saved`. The browser harness stopped before it could confirm
the final screen, but PostgreSQL readback on the fresh clone showed one
new ngrok-origin instance and an active `api` grant with an instance
app and stored token. The test credential was revoked when its
temporary app was removed. GitLab configuration was restored.
Prepared another separate clone for combining registration, project
setup and a protected pipeline in one staged run.

A second isolated registration returned `saved` and persisted an active
API grant. The browser timed out waiting for a GitLab consent page after
submitting the setup action. No review intent was added. A new clone was
prepared to open project setup directly after the saved registration
using the active grant. All temporary GitLab settings were restored.

A fresh project-route probe established that saving the application
alone leaves no API grant for the new issuer. The direct project page
did not load the fixture. Earlier active grants appeared only after
submitting setup authorization, despite the browser missing the
intermediate redirect. The next browser check accepts either the
consent page or the successful callback before opening project setup.
The stage was restored after this probe.

The combined registration and setup attempt reached GitLab
`/oauth/authorize` after application save. The consent control did
not become actionable within the test window. Database readback
confirmed the new instance and no grant for its exact origin. The
next browser probe distinguishes a consent control, sign-in prompt,
ngrok interstitial and OAuth validation error. The start-state clone
was prepared and the previous stage restored.

The consent probe found one GitLab authorization control, with no
interstitial, sign-in prompt or OAuth error text. Playwright timed out
waiting for pointer actionability. The next probe checks the enabled
POST control and submits via its native form action, as in the earlier
consent witness. The test guest was restored and stopped.

In one browser run, saved the app on the current issuer, submitted
the enabled native GitLab consent form, observed the connected
callback and opened the enabled protected setup for project 2
(`r09/basic`). Database readback confirmed an active API grant and
13 intents, unchanged from the baseline. No setup write or pipeline
was submitted. Restored GitLab and prepared a separate install clone.

With the compiled API healthy, submitted the real protected setup POST
for project 2 on a disposable GitLab VM snapshot. GitLab installation
returned HTTP 409 `gitlab_project_variable_conflict`. The fixture
already had ReviewRouter API URL and OIDC audience project variables
from the former stage. The installer preserved the existing settings.
The guest snapshot was discarded. Prepared a new database clone and
a snapshot-only fixture reset for those two known keys before retry.

The fresh registration and protected setup passed in the same
browser run after clearing the two old stage variables in the QEMU
snapshot only. The install POST returned HTTP 200
`protected_setup_ready` and GitLab had recreated both variables.
PostgreSQL recorded project 2 provisioning `completed`, webhook
verified and managed branch `ready` at
`55041e4a4d7c20039ca036875a89589079c03ad6`, using the earlier signed
runtime `sha256:42ece7622811281b07bb7541597acf7a9c4b43879664f26ca502ecc31b91272b`.
The baseline 13 review intents were unchanged. The GitLab guest
snapshot was discarded after readback. This qualifies live protected
installation with the baseline image. It did not execute a pipeline
or qualify the recurrence-fix image.

Protected setup succeeded again and the compiled worker completed one
cycle. No mutation authority was created. The inherited stage config
had direct initialization enabled but omitted Account Gateway Relay
and API run control. The worker only builds the GitLab activation
sweep when Relay is enabled. Prepared a fresh clone and explicit
settings for the next activation run. GitLab was restored.

The enabled stage initially failed API startup before installation.
A separate startup probe identified the required GitHub composition
inputs, OIDC audience, projection policy and both Gateway policies.
Reused the existing inert GitHub key and the earlier isolated Gateway
policies. The compiled API then listened with Relay and run control
enabled on the fresh clone. No live GitHub credentials were used.
The GitLab stage was restored without dispatch.

The paired API and worker rehearsal again passed protected setup.
The worker reported one cycle but no authority row. The worker feature
is gated separately by `REVIEW_ROUTER_REVIEW_V2_WORKER_ENABLED`, omitted
from the inherited launch configuration. Prepared a new clone and
explicitly enabled the worker feature in the next launcher. The
previous snapshot and temporary endpoints were stopped.

The worker with Review V2 enabled still needed the independent
protected GitLab gate. On the retained isolated clone, the compiled
worker with that gate enabled completed a cycle and bound project 2
to the fresh issuer identity. Activation then reported a failure
after the issuer had been retired. No authority was created. Prepared
a fresh clone and the paired API and worker settings for a live retry.

With live GitLab, the paired API and protected worker completed
OAuth registration, webhook verification and protected setup on the
disposable snapshot. The compiled worker then created
`hosted_reviewrouter_app | v2_active | epoch 1` for project 2 on the
new issuer. The probe ended after the database readback and shut down
the snapshot. No review pipeline or model request was sent.

The dedicated Debian runner could not reach the host's direct API
address (HTTP 000). The same runner got HTTP 200 through the separate
ngrok ingress to the isolated HTTPS fixture. The gateway and guest
were stopped. A database readback confirmed the newly activated
workspace had zero active account bindings and its issuer-specific
actor owned no provider account. A funded run needs a scoped binding
from the existing test account or a fresh test enrollment.

The old one-time grant page was scoped to the earlier R01 donor
workspace, which is absent from the current clone. The only active
Codex connection in this clone is owned by the earlier Basic
workspace, with one active binding there. It is not owned by the
new issuer actor. No binding or custody was changed. A new live run
must obtain an authorized scoped grant from that owner or enroll a
test account in the new workspace.

The public ingress routed GitLab and its ReviewRouter webhook separately.
On the disposable VM snapshot, project 2 activated and actual MR !3 at
`8faa9a7879f5e82e70bc0f62f0a2f11a9aeef6b5` generated one
`lifecycle_changed` intent. The one-shot worker ended before its 15-second
dispatch deadline, so it was still pending and admission unevaluated.
Authorization and usage stayed at 11 and 17. No new API pipeline was
observed. The snapshot was discarded. Prepared a fresh clone and a
bounded multi-cycle worker check to observe admission after the deadline.

The worker processed the delayed live MR !3 request at
`822a7c2fbaedd9bc3c82ed9d2435160a76582f8b`. It dispatched protected
pipeline 40 and captured protected config commit
`214c476d0de9d675cd056ebdabbc22da705675c2`. PostgreSQL tied source run
and submitted pipeline 40 to the same request
`review-request-a216ea8d7bf2359947203edd4ee7b33e6983b81c9cad08efb7944975f0583d4b`.
The request was awaiting authorization and the job was pending. The
runner was still paused and authorization and usage counts remained
11 and 17. Discarded the snapshot. Prepared a fresh clone and a runner
launcher scoped to project 2 to observe the job's authorization path.

Runner 5 accepted protected pipeline 40, job 38, for a new snapshot MR
!3 at `982e3f461d9ae69f25d9ae05839ad44632dea160`. The GitLab job moved
from running to `script_failure`. The request stayed awaiting
authorization, with no authorization ID. Authorization and usage
counts stayed at 11 and 17. Both snapshots were discarded. Prepared
a fresh clone and a test that classifies the job trace before shutdown
without printing raw trace lines or credentials.

The trace rehearsal submitted a second exact-head request for MR !3
at `89aeca21ed42f39d284e5e83a51cea592bd910e7` and captured pipeline 40.
The supervisor stopped both guests before the trace was collected.
The database still showed awaiting authorization, no authorization
ID and 17 usage rows. The next launcher reads the pipeline ID
immediately after dispatch and polls its jobs before any further
worker cycles. Prepared a new isolated clone for that run.

The shortened runner probe captured the job trace before shutdown.
Runner 5 executed job 38, which ended `script_failure`. The trace
contained repository checkout, the protected MR fetch command and
the review command, with no matched OIDC, TLS, DNS, ngrok or Git
failure indicator. The authorization and usage counts stayed 11 and 17. The next probe extracts only known CLI error codes and exact
command markers. It does not print trace lines or credentials.

The repeat job trace had no recognized safe CLI error code. Exact
command markers did not match, so the earlier substring checks do
not prove that the review CLI executed. The job still failed and
authorization and usage were unchanged. The next run records GitLab
trace section boundaries and approved execution-failure categories
in addition to the command markers. The snapshots were stopped.

The GitLab trace confirms job 38 reached `step_script` and echoed
both the protected fetch and review commands. It then entered failure
artifact handling. No allowed CLI error code was emitted in the trace,
and authorization and usage did not change. The next diagnostic records
only the HTTP status at the session-exchange and review-authorize routes
and the numeric job exit status. Snapshot resources were stopped.

On the live protected job at head
`b079892cf89acabe97c4011f61d8e3a7e32b613b`, the scoped HTTPS proxy
observed session exchange HTTP 200 and review-run authorization HTTP 403. PostgreSQL recorded one admitted changed line, no authorization
ID and no added usage. The job exited 1. This verifies transport and
protected session exchange without a model binding. The authorization
endpoint deliberately returns a generic refusal. The next probe
reads the service's existing safe denial category from its local log.

The repeat protected job again exchanged its session (HTTP 200) and
received HTTP 403 for review authorization. The existing denial hook
did not emit a reason, so the check has not established where the
authorize handler refused the request. Prepared a disposable API loader
probe that captures only an allowlisted error code at the route catch
site, with the HTTP response and deployed files unchanged.

The isolated authorize-route probe classified the live failure as
`gitlab_review_authorization_denied`. In the authorize service that
code follows a non-authorized outcome from the run-authority use case.
The existing optional logger did not surface its enum. Prepared a
probe at that exact enum emission point. Session exchange was HTTP
200 and no authorization or usage row was added.

The live protected authorization denial enum was
`admission_facts_changed`. The exact request passed changed-line
admission, but its workspace had zero active review configurations
and zero active account bindings. Runtime snapshot capture refuses
a missing workspace configuration. No model usage was added. The
next funded acceptance run needs an authorized test binding and a
saved reviewer in this new issuer workspace.

Restarted the isolated native Gateway for enrollment preflight. Its
supervisor emitted the documented `ready` marker. A generic HTTP
health probe found no supported path, so this is process readiness
only. Stopped the supervisor container. The existing model custody
was not modified and no device enrollment was initiated.

### Published runtime for the GitLab recurrence rerun

Application main `78fe7d77981263a52cfcead138c95bdfbd8ad33c` pairs
public Action v1.0.252 with engine source
`6ba25b76361e430310b9783e803da926f69e2999`. The official
[GitLab Runtime Image run](https://github.com/777genius/review-router-ai/actions/runs/52248704449)
published immutable image digest
`sha256:44a38b8c5fcb7e08ae9ba9b3cb4eb5b165f787cf392f8ef09e0a59126b6e3014`.
The run verified its attestation and anonymous pull. A separate
`gh attestation verify` also succeeded with the repository, signer
workflow and source SHA pinned. This provides an official runtime for the
upstream open-thread fix. The engine is missing the local
`51fddecb` change that matches verified repeated findings across stale
positions. That revision still needs a published artifact to qualify
the broader recurrence fix.

On the disposable Hetzner Debian snapshot, the immutable image's
application and engine labels matched the producer commits. The
context-gateway entrypoint matched its release digest. The networkless
engine process, launched with the production sandbox directory layout
and unprivileged UID, returned `sandbox-ready` version 1. The snapshot
was stopped after the probe.

The fresh-issuer OAuth retry reached GitLab's sign-in URL and timed
out waiting for browser navigation. No Codex device request was
started. The disposable services stopped after that attempt.

After checking the database clone before launch, Chromium completed the
real GitLab login, personal OAuth application setup and project 2
installation. The install endpoint returned HTTP 200 with
`protected_setup_ready`, and the new namespace workspace was present
in PostgreSQL. The Accounts route returned HTTP 200. The run did not
find the expected Add account control and did not initiate device
sign-in. The launcher had omitted the personal-account-sharing flag
from this temporary Web instance. The probe now enables it only on
the disposable stage and records which connection controls render.

With personal-account sharing enabled, Chromium repeated the protected
setup and opened the Add account dialog in the new GitLab workspace.
The dialog displayed OpenAI Codex. The initial browser probe timed out
on the legacy sign-in control. The next probe targets the current
connection form and selects its device method when the choice is
available. No device authorization was issued by the first probe.

The active Codex form accepted one native connection operation. Its
database receipt selected `browser`, which explains the absent device
challenge. The check now selects the device option through the form and
asserts the displayed method before submitting. No model calls or
additional device operations were recorded.

Chromium selected the Codex device option and displayed the provider's
one-time verification challenge. ReviewRouter recorded a single
`connect` operation in `submitted` phase with the `device_code`
method. PostgreSQL also confirmed completed project provisioning, a
ready protected branch and owner access in the same workspace. The
code is not included in this record. Device confirmation and live
inference are pending.

The browser kept polling for 260 seconds. It did not receive completion,
and the operation was still submitted with no result account. No review
was triggered in this workspace. Verified the GitLab and Debian snapshot
units inactive, the Gateway container exited, and both temporary public
ingress processes stopped.

### Continuous protected-review rehearsal

The current ngrok session issued different HTTPS addresses on two
consecutive starts. Re-requesting the prior address returned
`ERR_NGROK_313`. The next rehearsal keeps one endpoint, VM snapshot and
database for sign-in, reviewer setup and protected dispatch. It checks
an active workspace account binding and a saved workspace review
configuration before creating the disposable MR. The launcher is
local scratch and its shell and browser JavaScript passed syntax checks.

Merged application main `78fe7d77981263a52cfcead138c95bdfbd8ad33c`.
The public Action CI pairing follows main at `6ba25b76`. The local
GitLab engine pin now names `f621206873cf5500f71e9de8a1646468f93c2615`,
the Linux-tested revision that includes main and the stale-position
recurrence change. This pin is for the local qualification candidate.
It still requires the published upstream engine and an attested image
before release. The strict Web architecture check passed with zero
boundary findings.

The merged candidate passed `pnpm check:fast`, including all 57
package typechecks. The continuous Hetzner run completed protected
installation and displayed a fresh Codex device challenge. The funded
runner is gated on completion of that connection and reviewer setup.

The continuous run ended after the 15-minute device confirmation window.
Its Codex operation reached `unknown` with no result account. Review
authorization and usage remained at the template counts of 11 and 17.
The GitLab and Debian snapshot units were inactive, the Gateway container
had exited, and both public ingress processes were stopped. No funded
review was dispatched. A fresh device confirmation is needed to resume
the funded self-managed run.

### Confirmed Codex and workspace reviewer on the replacement Gateway

The retained Gateway refused startup and its authority evidence was
preserved. A separate Gateway with fresh kernel and native databases,
a separate authority directory and the test CA bundle reported ready.
The user completed the Codex device challenge. The personal connect
operation became `applied`, with one active source and a personal
binding. The service retired gracefully after the run.

The same test user signed in on a fresh GitLab ingress and reused the
confirmed Codex account. The disposable database clone retired only
the prior test issuer registration to stay within the normal
three-instance limit. The authenticated browser added the account to
the intended workspace through the Accounts access dialog and saved
OpenAI Codex as the workspace default. The exact test workspace
contained one active binding, one active review configuration and one
provider profile. The browser's expectation that the dialog disappear
timed out after the save had persisted. The runner launcher now checks
the persisted configuration version with its Gateway binding before
dispatch. This checkpoint recorded no new run authorization or usage.

The next run confirmed the schema-4 workspace policy persisted with
the selected profile, active Gateway binding and model `gpt-5.6-sol`.
In the following protected dispatch, self-managed project 2 MR !3 at
`ba62a6275e9a414ad65500b63ad5ad62b064df5d` produced pipeline 40 and
job 38 on dedicated runner 5. The job entered the review script and
exchanged its protected session with HTTP 200. Review authorization
returned HTTP 403. The request recorded three admitted changed lines
and no authorization ID. There were no usage calls or publication
attempts for that workspace. The pipeline result was `script_failure`.

A read-only capture on the retained initial candidate DB loaded the
live native catalog from the replacement Gateway, observed its relay
policy and captured the saved runtime configuration. The probe did
not authorize a review or call the model. Capture in isolation does
not establish that the live authorization transaction can commit.

The instrumented replay identified `provider_vote_lane_unavailable`.
The staging launcher had loaded the baseline vote lanes but omitted
the approved OCR lane from `votes.env`. Loading that file gave
protected session exchange HTTP 200, authorization HTTP 201, runtime
configuration HTTP 200 and GitLab metadata HTTP 200. Project 2
MR !3 at `ac8456429bd52a9a8af5c8c4e805c8927d2d6eb1` ran as job 38 on
runner 5. Its engine still failed before creating an execution or
Gateway allocation. There were zero usage calls and publication
attempts in the workspace.

The signed engine uses `/api/action/v2/*` for the review execution and
publication flow. Both temporary proxy layers sent those paths to the
wrong upstream. The temporary launcher now routes the paths to the
ReviewRouter API. A superseded diagnostic was stopped before MR
dispatch, and teardown was verified before starting the corrected run.

### Live publication receipt with a partial review

With the corrected Action v2 ingress, project 2 MR !3 at head
`0ce9ff35891e27b2f1e745ce115a4d50983f6ecd` ran as pipeline 40 job 38
on dedicated runner 5. Its protected session returned HTTP 200 and
authorization returned HTTP 201. The runner created generation 1,
finalized a review artifact in `partial` state and requested
publication. The worker delivered the publication, and the GitLab
database independently confirmed service account 15 posted discussion
note 54 on MR !3. The publication receipt records
`gitlab-discussion:1d66350dc9d35b0eb0b1810e457b1f647a8a7786:54`
with terminal outcome `succeeded`.

The model responses route returned HTTP 400. The companion dispatch
record is `effect_unknown` with a forwarding timestamp and no usage
receipt. ReviewRouter and Gateway showed no usage for this run. The
runner correctly reported `gitlab_review_managed_partial_completed`
and job 38 failed. No model retry was submitted after the unknown
effect. This qualifies live partial publication and does not qualify
complete model-backed review. Both temporary VMs and the HTTPS
ingress were stopped, and the replacement Gateway retired gracefully.

### Model request contract check

Read-only inspection confirmed that the retained model dispatch has
`effect_unknown` and a forwarding timestamp, with no terminal receipt.
The supported model-dispatch readback requires the original receipt or
an active run token. The retained evidence contains neither.

The GitLab engine's actual path uses `PreparedModelDispatch` before the
relay. Four synthetic bodies were normalized through the engine and API
implementations, covering absent and configured reasoning and different
output caps. Their bytes matched in each case. The alternative Codex
codec which removes `max_output_tokens` is not selected by this path.
These checks do not establish the cause of the live HTTP 400. A future
independent test needs the bounded relay error code and receipt readback.

### Bounded relay error diagnostic

A separate isolated run on project 2 MR !3 at head
`3d10a5fa9a604fb3f8415b13ec6a17190a1c492f` reached protected job 38.
The model responses endpoint returned HTTP 400 with the response effect
`not_dispatched`. Its error code was outside the diagnostic allowlist,
so the collector recorded `unclassified`. The review completed partially
and the job failed. The earlier request retains its independent
`effect_unknown` status. The disposable GitLab and runner guests and
Gateway were stopped after the run.

An independent follow-up used an expanded allowlist for relay error
codes. It installed the test project, saved its Codex reviewer and
started protected job 38 for head
`ab459d2342de4e2381eb14fb9927cbd900ea33e0`. The job failed before the
session exchange reached the temporary ingress. No authorization or
usage was recorded and the new error collector did not observe a model
response. The earlier `not_dispatched` diagnostic remains the last
observed model refusal. The temporary guests and Gateway stopped.

A further diagnostic on self-managed MR !3 head
`00f852d02287bb4751ce19122b2ea3149366f707` reached session exchange
HTTP 200 and review authorization HTTP 201. The model endpoint returned
HTTP 400 with effect `not_dispatched`; its code again fell outside the
collector allowlist. No usage was recorded. Publication was pending
when the bounded job observer finished and the snapshot teardown began,
so this run does not establish a terminal job or publication result.
The temporary ingress, GitLab guest and Gateway stopped.

The next isolated run routed QEMU snapshot files to the scratch volume,
leaving the full root filesystem unchanged. Protected job 38 for MR !3
at `de5079adf79edd9c1e73389ab4f5294dfc0e5494` reached session exchange
HTTP 200 and authorization HTTP 201. The bounded relay diagnostic
identified `forbidden` with effect `not_dispatched`. The workspace
recorded no model usage. The worker completed the partial publication,
and the job ended with `script_failure`. The temporary services stopped.
The earlier independent request remains `effect_unknown`.

### Completed protected review with the test Gateway owner configured

The `forbidden` refusal was traced to the isolated Gateway's run-control
owner allowlist. The confirmed test account owner was absent. Added that
owner to the stopped test Gateway's existing allowlist, retaining the
original configuration and its existing entry. QEMU temporary snapshots
used the scratch volume to avoid writing their overlays to the full root
filesystem.

Self-managed project 2 MR !3, head
`30ddbfbc0dbbf9c61cbe0c9ed98ec27b3edf5aab`, ran on protected pipeline
40 job 38 and dedicated runner 5. Session exchange returned HTTP 200,
authorization HTTP 201, and five model responses returned HTTP 200. Job
38 completed successfully. Execution generation 1 reached `completed`
with artifact `rr:artifact:536fde80f9f3cd17d697ef4d29485d02248e8e4748dbc6f0eb8580620e8f6c82`.
Publication `publication-6f5cab07d9c8f360e2bf915c234067f64179c4e4`
reached `terminal:succeeded`, with acknowledged GitLab discussion notes
54 and 55. Five OpenAI usage records were captured for the workspace.
The temporary GitLab and runner guests and Gateway stopped after the run.
This proves this self-managed review path; the recurrence matrix and
other pending environments remain open. The older independent model
operation retains its unknown effect.

### Recurrence release review

Opened draft upstream [PR 431](https://github.com/777genius/review-router/pull/431)
for the GitLab stale-position repair. Independent review found that the
initial fuzzy claim match could conflate different authorization defects
on the same line. Commit `770307b2` replaces that match with an exact
claim check, retaining punctuation, operators and code. The 49-test
projection suite, TypeScript and changed bundle builds passed; the latest
GitHub build remained queued at this checkpoint.

This safety restriction is not full R01 acceptance: a reworded claim may
still create a duplicate discussion. A regression explicitly records this
limitation. The draft must not be treated as a completed recurrence fix,
and live R01 on both GitLab environments remains open. A three-revision
self-managed launcher is prepared but has not been run against an image
containing this candidate.

### Follow-up isolated failure-state checks

An additional GitLab CE snapshot used project 2, a separate database clone,
a stopped runner and a blocked model relay. The second isolated OAuth
attempt reached `connected` and protected setup returned HTTP 200. Counts
remained at 11 review authorizations, 17 usage calls and four executions;
the blocked relay received no attempts.

With the cloned installation marked removed, the authenticated UI showed
`GitLab installation inactive` and recovery guidance. A real MR !4 webhook
produced no intent during two bounded worker cycles. With a simulated
unsupported image digest, the UI showed `Review image unsupported`; MR !5
remained `dispatching` at observation. MR !3 without a configured model
remained `pending_dispatch`, with the runner also stopped. These are not
terminal admission proofs. A simulated access revocation was rejected by
a database constraint, so the live access failure remains unverified.
Temporary state was restored; the guests and Gateway stopped and the
ingress was removed.

Independent review of upstream PR 431 also exposed stale-link placement
and suggestion ambiguity. The revised candidate `d5b299bb` limits the
new fallback, requires the assigned lineage before suppressing inline
placement, and retains existing human suppression behavior. Sixty-seven
focused tests and TypeScript passed. Reworded and separately suggested
stale findings may still create duplicate threads, so R01 remains open.

The candidate was completed at engine `1f154244`: the duplicate-marker
guard used by the focused test run was committed separately after
`d5b299bb`. Its generated bundles were rebuilt. The upstream PR remains
draft and its latest-head CI and live recurrence qualification are pending.

### R06 provider-side OAuth revocation

In a new isolated GitLab CE snapshot and database clone, revoked the
single GitLab OAuth grant for the disposable test application and verified
that it had no unrevoked tokens for the test owner. A real project 2 MR !3
at `0d23f22d5c92fdc7cab613eb0b45e1c17ded754e` delivered its webhook with
HTTP 202. After two bounded worker cycles no intent existed for this head,
and the stored grant was `reconnect-required`. Review authorizations, usage
calls and executions remained at 11, 17 and four; the blocked model relay
received no requests. The runner was stopped.

The authenticated page viewed before processing did not yet show the access
error; the page was not rechecked after the grant changed. This demonstrates
recognition of revoked access and no admission during the observed interval,
not a terminal refusal or the final browser recovery label. The temporary
VMs and Gateway stopped and the ingress was removed.

On the upstream recurrence draft, `1e178481` additionally restricts the new
stale fallback to active discussions so a human reply cannot cause a new
finding to be hidden. Its focused projection tests passed; complete R01
qualification still requires handling reworded findings.

### GitHub browser retest blocked by certificate quota

Created a separate private GitHub App `rr-scm-u07-e2e-20261228` for the
existing disposable GitHub repository. The GitHub installation form selected
only that repository; installation was not confirmed. Preparing the isolated
HTTPS endpoint returned Let's Encrypt HTTP 429, with retry-after
2026-12-29 14:59:16 UTC. No further hosted deployment was attempted.

Readback showed zero installations. Deleted the temporary App and verified
its authenticated App endpoint returned 404. Temporary local and host App
credentials were removed; the stage processes stopped, both VMs were inactive,
and listeners on 80, 443, 38580 and 38581 were closed. U07 and U11 GitHub
live transitions were not performed by this attempt.

The upstream Action CI run 52301199831 completed successfully for exact
head `1e178481d0c8aa28d8ed1beede5d12b0e5e825e7`. The PR remains draft:
this build result does not qualify R01 or authorize a runtime release.

### GitLab namespace avatar and account labels

The SCM branch now stores the root namespace avatar reported by GitLab when a
project is connected, and displays it in workspace navigation. Missing or
unloadable images fall back to the GitLab logo. Previously connected workspaces
without a stored avatar keep that fallback until a project is connected again;
ordinary inventory refresh does not read root namespace metadata. No background
backfill is implied. Migration `000217` must precede the Web version using the
new column. The Accounts section uses consistent labels.

Focused avatar component, namespace and summary tests passed (36 tests), as did
Web and GitLab integration typechecks. A separate PostgreSQL 17.11 test applied
all pending migrations through `000217` and passed the namespace suite (three
tests). The Accounts copy and component suites passed (55 tests). These results
are local evidence, not a browser E2E or a production deployment.
The account OAuth controls suite also passed locally (64 tests); this does not
replace a live browser OAuth popup and recovery check.

### Staged finding-pair capability

Migrations `000215` and `000216` and their application changes are staged for
the finding-pair work; runtime authorization and Gateway delivery remain disabled.
Apply the additive migrations before deploying a Prisma client generated from
the new schema: even legacy producer reads may select the new profile column.
Qualify the upgrade and legacy paths before release. The profile and admission
tests exercised PostgreSQL 17 with real locks and an immutable profile; the
attestation roundtrip used an in-memory store. Neither result proves a real
Gateway session binding, relay fence, model execution, or R01 acceptance.
The legacy companion ledger now rejects a V6 snapshot explicitly instead of
falling back to V1. PostgreSQL tests covered that refusal and the existing V1
path. A unified V6 ledger and authenticated, single-forward relay remain open.

Migration `000218` stages a transaction-local one-shot forward marker. PG17
tests cover concurrent updates, rollback and the actual isolated ACL block;
the marker is not authorization, budget enforcement or an SDK dispatch guard.
Runtime SQL can delete its parent and cascade the marker during retention, and
an old canonical ACL script can regrant direct deletion. New-table default
privileges also permit deletion until the current ACL is applied. Activation
therefore requires a verified retention/fencing boundary, current ACL on every
writer and a mixed-version rollout check, in addition to Gateway integration.
The marker can also store V4's two wire hashes; transaction-bound V7 capture
and explicit legacy V7 refusal have focused PG17 coverage. The capture test
uses a synthetic selection gate. Neither marker nor capture establishes signed
claim authority, allocation budget, settlement or an actual relay call.

An account-gateway-specific checkout V2 shape now has a shared generated
contract and multi-reviewer/allocation fixtures. V1 checkout and runtime
parsers still reject V2, and no server emits it. Structure alone is not an
authorization: before issuance, the server must derive and verify all lanes,
hashes, actual Gateway binding and budget, enforce the response size and safe
environment allowlist, and retain the engine's safe-env gate. Hosted/direct
routes are not qualified by this account-gateway contract.

A closed staged builder now derives one-reviewer/one-allocation checkout data
from locked database records and rejects inconsistent bindings, hashes,
unsupported PR-description settings and known secret-shaped values. Its PG17
fixture covers the positive path and negative cases; the multi-reviewer case
remains rejected. This builder is not wired to issuance and does not establish
bearer or lease authority, current selection, a trusted model catalog, budget,
or relay safety. Its value checks cannot guarantee that arbitrary values are
secret-free. These remain release and E2E prerequisites.

The existing GitHub/GitLab SCM and safety confirmation used by checkout and
relay was extracted into a shared internal component, preserving its lock
order and existing token-verification boundary. Local checks included 24 unit
tests, API typecheck, and a PostgreSQL 17 GitHub checkout/suspension race with
synthetic SCM and Gateway. The GitLab unit path used a mocked transaction;
this refactor neither authorizes V6 nor proves a live GitLab checkout.

The model settings reader can now prepare a request-local, immutable native V2
catalog observation tied to the captured snapshot, account, profile, source,
epoch and model. Its synchronous recheck performs no network I/O and requires
the caller to supply fresh database/application time and locked selection facts.
The qualified path rejects static fallback; it is not connected to V6 checkout.
Focused model-settings tests (63), API typecheck and architecture checks passed;
bearer/lease authorization, budget, relay and live E2E remain open.

A separate, unused checkout-read principal view now validates signed claims
under a held authorization row lock without taking the existing write-path
advisory lock. PG17 exercised a real concurrent revoke and confirmed that it
waits for this row lock, then that the old bearer is rejected. A separate
synthetic SQL reproduction showed a possible deadlock with the proposed
opposite advisory/selection order; it is not an application-level stale-create
test. The read view relies on trusted callers and is not a read-only database
transaction; callers must also check `maxExpiresAt` and fresh DB/app time.
It is not connected to V6 checkout or evidence of complete authorization.

A closed V6 checkout boundary now combines a current-principal preflight,
request-local catalog observation, and a second locked SCM/safety, principal,
selection, configuration and time recheck. A PG17 fixture with a signed test
bearer exercised a GitHub positive path and several revocation/safety negatives.
Follow-up PG17 tests exercised the GitHub and GitLab branches, the native policy
source with a synthetic loader, mocked catalog failures and recovery, and
selection-lock waits with controlled clock expiry and test SQL changes to
binding or safety. They do not establish a live Gateway/SCM result or a
production-writer race. A revoke between preflight and catalog I/O can still
allow the read-only catalog request,
but the final check denies checkout. This boundary is not publicly wired and
does not establish V6 budget, relay or live E2E correctness.

The pair-verification work now shares a generated lifecycle-claim normalizer
between platform and engine and has a closed helper that rereads SCM and
resolution history against a frozen witness. The normalizer was compared with
legacy behavior; focused adapter and verifier tests passed. GitHub's existing
publication read remains on its prior query and does not retain the extra
review observations. This helper provides a transient observation only: it is
not wired to the authenticated frozen plan or dispatch, and SCM and history
can change between reads. Before an effect, recheck both and the local fences;
bound the complete SCM response/inventory and final model envelope separately
from the existing per-target limits. No model call or R01 live pass is implied.

The closed pair request builder pins policy/schema bytes and produces separate
engine-to-relay and relay-to-upstream bytes for the two supported normalization
shapes. A guarded commitment read returns detached, deeply frozen source data;
PG17 tests exercised source-lock expiry, expected denial and rollback. These
pieces are not yet a server-authoritative request path: V6 lacks an attested
normalization identity, V3 does not bind both wire hashes, and the combined
SCM/ledger/relay checks and budget remain open. Fresh fences and byte/hash
checks are still necessary immediately before any effect.

The closed preparation path now joins a V7 route, persisted commitment,
evidence, and a live-source observation, then repeats the database capture
and computes both wire hashes. A PG17 test covers the positive preparation,
changed SCM body, and released lease. Its SCM/history and selection lock are
synthetic, and it does not verify signed bearer, GitLab, real Gateway or a
model effect. Buffers and SCM/history remain mutable after preparation; recheck
them and the authoritative lease/budget at the effect boundary. Public V7 and
dispatch remain disabled.

A separate staged V7 lifecycle gate validates the persisted V3 plan and
capability, canonical manifest and invocation keys, and execution/auth scope
under database locks. PG17 tested a positive case and mismatched keys and
execution fields; its lifecycle lease was seeded because the production runtime
mapper does not yet support the pair slot. This is not a scheduler or dispatch
E2E. Signed bearer/lease and current selection remain caller obligations.

A versioned static pair-lease manifest and closed validator now bind the
stored V7 route, frozen plan and Gateway selection before a future lease.
PG17 and cross-repository golden tests exercised matching and altered fields.
This validator does not create a lease or establish signed admission; a
commitment is deliberately created only after a real lease exists. The
production scheduler, paid claim, budget and relay remain unimplemented.

An unwired staged path can now issue a signed pair lease through the existing
state machine after principal, SCM, selection, safety, plan and discovery checks.
PG17 exercised concurrent acquisition/replay and negative cases using a GitHub
fixture; accepted evidence was inserted by the fixture, not ingested. The path
currently rejects optional/fallback discovery failures and legacy input
admission. GitLab pair issuance, scheduler integration, paid claim, budget,
relay and live E2E remain open. No public V7 route is enabled.

The existing lease acquisition transaction was extracted into a private store
method without enabling V3 or changing its SERIALIZABLE/retry behavior. Review
compared the implementation with the previous body; 136 unit and 65 historical
PG17 store tests passed. The historical fixture omits a later Prisma field.
This refactor alone does not provide signed V3 lease admission.

An opt-in V3 execution mapper and explicit pair safety selector are staged;
default legacy mapping rejects V3 even without a loaded pair slot. V2 contract
values remain fixed. Pair selector writes remain blocked until all readers are
updated; enabling it later must add the selector without replacing existing
tasks. Unit, type and a focused PG17 mapper check passed. Signed lease and the
production scheduler remain open, so this does not enable pair execution.

A private V7 snapshot and V4 wire contract now stage server-derived gateway
normalization and separate engine/upstream hashes without changing V3. The
binding rechecks the locked producer identity, commits and attested profile.
PG17 applied migrations through `000221` and passed eight binding tests,
including a mismatched-producer denial; unit and protocol checks also passed.
The test binding is explicitly enabled only in its fixture. Rollout requires
migrations first, then every reading replica updated before any V2 profile or
V7 snapshot is written. This is still not connected to commitment-to-request,
shared budget, relay or public issuance and does not qualify R01.

### R06 revocation recovery UI follow-up

On a separate self-managed GitLab CE snapshot and isolated database clone,
candidate `498b5b12d` completed protected setup before its disposable OAuth
grant was revoked. The setup page then showed “Reconnect your GitLab account
to check this project.”, linked to repository connections, and disabled setup,
both before and after processing an MR webhook. The earlier collector looked
for a different dashboard message and therefore missed this valid guidance.

The webhook returned 202. After two worker cycles the grant was
`reconnect-required`, with no intent for the new head, no change in the
authorization, usage or execution counts, and no relay calls. This is bounded
evidence of no admission, not a terminal execution refusal; the runner was
also stopped. The VMs and Gateway were stopped and the temporary ingress was
removed. This older candidate and self-managed result do not qualify the
current tree, hosted GitLab, or other R06 failure modes.

### U07 missing configuration on self-managed GitLab

On a disposable CE snapshot, candidate `498b5b12d` completed real OAuth and
protected setup and showed one provider-setup link scoped to the new workspace
when no model was configured. A subsequent attempt found the intended active
test account and opened its actions menu, but the add-to-workspace item did not
appear within ten seconds. The evidence does not distinguish a UI state from
an automation issue. No attach was attempted, no active binding or model call
was created, and the temporary services stopped. Existing certificates were
used without new issuance. The compatible/incompatible account transitions,
current HEAD, hosted GitLab and GitHub U07 remain unverified.

A later attempt attached the test account but its UI cleanup did not complete.
Readback found one active test binding at revision 1 and no revoke operation.
The follow-up test GitLab reconfiguration failed before login; its temporary
VMs and Gateway are stopped. No live owner session or applicable operator
revoke was available. The binding must be revoked through an authenticated
test-owner session and its Gateway fence confirmed before this fixture is
considered cleaned up. Do not repeat attach or bypass the product ledger.

### R01 integration snapshot, 2026-12-30

On Hetzner, the uncommitted `feat/scm-managed-reviews` working snapshot
based on `cb87deffa` was copied into an isolated validation directory. With a
separate PostgreSQL test database, `review-action-v2-production.e2e.test.ts`
passed 21 tests. The third-SCM publication contract passed four tests. These
use controlled dependencies; they do not establish a live SCM result and are
not evidence for a release commit. The retained logs are under
`/srv/workers/rr-r01-merged-validation-20261230/tmp/`.

The R01 producer and context path is still disabled. In particular, the
projection must consume the comparisons and the publication effect must
revalidate their live SCM authority before this path can be enabled. Until
then the worker rejects related-target v2 observations at the effect boundary.
The earlier live GitLab.com duplicate remains a failed R01, and the three
revisions on both GitLab.com and self-managed still need to be rerun on an
attested, deployed build. The active U07 test binding described above and the
prior unknown external effect also remain open.

At the same time the test web, API, worker, GitLab and runner were stopped.
The preserved GitLab and runner images are under
`/srv/workers/rr-scm-vm-20261226/`; their `start2` scripts write to the base
images and must not be used for a disposable restart. Use a derived QEMU
snapshot with scratch on `/srv/workers`, verify guest identity and keep the
runner stopped until admission. The host root filesystem is full. The saved
HTTPS certificates are valid until 2027-03-28, but GitLab on the worker IP is
blocked by the egress policy; the earlier isolated run used a separate HTTPS
ingress with the exact configured issuer and JWKS. Do not use `restore.sh` as
a startup script: it changes grants and stops services. A new R01 attempt
still requires the finished, attested runtime and an unambiguous test budget.

The GitLab checkout can derive required recurrence protection from the run's
immutable registered producer profile. When required, checkout fails if no
attested capability can be issued, and an authorized
runtime receives the `REVIEW_ROUTER_RELATED_TARGET_CONTEXT_REQUIRED` marker.
This prevents an unsupported release or multi-reviewer configuration from
silently falling back to the duplicate-prone legacy path. The API composition
uses the requirement reader with a deny-only capability placeholder, so an R01
release cannot start until the full path is wired. On the Hetzner snapshot, 33 focused checkout
and capability tests and API typecheck passed; the engine-side marker handling
and end-to-end effect gate still need to be integrated and tested together.

After adding the worker's default-closed effect gate, the controlled server
PostgreSQL E2E suite was rerun on the separate test database: all 21 scenarios
passed. The worker verifier also passed focused tests against persisted test
leases, observations and attachments with a synthetic SCM. The worker
composition now uses that verifier for registered R01 releases; the API still
rejects those releases until the complete admission path is wired and checked.
These checks do not replace either live GitLab R01.

After wiring the worker's release-bound requirement and GitLab verifier in an
isolated source snapshot, the controlled production PostgreSQL E2E suite
passed 21/21 with the old release. This checks regression of that suite's
existing flows; it does not exercise a live GitLab or the new R01 release.

A later isolated integration snapshot exercised two OCR reviewer lanes from
server issuance through persisted evidence and the worker effect gate against
synthetic SCM, including a human edit rejection. The engine and worker also
agreed on canonical two-reviewer projection vectors. The Codex 0.147 managed
binary matched its recorded hash and passed a local CLI test with a synthetic
model response. These vectors use uncommitted/test-only contract material:
they do not attest a release. The API still denies R01 checkout, the V4
per-lane dispatch/receipt chain is incomplete, and Codex/mixed qualification
and live SCM tests remain open. The older Codex 0.135 helper is a separate
artifact, not the managed 0.147 binary.

The combined, still-uncommitted API and worker wiring was copied to an isolated
Hetzner validation snapshot. The protocol determinism check, API and worker
typechecks, and 171 focused tests passed. Five R01 PostgreSQL cases passed:
GitHub, GitLab, multi-OCR, mixed OCR/Codex, and GitLab HTTP; four unrelated
cases were deliberately excluded by the test filter. SCM and model responses
were synthetic. The copied changed-source file hashes still matched the working
tree after those checks. These results do not qualify a release or a live MR.

The same uncommitted integration also passed a targeted PostgreSQL/HTTP test
through production API composition: issuer, evidence lookup and lease
admission succeeded, while a changed SCM witness returned a denial without
creating a lease. Its SCM and upstream model remain controlled test doubles.
This does not establish a live GitLab result or qualify the release.

Subsequent read-only inspection of the retained test databases found forwarded
dispatches without terminal receipts in two database clones. The clones are
not evidence of additional independent calls. The original receipt and active
run token are unavailable, so the unknown effects remain unresolved and must
not be replayed as if they were known to have had no effect.

The worker host's root filesystem has fallen below the documented free-space
floor for starting a live stack. The other inventoried Hetzner host contains
production services, and no isolated SCM test stack was found there. No live
stack was started or production service changed during this inspection.
