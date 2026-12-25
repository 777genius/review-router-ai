# Repository and connection experience: deployment

- Task ID: `2026-12-21-repository-and-connection-experience`.
- Goal: simplify repository controls and pause saving, locate reconnect status with its account, and let an owner check a sign-in after closing its tab.
- Affected target: Web. Implementation: [#1140](https://github.com/777genius/review-router-ai/pull/1140) and its stacked follow-up [#1141](https://github.com/777genius/review-router-ai/pull/1141). Both require their normal exact-head checks and merge; PRs are not deployment evidence.
- Related Action messages: [#420](https://github.com/777genius/review-router/pull/420) is merged; [#421](https://github.com/777genius/review-router/pull/421) is under review. Publishing and activating an Action producer follows the separate release and registry gates; this Web rollout does not activate it.
- Last updated: `2026-12-21`.

## Environment status

| Environment / target | Status    | Actual deployed version / image | Last verified (UTC) | Evidence / next step                                                  |
| -------------------- | --------- | ------------------------------- | ------------------- | --------------------------------------------------------------------- |
| Staging / Web        | `pending` | Not verified                    | Not verified        | Merge the reviewed batch, then deploy and verify.                     |
| Production / Web     | `pending` | Not verified                    | Not verified        | Verify the exact release and applicable prerequisites before rollout. |

## Applicability and prerequisites

No database migration, Gateway or native deployment, or configuration change is introduced by these Web PRs. The original ownership and authorization checks remain authoritative. Recovery in #1141 stores only a scoped operation nonce, timestamp and optional workspace or connection identifier in browser storage. It does not retain provider codes, authorization URLs or tokens. An expired locator is ignored and removed on a later read of that scope; storage unavailable means the existing same-tab behavior remains.

The production `main OpenAI Codex Account` is quarantined after native reported a principal ownership conflict. Neither Web PR establishes which other connection owns that principal, changes custody, activates that account, or fixes the underlying conflict. The separate Identity session redirect is also not fixed by this batch.

## Ordered rollout

1. Resolve review findings and run applicable checks for each exact PR head. Merge #1140, then integrate and merge #1141 against the resulting main using the normal protected route.
2. Verify the resulting exact main commit and consult the [deployment registry](README.md) for applicable unfinished prerequisites. Include the changes in one Web release batch using the [release process](../operations/07-environments-and-release-management.md).
3. Record actual image/source, rollout and verification below. Do not treat a build, merge, or synthetic test as production acceptance.

## Verification and completion

- On desktop and mobile, inspect Repository source and filter selectors, selection alignment, provider logos, Add workspace and update-workflow explanation. For a disposable fixture, check that pause saves after a change and that an unconfirmed save does not trigger a blind retry.
- With a disposable controlled Gateway fixture, close the connecting tab, reopen the same owner/workspace and check that recovery reads the original operation; reconnect status is beside its account, no second sign-in is started, and any attachment uses the originally selected workspace. Verify no provider code or credential is retained in browser storage.
- Production verification is read-only unless the owner explicitly provides a disposable connection: inspect the installed Web revision and existing account statuses. Do not use the owner's real account as a smoke fixture or alter quarantined custody.
- Local evidence: desktop and mobile repository selector/readiness browser cases passed on the integrated fixture; a separate Chromium/Next/PGlite/Gateway-fixture case recovered and completed one synthetic Grok sign-in after tab closure. One other local attempt failed before sign-in because account-management bootstrap was unavailable; its cause remains unconfirmed. These are not live-provider or production proofs.

## Retry, partial completion and rollback

Release the prior Web image to roll back. The older app ignores recovery locators left in browser storage. Preserve uncertain remote operations and their original identities; never replay a sign-in or mark a quarantined account active solely because UI state is missing.

## Execution log

| Time (UTC)   | Environment          | Actual version / image | Step and observed result | Next action                                 |
| ------------ | -------------------- | ---------------------- | ------------------------ | ------------------------------------------- |
| Not executed | Staging / production | Not verified           | No rollout recorded.     | Complete PR gates and release verification. |
