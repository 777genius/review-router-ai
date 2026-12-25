# Self-managed GitLab: manual E2E

Manual, not in CI. Run before turning the flag on for anyone.

## Setup

- A throwaway GitLab CE 19.0+ (and one unlicensed EE) on a separate host with public DNS, a public certificate and port 443, plus its own runner.
- A new release binding with `"supportsSelfManaged": true` on web, API and worker.
- Web, API and worker: `REVIEW_ROUTER_GITLAB_INSTANCES_ENABLED=1` and `..._DENIED_CIDRS` with our own public addresses. Web also: `..._ALLOWED_USERS` with the test user only (only web reads it).
- `raw.githubusercontent.com` and `ghcr.io` reachable from the instance and runner.

## OAuth path

1. `/setup/gitlab/instance`: enter the URL, choose the OAuth app. Check the warning about runner administrators is visible.
2. App registered by an instance admin, then one by a non-admin. A second user sees only the admin's app.
3. Root group Owner connects a project, then a second Maintainer connects another one.
4. Open a merge request: published review, job on the own runner.
5. Change the runtime image: the review branch updates itself. Rotate the publisher token.
6. Dashboard shows the project status, "Refresh GitLab access" lists the roles.
7. Disconnect: access ends at once.
8. Connect GitLab.com at the same time with a project that has the same numeric id: nothing crosses over.

## Basic setup

1. Same page, choose Basic setup. Limits and the runner warning appear above the token fields.
2. Install one project with a separate review token. The CI file or `ci_config_path` uses `include: remote`, never `include: project:`.
3. Seed `CODEX_AUTH_JSON` with the shown command (its `--gitlab-url` is the instance).
4. Open a merge request: published comment.

## Off state

With the flag off, or for a user outside the allowlist: no "Connect your own GitLab" button, `/setup/gitlab/instance` is not found, `/setup/gitlab` returns to the repositories page.

The allowlist does not stop connected instances. To stop them, set `REVIEW_ROUTER_GITLAB_INSTANCES_ENABLED=0` on web, API and worker.

## Cleanup

Remove the test hosts, runners and tokens.
