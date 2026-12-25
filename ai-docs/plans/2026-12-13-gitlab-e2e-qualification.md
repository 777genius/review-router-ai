# GitLab merge-request review: first real end-to-end qualification

Status: plan v2 (reviewed by an independent read-only agent), 2026-12-13.
Owner request: prove the current GitLab path on a real gitlab.com account and fix
what the first real run finds. Nothing else.

## Goal

One real merge request on gitlab.com receives a ReviewRouter review through the
code that already exists: wizard install, generated CI config, GitLab CI job,
CI ID-token exchange with the production API, review runtime, MR discussion.
Every defect found on that path is fixed with a regression test, merged, and the
result recorded in the deployment registry.

## Out of scope (do not build)

- Account-level GitLab connection without pasted tokens, repository sync status,
  OAuth consent, token custody in Identity (stage B).
- Webhooks, auto-sync, dashboard statuses, self-managed GitLab, forks (stage C).
- New UI polish; the "Connect GitLab" buttons stay disabled.
- Changes to the review prompt, model catalog or Account Gateway.
- A scheduled GitLab e2e in CI. The harness is a manual script kept in `tmp/`
  (repository hygiene), not committed, unless a defect needs a committed test.

## Facts established (VERIFIED against code or the real service)

1. The path is fully wired and unit-tested, but nothing ever called real
   gitlab.com (YAML, OIDC `aud` expansion, discussion positions, the image, and
   `codex exec` inside it are untested).
2. Production has no GitLab configuration: only `REVIEW_ROUTER_ACTION_SESSION_SECRET`
   and `REVIEW_ROUTER_PUBLIC_API_URL` exist on web/api. On the API the GitLab
   routes are not registered at all until `REVIEW_ROUTER_GITLAB_API_TOKEN` is set
   (`apps/api/src/app.ts:1491-1493`), so the exchange answers 404. The only other
   API requirement is already present (session secret, database).
3. **Production blocker B1 (confirmed on the production database, read-only):**
   runtime roles are read-only on `RepositoryConnection`
   (`has_table_privilege(reviewrouter_web, ..., INSERT) = false`;
   only the legacy owner role can write). The canonical ACL revokes the write in
   `scripts/run-codex-rotating-release-migration.mjs` (the `REVOKE INSERT, UPDATE,
DELETE ... RepositoryConnection` line) on purpose. The GitLab wizard writes the
   inventory from the web process after it has already changed GitLab
   (`gitlab-installation-inventory.ts`, `gitlab-connect.ts`), and the Postgres test
   runs as admin, so the gap was invisible. The wizard cannot succeed on production.
   Fixing it changes the database authority model, which is an architecture
   decision for the owner (stop condition below).
4. **GitLab blocker B0 (real service):** gitlab.com refuses to run pipelines on
   the owner's account until "Verify your identity to run this pipeline" is done
   (the pipeline fails with 0 jobs and that message). Only the owner can complete
   it. Alternative: a project-level runner on a host the owner approves.
5. The control CI file (`.gitlab/reviewrouter.yml`) is committed by nobody; the
   web default control project `777genius/review-router` is 404 on gitlab.com.
   Provisioning lints with the merged YAML; an invalid lint produces a setup MR
   and the project still counts as installed (`gitlab-installation.ts:265-274`,
   inventory `:70-77`).
6. `ci_config_path` mode replaces the project's own `.gitlab-ci.yml`; the control
   file does not include it (`gitlab-installation.ts:140-177`).
7. The setup branch name carries a timestamp and no existing MR is looked up, so
   a rerun creates a second branch and MR (`gitlab-installation.ts:289-299`,
   `provision-...-project.ts:132-139`).
8. Runtime: `CODEX_CONFIG_TOML` is written and then ignored by `--ignore-user-config`
   (`reviewrouter-gitlab-review.ts:367,439-447`). Working credentials are only
   `OPENAI_API_KEY` (plus `CODEX_MODEL` if `gpt-5.5` is unavailable) or
   `CODEX_AUTH_JSON`. `--model-output <file>` lets publishing be proven without a
   model credential (`:111-114`); the exchange is skipped if neither API URL nor
   ID token is set (`:532-534`).
9. The server does not pin the audience: it uses `body.audience` sent by the job
   (`register-gitlab-integration-routes.ts:169-172`); the returned session is not
   used by the runtime. Security defect to record (a ~3-line fix if approved).
10. The image `ghcr.io/777genius/review-router-gitlab-runtime:v1` is anonymously
    pullable but is a mutable tag rebuilt only from `main` after green CI.

## Test environment

- gitlab.com account: the owner's, signed in in the browser. A NEW disposable
  subgroup `QuantJumpPro-group/rr-e2e-20261213` holds two public/private
  projects: `rr-e2e-control` (control CI file; public, as the real control
  project should be) and `rr-e2e-mr` (the MR project). The wizard is pointed at
  the subgroup, so group-level CI variables never touch `QuantJumpPro-project`.
  Created so far: two projects in `QuantJumpPro-group` (to be moved into the
  subgroup or deleted and recreated before the wizard run).
- Tokens: gitlab.com Free has no usable group/project access tokens (assumption),
  so all tokens are personal tokens of the owner (broader than the test group).
  Mitigation: created only when needed, lifetime covers the whole test window,
  kept in `chmod 600` files under the scratchpad, never printed, revoked at the
  end. The API token for production gets `read_api` only and is created right
  before the production release; if it expires, stop (no extra swap).
- Production is the only place the CI job can reach. The wizard run writes real
  rows for the owner's workspace.

## Decisions needed from the owner (stop points)

- D1: identity verification on gitlab.com (B0), or approve a runner.
- D2: how production may store GitLab inventory (B1). Options, each changes the
  database authority model: (a) narrow SECURITY DEFINER function used only by the
  GitLab install, (b) a column/row-limited grant for the web role restricted to
  `provider = gitlab`, (c) move GitLab inventory out of `RepositoryConnection`.
- D3: model credential for the review step (`OPENAI_API_KEY`), or accept
  publishing proof via `--model-output` only.
- D4: explicit approval for the production release (see order below).

## Phase 1 result (done 2026-12-13, real gitlab.com, disposable subgroup)

Defects found by the first real run and fixed in the PR of this plan:

1. A missing control project produced a broken setup MR and the project counted
   as installed. Now `skipped` / `ci_lint_invalid`, no MR, counted as not installed.
2. Every rerun created a new branch and MR (3 duplicates after 3 runs). Now the
   open setup MR is reused.
3. Direct `ci_config_path` replaced the project's own `.gitlab-ci.yml` silently.
   Now a project with a root pipeline file gets a setup MR that includes ReviewRouter.
4. A foreign `ci_config_path` produced an MR that the project never runs. Now
   `skipped` / `existing_ci_config_path_not_owned`.
5. The control file declared `stages: [review]`, which replaced the default
   stages of any project including it and broke that project's own jobs
   (`chosen stage test does not exist`). The list is gone; the merged pipeline now
   lints valid with both jobs.
6. Appending a second top-level `include:` silently dropped the project's own
   include. Now the include is appended to the project's own list (YAML-aware),
   and the merged file is linted before any branch or variable exists.
7. A skipped project was reported as "ready" in the wizard summary.

Still open (owner decisions, not fixed here): B0 pipeline identity verification,
B1 production database authority for `RepositoryConnection` writes, S7 audience
not pinned by the server.

## Phases (in order)

### Phase 0 - preflight (no production change)

1. Shared runner works (needs D1). Until then phases 0.2, 0.3 and 1 still run.
2. Render the control CI file offline from
   `renderGitLabReviewRouterControlCiConfig`, pin the image to the digest/`:sha-`
   tag, commit it to `rr-e2e-control`, lint it.
3. Run the image on the Hetzner worker (local Docker is not running): start check,
   `codex --version`, record the image digest.

### Phase 1 - provisioning against real GitLab (no production change)

Script in `tmp/`: real `GitLabInstallationGateway` +
`provisionGitLabReviewRouterProject`, stand-in API URL and audience. Assert via
the GitLab API: variables (masked/protected as designed), `ci_config_path` or the
setup MR, clean lint, and these outcomes:

- direct install, then the project's pre-existing `.gitlab-ci.yml` job still runs
  (finding 6; if not, minimal fix: use the setup MR when the file exists);
- another owner's `ci_config_path` gives the documented skip;
- an intentionally missing control project (finding 5: expected defect, fix = a
  per-project failure instead of a broken setup MR);
- a rerun (finding 7: expected duplicate; fix = look up the existing MR/branch).

### Phase 2 - production design fix (needs D2), then the wizard run

2.0 Read-only check that the web role cannot write `RepositoryConnection`
(done, confirms B1). Implement the chosen approach with a Postgres test run
as the real restricted role (not admin).
2.1 Production env (names only): web `REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_PATH`;
api `REVIEW_ROUTER_GITLAB_API_TOKEN`. New keys use the overlay `add` operation.

#### Release gate before the production wizard

Fixes go in small commits with a regression test each, in one Draft PR from a
branch off `main`. Independent read-only review of the diff, fixes, required
checks green (`Quality Gates`, `Dedicated Release Authority PG17 contract`), merge.
Then, after D4 and after reading the deployment registry for pending items:
one batch release of the merged `main` SHA together with the env keys (the
control file pinned to the `:sha-<12>` image of that merge). More than one extra
release means stop and report. Record environment status and evidence in a new
registry task file and the README index.

2.2 After verifying the deployed B1 fix, run the real wizard on production against the subgroup; observe rows
(`GitLabInstallation` active, one selected `RepositoryConnection`).

### Phase 3 - pipeline and exchange

Open an MR in `rr-e2e-mr`: the job starts, the ID token reaches production, the
exchange returns a session, the job reaches the model step. Each failure is
recorded with the exact (masked) job log line.

### Phase 4 - review comment

4.0 Publishing without a model: run the image with the real MR's CI variables and
`--model-output fixture.json`; assert inline discussion positions and that a
second push updates the same note (no duplicates).
4.1 With a credential (D3): the real review. Do not use the owner's local Codex
login (rotating refresh token).

### Phase 5 - cleanup

Cleanup (reported honestly): revoke every token immediately after the last use;
delete the subgroup; verify `GET /groups/QuantJumpPro-group/variables` has no
`REVIEWROUTER_*`; delete the test `GitLabInstallation` row by id (cascade, only
with owner approval after checking that Restrict relations have 0 rows); the
production keys `REVIEW_ROUTER_GITLAB_API_TOKEN` and the control path are `unset`
in the next batch release and listed in the registry as a remaining step, because
overlay values stay in host custody until then.

## Acceptance

1. Phase 1 assertions pass on real gitlab.com for direct install, setup MR,
   foreign `ci_config_path`, missing control project and rerun.
2. The production exchange returns a session for a real MR pipeline.
3. Publishing is proven (4.0), and either a real review exists (4.1) or the
   missing credential is documented with phase 0-3 evidence.
4. Every defect found has a test; PR merged on green required checks; registry
   holds the real deployed revision and evidence.
5. Cleanup list complete and reported.

## Stop conditions

- Any fix beyond roughly 600 lines or any change to the database authority model
  without D2.
- The identity verification (D1) or a credential (D3) is missing for a step that
  needs it.
- A token expires before the production release.
