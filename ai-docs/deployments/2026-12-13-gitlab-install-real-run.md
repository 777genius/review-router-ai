# GitLab install: first real run fixes - deployment

- Task ID: `2026-12-13-gitlab-install-real-run`.
- Goal: the GitLab install path behaves correctly on a real gitlab.com project
  (no broken or duplicate setup MRs, the project's own pipeline is never
  replaced or broken).
- Affected services/targets: Web (install provisioning runs in the web process). No migration, no new configuration.
- Plan: [GitLab e2e qualification](../plans/2026-12-13-gitlab-e2e-qualification.md).
- Implementation PR: Draft, branch `fix/gitlab-install-real-run-20261213`.
- Dependencies: the control project's `.gitlab/reviewrouter.yml` must be
  regenerated and committed before this ships. The new render has no `stages:`
  list (the old one broke every including project with "chosen stage test does
  not exist"), so control projects created by the previous version keep the
  broken file until it is refreshed. The GitLab wizard still cannot finish on
  production until the database authority for `RepositoryConnection` writes is
  in place (see the plan, B1, decision: a narrow database function).
- Last updated: `2026-12-13`.

## Remaining steps

1. Regenerate and commit `.gitlab/reviewrouter.yml` in the control project
   (the wizard's control-project step or a manual commit of the rendered file).
2. Ship the merged revision with the next coherent batch.
3. Verify on a real project: no setup merge request when the include is already
   present, and a project with its own `.gitlab-ci.yml` gets one merge request
   that passes `ci/lint`.

## Environment status

| Environment / target | Status    | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker                                                                                             |
| -------------------- | --------- | ------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending` | Not verified                    | Not verified        | No staging stand is used for this task.                                                                                    |
| production           | `pending` | Not deployed                    | Not verified        | Verified against real gitlab.com (7 scenarios, see the plan). Not released: ship with the next coherent batch after merge. |

`pending` means no verified completion is recorded. A merge or green CI alone is
not `deployed`.
