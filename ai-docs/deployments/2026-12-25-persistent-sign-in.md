# Persistent sign-in: deployment

- Task ID: `2026-12-25-persistent-sign-in`.
- Goal: people stay signed in across days, closed browsers and Web restarts, without periodic redirects through sign-in.
- Affected services/targets: Identity application, one Keycloak client, database (migration `000196_auth_session_renewal`), Web. API and worker only take the ordinary matching image.
- Implementation PR/issue: [#1153](https://github.com/777genius/review-router-ai/pull/1153); Identity [#38](https://github.com/agent-teams-ai/identity/pull/38).
- Implementation reference: the PR head commit; not proof of merge or release.
- Dependencies: the Identity PR released first. Migration `000195` ([GitLab namespace workspaces](../plans/2026-12-25-gitlab-namespace-workspaces.md)) is on main before this one and brings its own rollout steps.
- Last updated: `2026-12-25`.

## Environment status

| Environment / target | Status    | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker |
| -------------------- | --------- | ------------------------------- | ------------------- | ------------------------------ |
| staging              | `pending` | Not verified                    | Not verified        | Follow the ordered rollout.    |
| production           | `pending` | Not verified                    | Not verified        | Follow the ordered rollout.    |

`pending` means no verified completion is recorded. Use the [status contract](README.md#status-contract).

## How it works

One Identity proof still lasts at most five minutes. With `IDENTITY_PERSISTENT_SIGN_IN=enabled` the sign-in also asks for `offline_access`, and Web stores that refresh token on the `AuthSession` row, encrypted with `REVIEW_ROUTER_TOKEN_ENCRYPTION_KEY` and bound to that row. When a proof is missing or in its last minute, the next request exchanges the token, asks Identity for a new proof and extends the same session.

- Keycloak ends the whole sign-in when a rotated token is presented twice, so an exchange needs a 30 second claim on the row; the rotated token is saved before the next step.
- Only `invalid_grant` from Keycloak or an Identity lifecycle event ends the session. A refusal by Identity signs the browser out for that request; an outage is an error page, never a sign-out.
- The database erases the token on every revocation. Sign-out also revokes that one sign-in in Keycloak, for this client only: other browsers and other products keep theirs. A completed sign-in does the same to the session of the cookie it overwrites, and a failed callback to its own new sign-in.
- Tokens of sessions unused for 30 days are erased at the same owner's next sign-in.

## Ordered rollout

1. Release Identity with `maximumAuthenticationAgeSeconds`, and set it to `34560000` (400 days) only in the `reviewrouter-prod-bff` entry of `IDENTITY_CLIENTS_JSON`.
2. In the Keycloak realm `identity` add the existing client scope `offline_access` as an **optional** scope of `reviewrouter-prod-bff` only. Leave realm settings and other clients unchanged. Production already has the scope, its role mapping and the role in `default-roles-identity` (read-only check, 2026-12-25).
3. Release ReviewRouter through the [release process](../operations/07-environments-and-release-management.md): migration `000196`, then the images. Keep `IDENTITY_PERSISTENT_SIGN_IN` unset until step 2 is done: Keycloak answers `invalid_scope` and refuses every sign-in otherwise.
4. Set `IDENTITY_PERSISTENT_SIGN_IN=enabled` on Web. It can ship in the same Web swap when steps 1 and 2 are already complete.

Existing sessions have no refresh token. Each browser gets one at its next sign-in, usually the silent return within five minutes.

## Verification and completion

- Sign in, close the browser, wait over 30 minutes, open `/dashboard`: it opens without `/auth/signin`.
- Swap or restart Web: an open dashboard keeps working.
- Sign out: `/dashboard` asks for sign-in, and the client's offline session is gone in Keycloak.
- Disable a test account in Keycloak: its open dashboard is signed out within five minutes.
- After more than eight hours the same browser is still signed in (step 1 works).

## Retry, partial completion, and rollback

1. Unset `IDENTITY_PERSISTENT_SIGN_IN` and keep the current Web image. Sessions are short again, with the silent return; current ones end within five minutes. Sign-out and a new sign-in still revoke stored tokens in Keycloak.
2. A session that merely expired keeps its token and its Keycloak offline session. For a lasting rollback end both. This signs everyone out:
   - in the database: `UPDATE "AuthSession" SET "revokedAt" = clock_timestamp() WHERE "revokedAt" IS NULL AND "refreshTokenCiphertext" IS NOT NULL;` (the trigger erases the tokens);
   - in Keycloak: list `GET /admin/realms/identity/clients/{id}/offline-sessions` of `reviewrouter-prod-bff` page by page, collect the distinct `userId` values first, then call `DELETE /admin/realms/identity/users/{user-id}/consents/reviewrouter-prod-bff` for each. It ends the offline sign-ins of this client only; `404` means there is nothing left for that user. Do not delete the sessions themselves (`DELETE /admin/realms/identity/sessions/{session}`): that also ends the shared sign-in of GetTok. Unused ones otherwise end after 30 days.
3. Only then, if needed, go back to an older Web image. The migration is additive and stays, but an older image cannot revoke anything in Keycloak.
4. Remove the client scope last, never while the setting is enabled.

A Web database restore brings back spent tokens: those browsers sign in again.

## Known limits

- A first sign-in with `offline_access` leaves no Keycloak SSO session. Identity's account pages and other products then ask that browser to sign in themselves.
- If Web stops between the token exchange and saving the new token, or Keycloak's answer is lost, that browser signs in again.
- Keycloak ends an offline session after 30 days without use. The browser cookie and the Identity limit last 400 days, so everyone signs in again at least that often.

## Related links

- [Identity adoption and Web configuration](2026-12-04-shared-identity-adoption.md)
- [Signed-out return](2026-12-20-signed-out-return.md), still used when a session really ended.

## Execution log

| Time (UTC)   | Environment          | Operator   | Actual version / image | Step and observed result | Evidence | Next action        |
| ------------ | -------------------- | ---------- | ---------------------- | ------------------------ | -------- | ------------------ |
| Not executed | staging / production | Unassigned | Not verified           | Not deployed.            | None     | Start with step 1. |
