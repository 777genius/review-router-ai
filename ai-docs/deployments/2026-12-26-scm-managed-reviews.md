# Managed SCM reviews and self-managed GitLab registration

- Task ID `2026-12-26-scm-managed-reviews`
- Goal — Show the effective review configuration and publication status, allow authorized repository changes and connect self-managed GitLab through a personal OAuth application.
- Targets — web, API, worker, PostgreSQL schema and runtime grants.
- [Plan and acceptance matrix](../plans/2026-12-26-scm-onboarding-and-managed-reviews.md). Development baseline `d1ba2a609`. Implementation on local branch `feat/scm-managed-reviews`. No release selected.
- Dependencies — [GitLab account connections](2026-12-13-gitlab-account-connections.md) and [repeat review verification](2026-12-26-webhook-lock-gitlab-rereview.md).
- Last updated 2026-12-26.

## Environment status

| Environment / target | Status      | Actual deployed version / image                            | Last verified (UTC) | Evidence / next step / blocker                                             |
| -------------------- | ----------- | ---------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------- |
| Temporary Hetzner    | In progress | Development snapshot current2 with API probe fix 9d2701372 | 2026-12-26          | Self-managed project installed. Review V2 activated. Awaiting live review. |
| production           | `pending`   | Unknown                                                    | Pending             | Await release qualification                                                |

## Applicability and prerequisites

Record the exact candidate SHA, trusted image digests and previous versions per environment. Verify active installations and producer bindings, available runner capacity, callback origins and dedicated test identities. Preserve the current trusted images used by existing branches. Keep the public Basic template and operator CLI until [consumer reconciliation](../operations/18-gitlab-basic-migration.md) is complete.

## Ordered rollout

1. Follow the [release process](../operations/07-environments-and-release-management.md). Back up the database before schema changes. Rehearse the additive migrations and runtime ACL changes on PG17, with the intended migration role.
2. Apply the registration-attempt schema and restricted GitLab evidence function before the new web process starts. Confirm runtime roles can perform only their intended operations. Verify existing personal clients and instance defaults are unchanged.
3. Update API, worker and web through the approved release process. Check instance settings and image support consistently across roles. Verify revision labels, readiness, no restarts or grant errors and correct routing for an existing GitHub installation.
4. On isolated projects, confirm self-managed consent with a personal application and an existing application, GitLab.com hosted execution, GitHub App execution, authorization, pause, and actual usage. Confirm that repeating a review reuses the open discussion. Record the matrix and any unverified items before promotion.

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

The disposable database was checked for the single expected repository before configuring the five global capabilities through the safety management service. The worker independently established the five project policies and activated the hosted lane in `v2_active` mode. The hosted GitHub App and GitLab.com integration slots have inert test values. They cannot establish live coverage of those services.

All remaining matrix items are unverified on the live candidate. No production promotion, public Action update or Basic retirement is authorized by this evidence.
