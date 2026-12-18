# GitLab install: first real run fixes - deployment

- Task ID: `2026-12-13-gitlab-install-real-run`.
- Goal: the GitLab install path behaves correctly on a real gitlab.com project:
  no broken or duplicate setup merge requests, the project's own pipeline is
  never replaced or broken, the review token is not written into projects that
  were refused.
- Affected services/targets: Web (install provisioning runs in the web process).
  No migration, no new configuration. GitLab is not enabled on production yet, so
  no production project was installed by the previous version.
- Plan: [GitLab e2e qualification](../plans/2026-12-13-gitlab-e2e-qualification.md).
- Implementation PR: [ReviewRouter #1107](https://github.com/777genius/review-router-ai/pull/1107), Draft until required checks are green.
- Implementation reference: not merged yet.
- Dependencies: the control project's `.gitlab/reviewrouter.yml` must be
  regenerated and committed before this ships. The new render has no `stages:`
  list (the old one broke every including project with "chosen stage test does
  not exist"), so a control project created by the previous version keeps the
  broken file until it is refreshed. The wizard cannot finish on production
  until the database authority for `RepositoryConnection` writes is in place
  (plan, B1; decision: a narrow database function, separate delivery).
- Last updated: `2026-12-13`.

## Environment status

| Environment / target | Status    | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker                                                                                                            |
| -------------------- | --------- | ------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending` | Not verified                    | Not verified        | No staging stand is used for this task.                                                                                                   |
| production           | `pending` | Not deployed                    | Not verified        | Verified on real gitlab.com (7 scenarios, 2026-12-13, branch revision `e856841bc`; scenario 7 rerun separately). Not released: see steps. |

`pending` means no verified completion is recorded. A merge or green CI alone is
not `deployed`.

## Applicability and prerequisites

- Only the GitLab wizard path is affected. GitHub installs are untouched.
- A project with its own root `.gitlab-ci.yml` gets one setup merge request that
  adds the ReviewRouter include next to what it already includes. A project
  without a root file gets `ci_config_path` set directly. A project that runs
  another pipeline file is skipped with a visible reason.
- Group variables (which carry the review token to every project below the
  group) are written only after at least one project is proven installable.

## Ordered rollout

1. Identify every project that includes the shared file or uses it as its CI
   configuration. Render the proposed control file on a candidate ref. For each
   consumer, lint its effective pipeline against that ref and record the result.
   If its custom stages omit `test`, have the project owner add that stage and
   verify the resulting pipeline before refreshing the shared file.
2. Merge #1107 after the required checks pass. Manually commit the validated
   rendered content to `.gitlab/reviewrouter.yml` in the control project.
3. Ship the merged revision with the next coherent batch
   (`deploy/hetzner/release.sh all <sha> --apply`; ordinary code deployment).
4. Verify on a real project (below).

## Verification and completion

Real gitlab.com run (disposable subgroup, 2026-12-13, branch revision `e856841bc`):

- Own root file without include: one MR, merged file lints valid, jobs
  `reviewrouter:review` and `own-job`; a rerun reuses the same MR.
- Own root file with an existing `include:` list: the MR keeps the project's
  include and adds ours, lint valid, both jobs present.
- Control project missing: skipped (`ci_lint_invalid`), no MR, no variables.
- Foreign `ci_config_path`: skipped (`existing_ci_config_path_not_owned`).
- No root file: `ci_config_path` set to the control file.
- Custom `stages:` without `test`: skipped (`ci_lint_invalid`), nothing created.
- Not exercised on real gitlab.com: replacing a stale own merge request, the
  deferred group token write, a project that already runs the control file
  without edit rights. These are covered by unit tests only.

After release, on production: run the wizard against a disposable project and
confirm the same outcomes. Not done yet.

## Retry, rollback and cleanup

- Web-only change: roll back by releasing the previous revision. Merge requests
  and variables created by an install are not removed by a rollback.
- Disposable GitLab objects from the qualification run (subgroup, tokens,
  merge requests) are removed by the owner of that run; this is tracked in the
  plan, not here.

## Related links

- [GitLab e2e qualification plan](../plans/2026-12-13-gitlab-e2e-qualification.md).
- [ADR-027](../decisions/027-provider-neutral-scm-gitlab.md), amended on 2026-12-13.

## Execution log

- 2026-12-13: implemented, reviewed twice, verified on real gitlab.com. Not
  released.
