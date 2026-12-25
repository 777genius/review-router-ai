# Already connected OAuth account sign-in: deployment

- Task ID: `2026-12-20-oauth-already-connected-sign-in`.
- Goal: when a new OAuth sign-in (for example OpenAI Codex by device code) ends unconfirmed, the connect form says that a provider account can be connected only once and offers "Refresh sign-in" on the owner's matching connections, instead of a generic "Status unavailable" that Check status cannot change.
- Affected services/targets: Web only.
- Implementation PR/issue: Draft PR on branch `fix/oauth-principal-already-connected`.
- Implementation reference: branch `fix/oauth-principal-already-connected`; not proof of merge or release.
- Dependencies: none. A precise conflict class from native/Gateway is a separate, not yet approved follow-up (see below).
- Last updated: `2026-12-20`.

## Environment status

| Environment / target | Status      | Actual deployed version / image             | Last verified (UTC) | Evidence / next step / blocker                                                                                                                                                                  |
| -------------------- | ----------- | ------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`   | Not verified                                | Not verified        | Ship with the next Web release batch.                                                                                                                                                           |
| production           | `installed` | RR `2372422a` (image `sha256:8eaf609a61d6`) | 2026-12-20 08:42    | API/worker/web/scan on revision 2372422a, no restarts, ready=200, runtime ACL pass. No migration. Later releases up to `f8b25265` (2026-12-25) contain it. Feature acceptance not yet verified. |

`pending` means no verified completion is recorded, not that deployment was
observed to be absent. Use the [status contract](README.md#status-contract).

## Applicability and prerequisites

Ordinary Web code rollout. No migration, configuration, feature flag, Gateway, native or runtime change. Bundle it with the next Web release.

Production evidence (2026-12-19, read-only): native logged `gateway_native_oauth_connect_failure` with `phase=stage_conflict`, `reason=principal_claim_scope_mismatch` for the new connect. The signed-in ChatGPT identity is already permanently claimed by one of the owner's three active Codex connections, so native quarantines the new connect and the Gateway operation stays `unknown` (`native_ack_unknown`). Earlier `unknown` connects of the same owner follow the same pattern.

## Ordered rollout

1. Merge through the normal PR process.
2. Include it in the next Web release ([release process](../operations/07-environments-and-release-management.md)).

## Verification and completion

- Add provider -> OpenAI Codex with an already connected ChatGPT account: the request shows "Sign-in was not confirmed. A provider account can be connected only once..." and lists the owner's Codex connections with "Refresh Codex sign-in".
- Refresh sign-in on the matching connection completes without creating a new connection.

## Retry, partial completion, and rollback

Web-only; roll back by redeploying the previous Web image. No data is written by this change.

## Follow-up (needs owner approval)

- Native could return the conflict class in the connect readback and the Gateway could map it to a `rejected` operation with a reason code, so the UI can state the exact cause instead of the hint.
- Allowing a principal to be claimed again after its previous connection is deleted is a native policy change (`gateway_oauth_principal_claims` is permanent by design) and is not part of this task.

## Related links

- [Release process](../operations/07-environments-and-release-management.md).
- [Quality gates](../operations/03-quality-gates.md).

## Execution log

| Time (UTC)       | Environment | Operator | Actual version / image | Step and observed result | Evidence       | Next action         |
| ---------------- | ----------- | -------- | ---------------------- | ------------------------ | -------------- | ------------------- |
| 2026-12-20 08:42 | production  | Operator | RR `2372422a`          | Installed, `ready=200`.  | Fleet revision | Verify the feature. |
