# GitLab MVP completion — bounded implementation plan

Date: 2026-12-15. Target: #1110, branch feat/gitlab-account-connections.
Baseline: e106356f994526e8695f077abbf6e8a827547eb0.
Parent scope: [account connections](2026-12-13-gitlab-account-connections.md), [ADR-027](../decisions/027-provider-neutral-scm-gitlab.md).
Dependencies: #1109 / #1107; engine 777genius/review-router#417 (verify current state before pinning).
Owner instruction: implement remaining code without overengineering; independent agent runs E2E later. Keep draft, no merge or weakening required checks. This plan is a proposal for owner review, not an amendment to ADR-027.

## 1. Product contract and scope

One product account, one workspace model (since 2026-12-25: one workspace per GitHub installation account and one per top-level GitLab namespace, see [2026-12-25 plan](2026-12-25-gitlab-namespace-workspaces.md)), one repository dashboard, one review history, one billing/model configuration. GitHub and GitLab are source adapters, not separate products. Authentication and SCM consent remain separate. Explicit account linking only; never merge users by matching email. GitLab.com, same-project MRs, explicitly selected projects, existing supported protected CI configuration. Existing GitHub behavior must remain intact.

Non-goals: self-managed GitLab, forks, arbitrary CI layouts, new SCMs, universal plugin framework, new identity provider implementation inside ReviewRouter, new sandbox service, custom syscall policy, generic workflow engine, new billing or model settings, full UI redesign, bulk onboarding, mass migration, unrelated cleanup. Do not change privacy policy or send findings to SaaS by implication.

## 1.1 Second-pass source review (2026-12-15)

Confirmed against the current branch, not a proposed architecture:

- deploy/gitlab/Dockerfile already builds the managed engine entrypoint, context gateway and pinned managed Codex binary; util-linux is installed. Inspect the actual engine implementation and existing deploy/gitlab/tests/isolated-model-probe.c before adding anything. Keep legacy manual-token path unchanged.
- gitlab-protected-ci-attestation.ts compares the merged managed job and rejects ambiguous credential environments/includes; it does not prove other jobs cannot run.
- gitlab-protected-review-config.ts already disables inherited defaults/variables, dependencies, before_script and after_script for the managed job. Keep these protections; they do not constrain unrelated jobs.
- GitLabProtectedActivationInventory.inspect already calls public.rr_gitlab_activation_publisher_ready with scoped JSON. Extend the existing restricted-role readiness boundary, not a direct worker table read.
- RepositoryLiveSearch already has eight setup/visibility filters, a local search index with provider and stable id, URL synchronization, popstate restoration, visible row limits and bulk selection. Provider is a separate dimension, not a replacement for those filters.

## 2. Decision gates before implementation

### D1 — privacy and publication (P0)

Owner decision, 2026-12-15: use the existing managed ReviewRouter model and
publication mechanism for GitLab. ADR-027 is amended with the resulting data
flow, known retention limits and migration consequences. The earlier
CI-local-only gate below is retained as historical analysis, not a current
requirement for this managed path. User-facing privacy disclosures and the
remaining isolation, access, retention and release checks still apply.

ADR-027 and original plan require findings CI-local. Current server-held publisher and worker publication payload appear to contradict that contract. Trace actual payloads from runtime through API/outbox to publisher, including logs and error bodies. Default to original contract: no source/diff/findings in SaaS; metadata/opaque receipts only. Reuse existing CI-local publication path and scoped credential custody if feasible. Human OAuth token never enters CI; publisher token never enters model process. Do not add a second publication pipeline. If server-side publication is necessary, stop that specific change and request explicit owner approval for an ADR amendment with data flow, retention, and migration consequences. Continue independent tasks. No release while contradiction remains.
Files: apps/worker/src/review-v2-publication-payloads.ts, gitlab-publication-credential-provider.ts; apps/api/src/review-action-v2-production-composition-snapshot-publication.ts; deploy/gitlab; ADR-027.
Acceptance: trace every content-bearing field; no accidental persistence or transmission outside agreed boundary; no human OAuth in CI. Estimate only after decision; excluded from base LOC.

Confirmed P0 mismatch at engine `74bb47fc`: the managed runtime uses the V2
finalization adapter, which sends `projectionEnvelopeCanonicalJson` to the API.
The projection builder can place review summary text and generated PR text in
`publishing`; the API finalization handler passes that canonical JSON to the
execution store, whose Prisma mapper stores both parsed and canonical forms.
The worker publication adapter then renders summary bodies, inline comment
paths and bodies from the stored projection. This conflicts with ADR-027's
CI-local findings contract; it is not merely a question of where the final
GitLab API call runs. Do not enable this path until the content flow is made
CI-local or an explicit ADR decision changes the contract. This trace does not
establish whether raw diffs or source snippets are transmitted elsewhere.

The privacy boundary is crossed earlier as well: the engine's observation
normalizer includes finding title, message, suggestion, evidence and file path
in `payloadCanonicalJson`. Its V2 evidence adapter submits that JSON before
finalization; the API parses it and the observation store persists the parsed
payload. Redacting only the final projection or moving only the publisher to
CI would therefore leave the same violation. A CI-local design must address
both observation and projection flows, including recovery and idempotency.

The hosted model route is another boundary to resolve, independently of the
observation and publication stores. At engine `74bb47fc`, the account-gateway
transport sends the model request body to the SaaS `hosted-responses` endpoint
for the hosted-pool route. The API validates that body, forwards it to the
native relay, buffers the model response and returns it to the engine. Model
requests may contain repository content and model responses may contain findings;
this is incompatible with the D1 requirement that such content not cross into
SaaS. This trace establishes transit and in-memory buffering, not database
retention or logging. Do not assume that removing stored observations and the
server publisher alone meets D1: qualification must trace the chosen model
route, including errors, logs and retention, or obtain an explicit amended
privacy decision before using a route that crosses the boundary.

Retention discovery for a possible future decision: the production V2 timing
configuration assigns observations and execution artifacts a 30-day
`retainUntil` horizon. That value is not proof of deletion after 30 days:
pruning also requires terminal/dependency checks, and no production caller of
the existing evidence or execution pruning methods was found in `apps/api/src`
or `apps/worker/src` at this revision. Consequently, do not promise a 30-day
deletion SLA or assume an ADR amendment would make the existing retention
acceptable. Backups, operational logs and model-provider retention also need
separate qualification before proposing a server-side privacy contract.

On 2026-12-15 the actual V2 GitLab publication client posted a synthetic
summary as a temporary ReviewRouter project service account on the disposable
primary-account MR. A repeat reused the same comment, and a changed summary
updated that comment; a GitLab read confirmed its author and body. The test
summary was deleted, the bot token revoked and the temporary account removed.
The publication permit and authority checks were fixtures; this did not run
an AI model or prove the deployed worker and full review flow.

### D2 — identity sign-in versus repository consent

Inspect actual landing CTA, /auth/signin, Identity configuration and callbacks. GitLab repository OAuth is not proof of GitLab login. If shared Identity already supports GitLab, expose existing sign-in method using existing configuration and return URL handling. Otherwise record a separate Identity dependency; do not implement a local parallel login or show a nonfunctional button. GitHub/email options must reflect actual configured methods. Existing signed-in users can connect either SCM regardless of login method. Explicit linking, state/nonce/PKCE as supported by existing Identity, no email-based merging. GitLab login not required to finish SCM integration unless owner explicitly makes it release-blocking.

## 3. P0 runtime isolation — smallest enforceable boundary

Estimate 200–400 LOC; complexity 6/10, target reliability 8/10, confidence 7/10.
Inspect deploy/gitlab/Dockerfile, deploy/gitlab/tests/isolated-model-probe.c, the image/entrypoint and engine src/gitlab-managed-entry.ts, src/codex-oauth/gitlab-account-gateway-runtime.ts. Reuse existing trusted parent and IPC, existing unprivileged worker, existing lifecycle helpers. Inventory what is already implemented and change only demonstrable gaps; do not introduce a second launcher. The runtime engine repository owns child execution; ReviewRouter owns image assembly and pin. Any necessary engine fix belongs in its existing PR or a narrow follow-up, not copied into this repository.

1. Define trusted parent as sole owner of CI identity, gateway authorization, publisher credentials and control IPC. Child receives explicit allowlist of non-secret environment, working directory and required tool configuration only. Never pass credentials via argv, files readable by child, inherited descriptors or logs.
2. Run child under distinct unprivileged OS identity, no sudo/capability escalation, no Docker socket, no access to parent /proc or private files. Verify actual runner/image supports boundary; fail closed for unsupported executor. Protect parent IPC endpoint and validate request schema, execution identity, allowed model operation, expiry and size; reuse existing gateway.
3. Use existing process lifecycle mechanism; terminate child on success, error, timeout, cancellation and parent signal. A process group alone is insufficient for setsid/double-fork descendants. Prefer existing executor-enforced job/container teardown or delegated cgroup subtree if available; do not assume runner exposes writable cgroups. If relying on ephemeral job teardown, no secret-bearing post-review steps and no reuse of execution environment; parent secrets remain inaccessible throughout job, including before teardown. If containment cannot be guaranteed, fail closed rather than advertise isolation. No bespoke seccomp, daemon or sandbox framework.
4. Preserve normal Codex shell/git/tool functionality. No privileged runner requirement introduced just to make this work.
   Acceptance for independent agent: legitimate commands work; child and detached descendants cannot read parent env/files/FDs, obtain raw tokens, or call arbitrary IPC; cancel/error/timeout/success cleanup; no orphan survives job boundary. Test actual Linux executor, not only mocked container. Document trust assumptions. Do not claim VM teardown alone protects secrets during job.

## 4. P0 protected pipeline side effects

Estimate 200–400 LOC; complexity 7, reliability 9, confidence 6.
Files: packages/features/gitlab-integration/src/infrastructure/gitlab/gitlab-protected-review-pipeline-gateway.ts, gitlab-protected-ci-attestation.ts, gitlab-protected-ci-merge.ts; domain/gitlab-protected-review-config.ts.

1. Trace exact API pipeline source, input values and effective CI lint output. Existing unrelated jobs without restrictive rules may run on API pipeline. Never assume protected review job is the only runnable job.
2. Reuse existing attestation and provider lint. Before dispatch, require evidence that only expected review job can run for exact protected review inputs/ref/source; if provider cannot prove this, restrict supported configuration and return actionable setup error. No speculative pipeline launch to inspect side effects. Current merged YAML uses default input interpolation, not proof of execution with nonempty request inputs. Verify whether GitLab's lint/simulation actually supports the exact API source and inputs; do not assume it does. If unavailable, use a deliberately narrow structural allowlist: managed job plus supported non-executable global/header/hidden definitions; reject other runnable jobs unless an existing provider-backed proof establishes exclusion. Reject ambiguous workflow/default/extends/trigger behavior; do not implement a GitLab rules interpreter. Explain the supported configuration to the user. If this restriction makes common projects unusable, raise a product decision rather than silently broaden scope.
3. Preserve user's normal push/MR/schedule behavior; no blanket workflow/stages rewrite, no disabling user jobs, no silent changes to deploy rules. If a project needs explicit rules, show guidance and use existing reviewable setup MR only with user approval. Reject unsupported includes/custom paths rather than build CI interpreter.
4. Revalidate target SHA/config before dispatch and use existing receipt/fencing. Ensure no duplicate pipeline on uncertain API result.
   Acceptance: fixture with unrelated deploy job rejected before launch; supported project launches only review job; ordinary CI unchanged; stale config fails closed. Actual provider semantics verified by independent agent.

Product decision required for common projects: the current conservative
attestation rejects any other runnable job, so a normal project with build or
test jobs cannot use this managed path. GitLab's documented CI Lint simulation
models a push pipeline, not the API pipeline that ReviewRouter starts; it is
not proof that an unrelated job is excluded from that API pipeline. See
[GitLab CI Lint](https://docs.gitlab.com/ci/yaml/lint/) and the
[CI Lint API](https://docs.gitlab.com/api/lint/).

Owner decision, 2026-12-15: proceed autonomously with a dedicated protected
ReviewRouter branch in the same project. This explicitly authorizes its
automatic creation and maintenance within the selected project, subject to the
existing authorization and safety checks.

The chosen approach is a dedicated protected ReviewRouter branch in the same project,
containing only the managed review CI configuration. ReviewRouter would create
and maintain that branch under the selected project's existing authorization,
then dispatch review pipelines on it while fetching the actual MR revision
separately. This needs no new service or control project and leaves the default
branch CI configuration intact, but creates a persistent branch and changes the
previous rule that prohibited automatically writing a protected branch.
The design must bind the exact protected branch and commit to the
signed job, attest the whole branch configuration before every dispatch, handle
stale or user-modified branches without overwriting them, preserve in-flight
revisions, and prove ordinary push/MR pipelines and unrelated jobs are not
triggered. No provider semantics or existing protections are assumed proven by
this proposal.

Provider feasibility evidence, 2026-12-15: in the disposable primary-account
test project, an API pipeline was started through the real pipeline gateway on
a temporary protected branch containing only a synthetic managed review job.
GitLab scheduled exactly that job and it passed; the default branch SHA stayed
unchanged. The temporary branch and its protection were removed. The test job
used an echo fixture, not the product runtime or a model, and the project's
pipeline variable policy was not changed. This does not qualify branch
provisioning, normal push/MR pipelines, production authorization or security.
[GitLab pipeline](https://gitlab.com/777genius/reviewrouter-e2e-20261215/-/pipelines/3200160792).

The new managed-branch gateway was subsequently exercised against the same
disposable project using the primary account. It created a branch from an
exact commit with the generated review-only configuration, protected it, and
verified the expected commit and protection through GitLab. A second create
against the existing name was refused and the branch remained unchanged.
Protection and branch were removed and the test project policy restored.
The gateway is not yet wired to a durable provisioning receipt or production
dispatch; this test does not establish safe retries, unattended setup, or E2E.

Migration 000193 and the existing publisher journal now reserve the unique
branch name and exact base/image before creation, persist the returned commit
before protection, and fence ready transitions against changed scope, grant,
publisher and commit. A disposable PostgreSQL test covers concurrent claims,
invalid partial records, stale commits and revoked grants. The local Prisma
client is stale for earlier rotation fields, so the full existing journal and
connection suites still have unrelated client-generation failures locally;
the focused new PostgreSQL case passed. Branch provisioning and dispatch are
not yet connected to these receipts.

## 5. P1 runtime image A→B update

Estimate 150–300 LOC; complexity 5, reliability 8, confidence 8.
Files: gitlab-protected-ci-merge.ts, existing protected setup/attestation and setup MR reuse.

1. Keep canonical equality check for reserved inputs and job. Allow only exact known managed template with old approved digest to transition to new approved digest. Validate registry/repository, immutable digest, and all other fields; do not trust arbitrary user-supplied old image. Obtain old digest from existing trusted deployment/installation evidence, not from YAML alone. If unavailable, require explicit repair rather than invent a new image registry or approval database. Reuse renderer to compare old/new canonical forms.
2. Modify only managed image node; preserve unrelated YAML, comments and user jobs. Unknown modifications, aliases/inheritance ambiguity, unapproved image or changed managed fields remain conflicts.
3. Reuse setup MR, revalidate base SHA and merged result; idempotent A→B and B→B. No direct push to protected branch, no automatic merge, no overwrite of user changes. Dispatch only attested config; old in-flight jobs retain pinned image.
   Acceptance: A→B one MR, B→B no change, user edit conflict, stale MR rejected, in-flight A unaffected. No generic update framework.

On 2026-12-15 the actual setup use case and GitLab gateway created a reviewable
MR in a disposable private project under `777genius`. Real GitLab CI lint
accepted the upgraded configuration, and the MR branch contained exactly the
original YAML with only image A changed to image B. The test used synthetic
trusted image receipts and the existing authenticated GitLab CLI as its HTTP
transport; it did not establish image provenance, run a pipeline, or qualify
production installation. The disposable project's deletion was requested.

## 6. P1 webhook readiness and repair

Estimate 100–200 LOC; complexity 4, reliability 9, confidence 8.
Files: apps/web/src/features/source-connections/adapters/server/gitlab-protected-account-install.ts, gitlab-project-webhook-provisioner.ts, gitlab-review-setup-status.ts; inspect worker activation inventory and provisioning schema.

1. Current webhookCreatePending means uncertain create, not successful webhook. Do not infer ready from false. Use existing durable provisioning record; if no positive receipt exists, add minimal nullable verified timestamp/receipt field with migration, not a new table/service.
2. Record successful ensure only after provider confirms expected URL/events/secret configuration under current authorization; clear readiness before repair when needed. Preserve existing advisory lock and uncertain-create protection. Never retry POST blindly.
3. Readiness and activation must require confirmed webhook plus existing publisher/installation/authority gates. Extend the existing scoped SQL function rr_gitlab_activation_publisher_ready (or existing equivalent owner) and its migration/ACL; preserve restricted roles and do not grant broad table access. Bind receipt to current project, workspace, authorization and expected endpoint/config; invalidate on relevant changes, not every token refresh. Provider ensure must confirm the expected secret through supported write/verification semantics, not assume a secret is readable from GET. A receipt is last verified state, not proof of perpetual webhook health. Failure after inventory commit remains recoverable; distinguish repairable webhook failure from incomplete credential provisioning; do not create another bot or installation on retry. Reuse journal and existing repair path. Existing rows without receipt must revalidate, not be marked ready by migration.
4. UI: pending while genuinely progressing, needs_attention on failure, explicit retry/reconnect. No false active status.
   Acceptance: failure before/after create, uncertain response, retry finds existing hook, revoked consent, no duplicate bot/hook, correct UI. Do not weaken authorization checks.

Qualification in progress: on 2026-12-15 a disposable, network-disabled
PostgreSQL 17 container applied migration 000192 to a minimal synthetic schema
as the function owner. A restricted role with function execution but no direct
provisioning-table SELECT saw unverified and pending webhooks rejected, a
matching verified receipt accepted, and a wrong digest rejected. This validates
the migration and function in that fixture only; it is not a full migration
chain, production-role qualification, real GitLab repair or end-to-end proof.

## 7. P1 terminal recovery — finish and review existing patch

Estimate 50–150 LOC; complexity 4, reliability 8, confidence 8.
Baseline already has four commits 5a79cd60, a7dd79f4, a05e7e79, e106356f.
Files: apps/worker/src/{review-v2-terminal-run-recovery,review-requested-provider-gateway,gitlab-review-requested-dispatch-gateway,review-v2-production-runtime}.ts.
Review type compatibility and actual authority behavior for revoked executions. Reuse durable repository routing and narrow terminal inspection port; exact pipeline/job identity, no inference from current MR or latest run. Check that revoked review authority does not prevent permitted read-only inspection, but never bypass revoked SCM access. If inspection unavailable, retain safe unresolved state and existing expiry policy. Keep atomic store fence and bounded timeout. Avoid optional silent fallback in production wiring; preserve existing test adapters via narrow interfaces where needed.
Acceptance: GitHub unchanged; GitLab exact failed attempt reconciled once; successful/canceled/wrong attempt not falsely failed; authorization revocation and timeout safe. No new recovery worker.

## 8. P1 unified UI and onboarding

Estimate 200–500 LOC; complexity 4, reliability 8, confidence 8.
Existing components: apps/web/src/composition/dashboard-workspace/repository-table.tsx, dashboard-workspace-page.tsx; features/dashboard-workspace/interface/components/workspace-source-connection.tsx; features/repository/interface/components/repository-live-search.tsx; features/account-settings/interface/components/{account-repositories-page,gitlab-account-controls,gitlab-repository-catalogue}.tsx; features/source-connections/interface/components/setup/gitlab/gitlab-account-setup.tsx.

1. Keep one repository list scoped to selected workspace. Add All / GitHub / GitLab as an independent provider filter only if absent; retain all eight existing setup/visibility filters. Reuse RepositoryLiveSearch searchIndex.provider, filterLocalSearch and existing URL helpers in features/repository/interface/state/repository-search-url.ts. Use a validated provider query parameter, default all, preserve through selection/navigation/popstate, reset on Clear and reset visible limit on change. Apply to matchingIds before row limiting and bulk selection. Selected repository must not bypass provider filter in the visible list; preserve details selection separately if existing UX requires it. Reuse existing search/query state, pagination and access filtering. Filter before pagination/counting where applicable; do not hide other providers accidentally. Show provider icon/name and existing status. Do not create separate GitLab dashboard.
2. Repository sources panel: remove stale 'in development / not available yet' text only when configured feature is enabled; retain accurate disabled state otherwise. Replace beta-only CTA with existing account connection route when enabled. Use provider + installation identity for grouping/counts, not fullName prefix alone; same names across SCM must not collide.
3. Account repositories: separate GitHub and GitLab connection cards, connect/reconnect/disconnect, GitHub App management, GitLab catalogue. Keep sign-in session independent. Use existing account controls and feature flags, no new store.
4. GitLab onboarding: Connect → explicit repository access consent → search/select project → setup consent where needed → the server picks the workspace: the current one for an already connected project, otherwise the workspace of the top-level GitLab namespace, created on first use (owner decision 2026-12-25, replaces choosing an existing workspace, see [2026-12-25 plan](2026-12-25-gitlab-namespace-workspaces.md)) → Set up reviews → setup MR if needed → Check merge and finish → active/pending/needs attention. Reuse current setup page; no wizard framework. Provide return to workspace repository list. No silent selection of all projects.
5. Common repository details: same review controls where supported, provider-specific setup instructions only; do not promise unsupported GitLab capabilities. Keep advanced manual setup available (on GitLab.com only for already connected projects, see [2026-12-25 plan](2026-12-25-gitlab-namespace-workspaces.md)). Model/account/billing settings remain shared.
6. Landing and sign-in: apply D2; remove inaccurate marketing copy only where actual capability verified. No fake GitLab sign-in.
   Acceptance: signed-in GitHub user connects GitLab without second account; GitHub and GitLab sources appear as separate workspaces in one switcher, while projects connected before the 2026-12-25 change stay in their current workspace, including mixed ones; filter/search combinations, same-name repos, reconnect, setup MR pending, pause/resume, errors, empty states, mobile layout and existing GitHub path. Different workspaces remain isolated. Browser verification delegated.

On 2026-12-15, a disposable private project owned by the primary `777genius`
GitLab account was discovered through the real catalogue use case and GitLab
gateway, recorded in disposable PostgreSQL inventory, renamed on GitLab, and
discovered and recorded again. The existing repository identity remained
stable and its display name updated. The test used the authenticated GitLab CLI
as its HTTP transport and a synthetic installation receipt. It did not prove
the deployed UI, OAuth consent, worker-scheduled refresh or full installation.
The disposable database was removed and project deletion requested.

A further disposable test renamed a different real private GitLab project and
called the actual `GitLabRepositoryMetadataSynchronizer` with its real ingress
scope and PostgreSQL persistence. It scanned and updated the selected record,
including its new name and synchronization timestamp. The OAuth lease and
installation rows were synthetic and GitLab requests used the authenticated
CLI adapter; the worker scheduler and deployed product were not exercised.
The temporary database was removed and project deletion requested.

## 9. P1 narrow DRY cleanup

Estimate 200–400 LOC; complexity 5, reliability 8, confidence 7.
Inspect existing packages/shared/src/scm/index.ts, review-publication-provider-ports.ts, credential router, worker/API publication assembly. Extract only duplicated provider-neutral mapping or routing used by both existing consumers, after D1. Keep provider-specific formatting/permissions in adapters. Do not add speculative interfaces for all SCM features; no full rename of pullRequest fields or generic registry. Keep GitHub-only capabilities explicit. Existing ports own contracts; composition roots wire adapters. Do not force GitLab-only operation to require unrelated GitHub credentials where configuration supports independent operation; inspect actual dependencies before changing.
Acceptance: one owner for each shared mapping, provider-specific behavior preserved, no duplicated persistence/authorization, no broad refactor.

## 10. P1 engine pin and release contract

Estimate 20–50 LOC; complexity 2, reliability 9, confidence 8.
Verify 777genius/review-router#417 merged and selected commit reachable from main, current release policy and signed image provenance. Update deploy/gitlab/review-engine.commit to verified commit; never pin unmerged branch or bypass release checks. Build/publish using existing workflow; do not manually invent digest. Independent agent verifies Unicode/quoted Git paths, real model execution, image digest/provenance and deployed runtime. Dependency not ready: record pending pin, continue other code.

## 11. Execution order and boundaries

1. Re-read current HEAD, AGENTS.md and existing plans; inspect open review threads; reconcile concurrent changes.
2. D1/D2 discovery in parallel with terminal recovery review and webhook fix.
3. Isolation and protected pipeline safety; runtime update using same config owner.
4. UI/onboarding and narrow DRY cleanup after contracts stable.
5. Engine pin when dependency merged; update acceptance ledger and handoff.
6. Static review for correctness, type boundaries, migrations, error paths, scope. Run targeted typecheck/lint only if available and consistent with owner instruction; do not run E2E. Follow the minimal test policy in section 12.1; distinguish authored from executed. Push small coherent commits immediately to existing draft; no new PR per file, no auto reviewer assignment, no merge.

## 12. Estimates and release handoff

| Work               |       LOC | Complexity | Target reliability | Confidence |
| ------------------ | --------: | ---------: | -----------------: | ---------: |
| Isolation          |   200–400 |          6 |                  8 |          7 |
| Pipeline safety    |   200–400 |          7 |                  9 |          6 |
| Runtime update     |   150–300 |          5 |                  8 |          8 |
| Webhook readiness  |   100–200 |          4 |                  9 |          8 |
| Recovery follow-up |    50–150 |          4 |                  8 |          8 |
| UI/onboarding      |   200–500 |          4 |                  8 |          8 |
| DRY                |   200–400 |          5 |                  8 |          7 |
| Engine pin         |     20–50 |          2 |                  9 |          8 |
| Total              | 1120–2400 |         ~5 |                 ~8 |         ~7 |

Approximate changed production LOC, excluding D1 privacy redesign, new Identity SSO, and regression/E2E tests; estimates are not targets or measured quality. Stop and reassess if scope grows materially.

Independent agent acceptance matrix: real browser login and separate consent; GitHub and GitLab same workspace; actual private GitLab project with protected branch; setup MR and merge; verified webhook; real Codex review; correct summary/inline publication under approved privacy contract; duplicate webhook/retry; new commit and stale revision; draft/ready; pause/resume; reconnect/revocation/rotation; exact terminal recovery; isolation and detached child; unrelated CI job not launched; runtime A→B with in-flight A; Unicode path; existing GitHub regression. Record exact HEAD, runtime digest, environment, evidence and pass/fail for each. Queued/skipped/fixture-only is not PASS. No release until required checks and independent review complete.

## 12.1 Minimal test policy — owner clarification

Existing suites are the default. No E2E execution in this implementation pass, no new E2E harness, no coverage percentage target, no tests for trivial getters, DTOs, static copy, every component prop or implementation detail. Do not delete or weaken existing tests. Prefer modifying an existing fixture or adding one parameterized regression to an existing suite over new files. Only add a new test when an important failure is not already covered. Suggested maximum is 6–8 focused regression groups, not a quota; use fewer if existing tests cover the contract. If a security boundary needs additional evidence, explain why rather than enforce an arbitrary cap.

| Risk            | Minimal regression evidence (reuse existing suite)                                                                                                            |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Isolation       | Extend existing isolated-model probe: legitimate command, inaccessible parent secret, detached descendant/job cleanup; actual executor verification delegated |
| Pipeline safety | One parameterized attestation regression: supported config accepted, unrelated runnable job rejected, ambiguous config rejected                               |
| Runtime update  | Existing merge suite: exact managed A→B, idempotent B→B, modified job conflict                                                                                |
| Webhook         | Existing setup/activation suite: failed ensure not ready, successful retry ready without duplicate provisioning; restricted-role verification delegated       |
| Recovery        | Existing recovery suite: exact failed GitLab attempt and nonfailed/wrong attempt; retain GitHub case                                                          |
| UI              | Existing repository-live-search suite: provider + existing filter/search + stable IDs; existing setup flow tests reused                                       |
| Privacy         | Verify the disclosed managed data flow, credential boundaries, safe logging and actual retention; do not claim CI-local findings for managed reviews          |
| Engine          | Reuse existing engine Unicode/path regression; no duplicate test in consumer                                                                                  |

Estimated additional test LOC 150–400, preferably less; not a mandatory target. Static review and targeted typecheck/lint are separate from E2E. The independent agent runs existing real E2E scenarios and records evidence; combine related assertions in a single journey instead of creating a separate expensive end-to-end test per row. No redundant browser runs for each filter or status. Existing CI required checks remain intact.

## 13. Definition of implementation done

All in-scope code changes committed; each item linked to commit and existing/new regression evidence or explicit rationale why no additional test is needed; no unresolved P0 contract conflict; no unverified claim of production readiness; handoff includes commands, prerequisites, outstanding checks and dependencies. E2E is deliberately delegated, not waived. Keep draft until independent qualification.
