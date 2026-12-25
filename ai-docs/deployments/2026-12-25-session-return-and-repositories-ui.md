# Session return and Repositories page: deployment

- Task ID: `2026-12-25-session-return-and-repositories-ui`.
- Goal: a page left open past the five-minute Identity session returns by itself instead of showing the sign-in form or "access is no longer available". The Repositories page has an aligned toolbar and quiet status counts, and its sources live in the Add workspace dialog.
- Affected target: Web. A separate Identity realm setting is an owner decision (below).
- Implementation: [#1147](https://github.com/777genius/review-router-ai/pull/1147), merged as `f8b25265`.
- Dependencies: none.
- Last updated: `2026-12-25`.

## Environment status

| Environment / target | Status      | Actual deployed version / image | Last verified (UTC) | Evidence / next step                                                                         |
| -------------------- | ----------- | ------------------------------- | ------------------- | -------------------------------------------------------------------------------------------- |
| Staging / Web        | `pending`   | Not verified                    | Not verified        | Ship with the next Web release batch.                                                        |
| Production / Web     | `installed` | RR `f8b25265`                   | 2026-12-25          | See the [batch record](2026-12-25-batch-f8b25265.md). The checks below are not recorded yet. |

## Applicability and prerequisites

Ordinary Web code rollout. No migration, configuration change or feature flag. Session lifetime and session checks are unchanged.

## Ordered rollout

1. Merge through the normal PR process.
2. Include it in the next Web release ([release process](../operations/07-environments-and-release-management.md)).

## Owner decision (not part of this code change)

A return without a click works only while the Identity SSO session lives. Read on production on 2026-12-25: Keycloak realm `identity` has SSO Session Idle 1800 s and SSO Session Max 28800 s, with no per-client override. After 30 minutes without a ReviewRouter navigation the sign-in form is therefore still shown.

To cover the whole eight hours, set Realm settings, Sessions, SSO Session Idle to 8 hours (`ssoSessionIdleTimeout=28800`). The realm is shared, so an unattended browser could re-enter any of its consumers without a click until SSO Session Max. Not applied.

## Verification and completion

- Leave Statistics, Usage or Reviews open for over five minutes (under 30), then focus the tab or select Refresh: the page returns to itself with fresh data.
- After the same pause open Repositories: only "Signing you back in..." may appear, never the GitHub and GitLab buttons.
- Repositories: search and both selects share one row; Add workspace lists the connected sources with Refresh repositories and Manage.

## Retry, partial completion, and rollback

Web-only; roll back by redeploying the previous Web image. No data is written by this change.

## Execution log

| Time (UTC)       | Environment | Operator | Actual version / image | Step and observed result | Next action           |
| ---------------- | ----------- | -------- | ---------------------- | ------------------------ | --------------------- |
| 2026-12-25 12:16 | production  | Operator | RR `f8b25265`          | Installed, `ready=200`.  | Run the verification. |
