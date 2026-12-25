# Unconfirmed sign-in never blocks the connect form: deployment

- Task ID: `2026-12-20-unconfirmed-signin-never-blocks-connect`.
- Goal: an unconfirmed or declined connection request (for example a Codex sign-in with an already connected OpenAI login) no longer replaces the Add account form or locks the provider choice in Add provider. It stays a status line above the form, is rechecked automatically for 10 minutes and then hides itself, and a sign-in that was not completed in time shows "Expired" instead of waiting forever.
- Affected services/targets: Web only.
- Implementation PR/issue: Draft PR on branch `fix/unconfirmed-signin-never-blocks-connect`.
- Implementation reference: branch `fix/unconfirmed-signin-never-blocks-connect`; not proof of merge or release.
- Dependencies: builds on [already connected OAuth account sign-in](2026-12-20-oauth-already-connected-sign-in.md) (#1127). Both ship in the same Web batch.
- Last updated: `2026-12-20`.

## Environment status

| Environment / target | Status      | Actual deployed version / image            | Last verified (UTC) | Evidence / next step / blocker                                                                                                                                                                                                                                                                                                   |
| -------------------- | ----------- | ------------------------------------------ | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`   | Not verified                               | Not verified        | Ship with the next Web release batch.                                                                                                                                                                                                                                                                                            |
| production           | `installed` | RR `6f2a83a9` (image `sha256:b71db67f...`) | 2026-12-20          | Release 2026-12-20 after 18:03 UTC via `deploy/hetzner/release.sh all`; api/worker/web/scan on this revision, no restarts, ready=200; pgBackRest 20261220-180324F, no new migrations (ledger 207), runtime ACL pass. Later releases up to `f8b25265` (2026-12-25) contain it. Feature acceptance (see Verification) not yet run. |

`pending` means no verified completion is recorded, not that deployment was
observed to be absent. Use the [status contract](README.md#status-contract).

## Applicability and prerequisites

Ordinary Web code rollout. No migration, configuration, feature flag, Gateway, native or runtime change.

Production evidence (2026-12-20, read-only): the owner's three stuck "Provider sign-in / Status unavailable" requests are `PersonalAccountOperation` connects in phase `unknown` (Gateway code `native_ack_unknown`). Two of them (22:21 UTC on 12-19 and 09:51 UTC on 12-20) were completed sign-ins that native refused with `stage_conflict` / `principal_claim_scope_mismatch`: native keys a claim by the OpenAI id token `sub`, so the login used was one of the four already claimed (three personal Codex connections and the organization connection "Codex main Account"). A different OpenAI login has a different `sub` and cannot hit this conflict. The third (22:20 UTC) logged no failure and matches a sign-in tab that was not finished. Each refused attempt leaves only a quarantined Gateway account; no RR `ProviderAccountConnection` row is created, so the connection list is not left half-written.

## Ordered rollout

1. Merge through the normal PR process.
2. Include it in the next Web release ([release process](../operations/07-environments-and-release-management.md)).

## Verification and completion

- Connections -> Add account, either owner: with an earlier unconfirmed request in the tab, the provider selector and form are shown under a one-line status with Check status and Hide; Hide removes it.
- Add provider -> OpenAI Codex -> Connect another OpenAI Codex account, sign in with an already connected login: the request says "Not connected" with the reason, the provider choice stays unlocked, and "I used a login that is already connected" reveals Refresh sign-in for the owner's connections.
- An unconfirmed request older than 10 minutes, or saved before this release, disappears from Connection status on its own.

## Retry, partial completion, and rollback

Web-only; roll back by redeploying the previous Web image. The only new browser state is a per-tab `sessionStorage` map of request start times (nonce -> epoch ms, no secrets).

## Follow-up (needs owner approval)

- The Gateway readback of a refused connect only says `unknown` / `effect_unknown`. Persisting the native conflict class (it is already parsed in Gateway `native-response-diagnostics.ts`) into the operation code and exposing it would let the UI say "this login is already connected" with certainty and offer Refresh only then. Needs Gateway (and contract) changes.
- 11 quarantined Codex Gateway accounts of the owner remain from earlier refused connects; they are invisible in RR but are not cleaned up.

## Related links

- [Release process](../operations/07-environments-and-release-management.md).
- [Quality gates](../operations/03-quality-gates.md).

## Execution log

| Time (UTC) | Environment | Operator | Actual version / image | Step and observed result           | Evidence                                   | Next action            |
| ---------- | ----------- | -------- | ---------------------- | ---------------------------------- | ------------------------------------------ | ---------------------- |
| 2026-12-20 | production  | Operator | RR `6f2a83a9`          | `release.sh all --apply` completed | revision on api/worker/web/scan, ready=200 | Run Verification steps |
