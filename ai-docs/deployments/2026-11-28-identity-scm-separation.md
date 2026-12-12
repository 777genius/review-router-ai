# Identity and existing SCM authority: deployment

- Task ID: `2026-11-28-identity-scm-separation`.
- Goal: a GitLab-authenticated person can use the GitHub connection already owned by the same local user, subject to the existing token and repository permission checks.
- Affected service: Web dashboard authorization.
- Implementation: [PR #1033](https://github.com/777genius/review-router-ai/pull/1033), source checkpoint `9e885a6da19e2c85ae07f9709df73128c86820aa`; the eventual release must contain the final reviewed PR tree.
- Last updated: `2026-12-12`.

## Environment status

| Environment | Status      | Actual version / image | Evidence / next step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------- | ----------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging     | `pending`   | Not verified           | Select an authorized release containing the final PR and verify its dashboard authorization.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| production  | `installed` | RR `5fc2a884`          | Source is included in the running fleet (revision 5fc2a884, 2026-12-11); actual evidence: [adoption rollout](2026-12-04-shared-identity-adoption.md#production-rollout-2026-12-11-actual) (owner's real GitHub sign-in through Identity; no completed GitLab sign-in, no real sign-in of the 11 migrated owners). Task-specific live verification: steps 3-5 (GitLab sign-in using an existing GitHub grant, GitLab-only refusal, no GitHub-login admin override for GitLab, rejection of contradictory GitHub subjects) remain unverified. |

Source review and PR CI are implementation evidence. Neither establishes an
installed or qualified environment.

## Scope and prerequisites

This is ordinary code rollout under the existing
[release process](../operations/07-environments-and-release-management.md).
It adds no migration, account-linking endpoint, configuration, provider secret or
activation flag. Existing local `User` and external-identity bindings retain
ownership. A current separately owned GitHub token, live repository permissions
and the existing installation checks remain mandatory.

This bounded R1 change does not activate the central Identity service, a new
Keycloak broker, migration of legacy owners or any later R2–R6 capability.
Those keep their own qualification and release prerequisites in the
[Identity integration plan](../plans/2026-11-26-unified-identity-and-scm-connections.md).

## Ordered rollout and verification

1. Confirm the selected reviewed release contains the final PR #1033 tree and
   its successful required checks. Reconcile all applicable existing deployment
   tasks for the selected environment before starting its normal release.
2. Deploy the Web service through that release procedure. Record its actual
   source/image, environment and operator evidence; no schema or activation
   operation is needed for this task.
3. Use an authorized test account already linked to both source identities that
   has no owner or administrator role in the target workspace. Confirm the
   workspace mutation gate denies this account, then verify GitLab sign-in can
   use its existing GitHub grant only when the current token, repository
   permission and installation checks allow the operation. This exercises the
   linked GitHub permission path without the workspace administrator allowance.
4. Verify a GitLab-only local account cannot obtain GitHub repository authority
   from supplemental session fields or another user's grant. Verify the legacy
   GitHub-login administrator override does not apply to GitLab authentication.
5. Verify ordinary GitHub sign-in still works, and contradictory canonical and
   supplemental GitHub subjects are rejected. Record each observed outcome
   before setting that environment to `deployed`.

The existing focused dashboard, repository-access, setup-recovery and Skills
tests cover these source boundaries. Environment checks must use approved test
accounts; a unit fixture is not live-provider or production evidence.

## Resume and rollback

Read the actual installed version and previous outcomes before resuming. Do not
repeat account linking or create provider grants merely to retry this rollout.
Use the release runbook to restore the prior Web artifact if authorization
regresses. No database rollback or data conversion is introduced here. Preserve
local identity ownership, tokens and audit evidence throughout.

## Execution log

No environment deployment was executed for this task. Record the actual
environment, source/image, timestamp and durable verification links here when
the ordinary release is performed.
