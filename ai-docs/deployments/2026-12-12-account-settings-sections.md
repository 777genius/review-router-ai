# Account settings sections: deployment

- Task ID: `2026-12-12-account-settings-sections`.
- Goal: the account area looks and works like the dashboard: a section menu on
  the left (Account, Sign-in & security, Repositories) and one place for what
  used to be the separate `/account` and `/connections` pages.
- Affected services/targets: Web only. No migration, no new configuration, no
  change to Identity or Keycloak.
- Implementation PR: [ReviewRouter #1102](https://github.com/777genius/review-router-ai/pull/1102), merged as `2466846c`.
- Implementation reference: shipped as part of `6566d34c108058687aadc20eab0a66277bb61f7c` (contains `2466846c`).
- Dependencies: [Account page and login-method management](2026-12-12-account-page-login-methods.md)
  (deployed). The Identity links `signing-in` and `device-activity` are pages of
  the stock Keycloak account console, next to the already used `linked-accounts`.
- Last updated: `2026-12-12`.

## Environment status

| Environment / target | Status      | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------- | ----------- | ------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`   | Not verified                    | Not verified        | No staging stand is used for this task.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| production           | `installed` | RR `00184c62`                   | 2026-12-12 21:07:06 | Released with `release.sh all 6566d34c --apply` (2026-12-12); web, api, worker and scan run on `6566d34c` without restarts, `ready=200`. Signed in as the owner: `/account`, `/account/security` and `/account/repositories` render with the section menu (GitHub CONNECTED, 388 repositories, synced 20 hours ago; GitLab NOT CONNECTED); the three Identity buttons open the linked-accounts, signing-in (password and authenticator setup) and device-activity pages; `/connections` answers 404. Copy tweak ("Password & two-factor") shipped later in `00184c62` via `release.sh all 00184c62 --apply`: web, api, worker, scan running without restarts, `ready=200`, `/account/security` 200, `/connections` 404. |

`pending` means no verified completion is recorded. A merge or green CI alone is
not `deployed`.

## Applicability and prerequisites

- Routes: `/account` (overview), `/account/security` (Identity links, shared
  Identity deployments only) and `/account/repositories` (GitHub consent and
  GitLab, with sync status). `/connections` is removed; the GitHub consent
  redirect now returns to `/account/repositories?result=...`. No redirect is recorded for old `/connections` bookmarks; they return 404 and users must open `/account/repositories`.
- Natively deployed (self-hosted) ReviewRouter has no Identity: the menu shows
  Account and Repositories only.
- Repository access, consent forms and API routes are unchanged.

## Ordered rollout

1. Release the merged commit with `deploy/hetzner/release.sh all <sha> --apply`
   (ordinary code deployment; no migration, no configuration).
2. Verify the checks below on production.

## Verification and completion

On production, signed in as the owner:

- `/account`, `/account/security`, `/account/repositories` render with the left
  menu; the menu highlights the current section; on a narrow window it becomes
  a row of chips.
- The three Identity buttons open the Keycloak linked-accounts, signing-in and
  device-activity pages.
- "Connect GitHub" still starts the GitHub consent and returns to
  `/account/repositories?result=...`; `/connections` answers 404.
- The profile menu "Account settings" opens `/account`.

The signed-in observations above were reported at 19:22:11 UTC on `6566d34c`. Narrow-screen navigation, profile-menu navigation, the consent return and the signed-in copy on `00184c62` still need verification.

## Retry, partial completion, and rollback

Web-only change: roll back by deploying the previous release; nothing persistent
changes.

## Related links

- [Release process](../operations/07-environments-and-release-management.md).
- [Frontend workflow](../design/frontend-workflow.md).

## Execution log

| Time (UTC) | Environment | Operator | Actual version / image | Step and observed result | Evidence | Next action |
| ---------- | ----------- | -------- | ---------------------- | ------------------------ | -------- | ----------- |
