# Signed-out return to sign-in: deployment

- Task ID: `2026-12-20-signed-out-return`.
- Goal: a browser whose short Identity session ended returns through the sign-in page (silent return when Identity SSO is still live) instead of landing on the home page or seeing "Your access changed" on Dashboard setup -> Connections.
- Affected services/targets: Web only. A separate Identity realm setting is an owner decision (below).
- Implementation PR/issue: Draft PR on branch `fix/signed-out-return`.
- Implementation reference: branch `fix/signed-out-return`; not proof of merge or release.
- Dependencies: none.
- Last updated: `2026-12-20`.

## Environment status

| Environment / target | Status      | Actual deployed version / image            | Last verified (UTC) | Evidence / next step / blocker                                                                                                                                                                                                                                                                                                   |
| -------------------- | ----------- | ------------------------------------------ | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`   | Not verified                               | Not verified        | Ship with the next Web release batch.                                                                                                                                                                                                                                                                                            |
| production           | `installed` | RR `6f2a83a9` (image `sha256:b71db67f...`) | 2026-12-20          | Release 2026-12-20 after 18:03 UTC via `deploy/hetzner/release.sh all`; api/worker/web/scan on this revision, no restarts, ready=200; pgBackRest 20261220-180324F, no new migrations (ledger 207), runtime ACL pass. Later releases up to `f8b25265` (2026-12-25) contain it. Feature acceptance (see Verification) not yet run. |

`pending` means no verified completion is recorded, not that deployment was
observed to be absent. Use the [status contract](README.md#status-contract).

## Applicability and prerequisites

Ordinary Web code rollout. No migration, feature flag or configuration change. Session lifetime and session checks are unchanged; the behavior change is only where a browser without a session is sent. The sign-in destination keeps a same-origin path only (never `/auth/` or `/api/`) and the sign-in page validates it again. A live session without a usable owner, an unreadable session or a disabled dashboard is never sent to sign-in, so there is no sign-in loop.

Production evidence (2026-12-20, read-only): web runs `IDENTITY_SESSION_MAX_AGE_SECONDS=300` and `IDENTITY_LOCAL_SESSION_MAX_AGE_MS=300000` (Identity admits a human proof for at most five minutes, by design), the live proof is process-local (lost on every web restart, by design), and the Keycloak `identity` realm has SSO Session Idle 1800 s with SSO Session Max 28800 s and no per-client override. A silent return therefore fails after 30 minutes without a ReviewRouter navigation, although the code assumes an eight-hour return window.

## Ordered rollout

1. Merge through the normal PR process.
2. Include it in the next Web release ([release process](../operations/07-environments-and-release-management.md)).

## Owner decision (not part of this code change)

Raise the `identity` realm SSO Session Idle (for example to 28800 s, equal to SSO Session Max) so a silent return keeps working during the eight-hour window. This is a shared realm (also used by other consumers): an unattended browser could then re-enter without a click until the max lifespan. Not applied.

## Verification and completion

- Signed in, wait over five minutes on Dashboard setup -> Connections, then refresh connections: the browser passes through sign-in and returns to the same page, without "Your access changed".
- Open `/dashboard` without a session: the sign-in page opens with `callbackUrl=/dashboard`, not the home page.

## Retry, partial completion, and rollback

Web-only; roll back by redeploying the previous Web image. No data is written by this change.

## Related links

- [Release process](../operations/07-environments-and-release-management.md).
- [Auth provider boundary](../architecture/30-auth-provider-boundary.md).

## Execution log

| Time (UTC) | Environment | Operator | Actual version / image | Step and observed result           | Evidence                                   | Next action            |
| ---------- | ----------- | -------- | ---------------------- | ---------------------------------- | ------------------------------------------ | ---------------------- |
| 2026-12-20 | production  | Operator | RR `6f2a83a9`          | `release.sh all --apply` completed | revision on api/worker/web/scan, ready=200 | Run Verification steps |
