# GitLab account connections and managed reviews: deployment

- Task ID: `2026-12-13-gitlab-account-connections`.
- Goal: connect a GitLab.com account, select a project, and publish automated
  reviews and inline comments as its ReviewRouter project service account.
- Affected targets: Web, API, worker, database, GitLab OAuth registration, and the
  published GitLab CI runtime image and include.
- Implementation: [PR #1110](https://github.com/777genius/review-router-ai/pull/1110),
  based on [#1109](https://github.com/777genius/review-router-ai/pull/1109)
  and [#1107](https://github.com/777genius/review-router-ai/pull/1107).
- Implementation reference: `075d9926a3e0b1b80cce2b58a11298784a681ae9`;
  merged to main as `6d4af92de` (#1110 squash); engine #417 merged as `4a7675c6` and pinned in `deploy/gitlab/review-engine.commit`.
- Dependencies: [GitLab install handoff](2026-12-13-gitlab-install-real-run.md)
  and [account connection plan](../plans/2026-12-13-gitlab-account-connections.md).
- Last updated: `2026-12-18`.

## Environment status

| Environment | Status    | Actual version | Last verified (UTC) | Remaining evidence                                                                                                                                                     |
| ----------- | --------- | -------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging     | `pending` | Not verified   | Not verified        | No deployed end-to-end qualification.                                                                                                                                  |
| production  | `partial` | `6d4af92de` | 2026-12-18 | Account connection and discovery verified live; protected model review, setup MR and runtime image binding still open (see Rollout evidence 2026-12-18). |

`pending` is not evidence that an environment is absent or that a deployment
was attempted. No release is authorized by this record alone.

## Applicability and prerequisites

- Finish the model authority path and renewal lifecycle, obtain review and
  required checks for the exact release revision, and qualify one complete
  disposable-project user journey. Do not substitute a fixture model or a
  manually supplied token for that acceptance.
- Resolve the [CI credential custody hold](../plans/2026-12-13-gitlab-account-connections.md#gitlab-ci-custody-and-model-authority-qualification):
  arbitrary project-defined jobs can receive an unprotected masked variable,
  so the existing encrypted publisher file and key do not isolate the bot
  credential from other jobs. The model path also needs a trusted run boundary.
  A protected-branch pipeline with typed inputs has a draft implementation;
  production role and full end-to-end qualification remain open.
- Reconcile the predecessor handoff and migrations `000175` through `000188`,
  their runtime grants, and the target database ownership before rollout.
  Migration `000179` adds an immutable, non-secret protected-CI receipt; the
  API read and worker capture grants and their ownership checks must be
  qualified against actual deployment roles before activation.
- The canonical Hetzner ACL reserves OAuth ciphertext for Web. API and worker
  receive only the non-secret authorization and provisioning columns needed
  to resolve a scope; migration `000185` adds a project-scoped worker custody
  and refresh path that must be qualified on the target before activation. The webhook inbox uses a
  narrow owner-controlled routine to take its row locks without direct API
  UPDATE access; qualify its post-ACL grant on the target. Consequently the superuser PostgreSQL fixtures do **not** establish
  that this path works under production roles. Implement and qualify narrowly
  scoped custody and locking for API and worker before enabling the setting;
  do not resolve this by handing either role unrestricted OAuth credentials.
- Migration `000183` fences an uncertain GitLab webhook creation. On an
  ambiguous result, list the exact project callback first; never blindly
  repeat a create while its pending marker remains set. The Web role needs its
  existing update authority over the provisioning row.
- Migration `000180` introduces server-encrypted project bot credentials. Review
  its Web write and API read privileges against the actual deployment role
  bootstrap and renewal procedure before activation; the protected installer is
  connected in the draft but unattended rotation is not yet complete. The API and Web
  must use the same existing server token encryption key, without exposing it to CI.
  The canonical runtime grant must restore the migration's restricted custody
  ACL after its blanket grant; its production-like PostgreSQL contract checks
  that worker cannot read or write this table.
- The worker's protected dispatcher uses the existing protected-review setting,
  GitLab OAuth client configuration and a pinned GitLab runtime image. Keep the
  setting disabled until event ingress, model authority, database grants and a
  real end-to-end review have been qualified together with the API.
  [GitLab job 18941249296](https://gitlab.com/quantjumppro-group/rr-e2e-20261213/rr-e2e-mr-20261213/-/jobs/18941249296)
  tested worker composition, provider routing, draft admission and PostgreSQL
  fixtures on `630c3e6fe`: 112 tests passed, one live-provider test was skipped,
  and worker and auth typechecks passed. This is not production E2E evidence.
- The draft account-gateway authorization route additionally requires an
  operator-owned `REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON` array
  binding the exact immutable `image`, `imageSourceCommitSha`,
  `producerActionCommitSha`, `producerRuntimeCommitSha`, and registered
  `producerReleaseId`. Image source and producer source are separate repositories
  and must not be assumed to have the same commit. This mapping is trusted configuration, not a signature
  verifier: create it only from a successfully verified image provenance and a
  separately qualified GitLab producer implementing that exact protocol. The
  current GitLab runtime does not yet implement the V2 producer, so do not
  populate the mapping or enable the route for this draft.
- The GitLab diff-size reader was exercised against a disposable real merge
  request and a temporary project service account in [job 18949742737](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/jobs/18949742737).
  It reported the expected two additions and zero deletions. The temporary
  account, token, variable and branches were removed. This checks provider
  access and counting only; it is not a complete model review.
- GitLab interprets slash commands in note text. On a disposable merge request,
  a control comment from a temporary project service account applied a label,
  while a model-style inline comment escaped by the publisher did not. A
  fenced code example remained unchanged. Both the creation and update paths
  passed in [job 18952331493](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/jobs/18952331493)
  and [job 18952454093](https://gitlab.com/quantjumppro/rr-custody-ci-1797247056162/-/jobs/18952454093).
  These use a fixture finding, not a complete model review.
- Configure the GitLab.com product OAuth client separately from sign-in:
  `GITLAB_CONNECTION_CLIENT_ID`, `GITLAB_CONNECTION_CLIENT_SECRET`,
  `AUTH_SECRET`, and `REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY`. Register the exact
  public Web callback `/api/connections/gitlab/callback`. Store secrets only
  in the normal deployment secret mechanism; never in this record or CI logs.
- Confirm the API's configured GitLab OIDC audience matches the installed
  CI include, the control file is publicly accessible, and the runtime image
  contains the release revision. Verify anonymous image access as required by
  [the image runbook](../../deploy/gitlab/README.md).

## Ordered rollout

1. Follow the [release process](../operations/07-environments-and-release-management.md)
   and predecessor handoff to qualify the exact merged revision and apply
   migrations and grants before starting dependent Web and API code.
2. Publish and verify the corresponding GitLab runtime image and include;
   reconcile the actual image digest and source revision rather than assuming
   the mutable `v1` tag is current. Require a successful image workflow that
   verifies its signed provenance for that exact source and digest. The draft
   workflow change itself has not yet run on a merged release and does not
   establish that the model-run admission or full review is qualified.
3. Configure the product OAuth registration and verify its callback and
   encryption prerequisites without exposing credentials.
4. On a disposable GitLab project, connect a real account, discover and select
   its repository, merge any setup MR and finish setup, then run a real model
   review. Verify both the summary and line-specific comment are authored by
   the intended project service account; check refresh, revocation and renewal.
   Record source, environment, image digest, MR and job evidence before widening.

## Retry, partial completion and rollback

Inspect the existing project receipt, setup MR, variables, encrypted secure file
and service account before retrying an installation; do not create duplicates or
replay a pending rotation. Follow the release rollback process for services and
image. Database migrations and GitLab-side resources may remain after rollback;
reconcile them explicitly and do not erase user data or credentials blindly.

## Execution log

| Time (UTC)   | Environment          | Operator   | Version      | Result                   | Next action                                                   |
| ------------ | -------------------- | ---------- | ------------ | ------------------------ | ------------------------------------------------------------- |
| Not executed | staging / production | Unassigned | Not verified | No deployment attempted. | Complete the prerequisites and record exact release evidence. |

## Rollout evidence 2026-12-18 (production)

- Released `6d4af92de` with `deploy/hetzner/release.sh`: host build, pgBackRest
  backup `20261218-072244F`, migrations 000175-000193 applied (ledger 207),
  canonical ACL and grants, fleet swap of web, API, worker and scan from
  `9fc82926`, `verify` passed (all four on the new revision, runtime privileges
  pass for API, worker and web, `ready` 200).
- Web received `GITLAB_CONNECTION_CLIENT_ID` and `GITLAB_CONNECTION_CLIENT_SECRET`
  (product OAuth application, callback `/api/connections/gitlab/callback`,
  scopes `api` and `read_api`, separate from the sign-in client). Values live in
  the host secret store, not here. API and worker did not receive them.
- Live check: signed in, connected a real GitLab.com account (`Connect GitLab
  account`, consent screen, redirect back with `gitlabResult=connected`), and
  repository discovery listed 50 projects. Nothing was installed by this action.
- Not done, gating further activation: `REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED`
  stays off and `REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON` is unset until a
  signed runtime image for the pinned engine exists and the V2 producer is
  qualified; setup MR on a disposable project and a real model review are pending.
- Deferred review findings (no change needed to ship): after disconnect the row keeps
  the old external user id, so connecting a different GitLab account reports an owner
  conflict; the GitLab token is not revoked on disconnect (short-lived, the UI tells
  the user to revoke in GitLab). Runtime image: the legacy `codex` stays on PATH and
  the managed one is installed under a separate path.
- Rollback: restore `*-before-ovl-*` containers per `deploy/hetzner/README.md`; migrations
  are additive and are not reverted.
