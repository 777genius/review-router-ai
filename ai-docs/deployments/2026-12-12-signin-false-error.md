# Sign-in false error: deployment

- Task ID: `2026-12-12-signin-false-error`.
- Goal: a browser that already has a session no longer sees "Sign-in didn't
  finish" after a repeated sign-in (double click, or the automatic return plus a
  click).
- Affected services/targets: Web only. No migration, no configuration.
- Implementation PR: Draft, branch `fix/signin-false-error-20261212` (stacked on the FAQ branch until [#1103](https://github.com/777genius/review-router-ai/pull/1103) merges).
- Implementation reference: `64ce4be4f27d237f1c0791e9931ef47e0733b072` (sign-in fix) and `9fc82926aac91b18eb6547d0d4dc95d190ce2d14` (security page).
- Dependencies: none.
- Last updated: `2026-12-12`.

## Cause

A callback that arrives while a valid session cookie exists does not issue a
new session, so the callback wrapper treats it as a failure and sends the
browser to the sign-in page with `error=SignInFailed`, while the first session
stays valid. Reproduced on production with one click: a fresh session, Identity
SSO ended, then "Continue with GitLab".

## Environment status

| Environment / target | Status     | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker                                                                                                                                                                                                               |
| -------------------- | ---------- | ------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`  | Not verified                    | Not verified        | No staging stand is used for this task.                                                                                                                                                                                                      |
| production           | `deployed` | RR `9fc82926`                   | 2026-12-12          | `release.sh all 64ce4be4 --apply`; web, api, worker and scan run without restarts, `ready=200`. The same scenario that showed the error before now ends on the dashboard. The callback still logs one library failure server side by design. |

## Account security page

The "Password & two-factor" row was removed from `/account/security` in `9fc82926` (released with `release.sh all 9fc82926 --apply`; web, api, worker and scan run without restarts, `ready=200`). Reason: no Identity user has a password and every sign-in is brokered through GitHub or GitLab, which skips the Keycloak OTP step, so the row protected nothing. Verified signed in: the page lists only Linked accounts and Devices. The shared Identity account console is unchanged for other projects. A real second factor would need a post login flow on the brokers in Keycloak (not done).

## Remaining

The sign-in page still shows the form to a signed-in visitor who opens it
without an error; only the error case redirects, so a redirect loop with pages
that reject the session is not possible.
