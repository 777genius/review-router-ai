# GitLab install: first real run fixes - deployment

- Task ID: `2026-12-13-gitlab-install-real-run`.
- Goal: the GitLab install path behaves correctly on a real gitlab.com project
  (no broken or duplicate setup MRs, the project's own pipeline is never
  replaced or broken).
- Affected services/targets: Web (install provisioning runs in the web process). No migration, no configuration.
- Plan: [GitLab e2e qualification](../plans/2026-12-13-gitlab-e2e-qualification.md).
- Implementation PR: Draft, branch `fix/gitlab-install-real-run-20261213`.
- Dependencies: none for these fixes. The GitLab wizard still cannot finish on
  production until the database authority for `RepositoryConnection` writes is
  decided (see the plan, B1), and real pipelines need the owner's gitlab.com
  identity verification (B0).
- Last updated: `2026-12-13`.

## Environment status

| Environment / target | Status    | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker                                                                                             |
| -------------------- | --------- | ------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending` | Not verified                    | Not verified        | No staging stand is used for this task.                                                                                    |
| production           | `pending` | Not deployed                    | Not verified        | Verified against real gitlab.com (7 scenarios, see the plan). Not released: ship with the next coherent batch after merge. |

`pending` means no verified completion is recorded. A merge or green CI alone is
not `deployed`.
