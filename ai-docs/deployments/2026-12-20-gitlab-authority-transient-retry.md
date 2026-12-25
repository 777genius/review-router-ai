# GitLab authority check: retryable transient failures: deployment

- Task ID: `2026-12-20-gitlab-authority-transient-retry`.
- Goal: a GitLab protected review no longer dies when gitlab.com briefly throttles, errors or times out during the current-revision check. The relay answers such a check with the retryable 503 instead of the final 401 `authorization_denied`, and the GitLab check makes far fewer gitlab.com requests.
- Affected services/targets: API (Account Gateway relay, `GitLabCurrentReviewRevision`). GitLab protected reviews only; GitHub checks never report a transient result.
- Implementation PR/issue: [PR #1130](https://github.com/777genius/review-router-ai/pull/1130) (Draft).
- Dependencies: none. No runtime/Action release needed: the runtime already retries the closed 503 `relay_saturated` envelope in the same lease.
- Last updated: `2026-12-20`.

## Environment status

| Environment / target | Status      | Actual deployed version / image             | Last verified (UTC) | Evidence / next step / blocker                                                                                                                                                                  |
| -------------------- | ----------- | ------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`   | Not verified                                | Not verified        | Ship with the next API release batch.                                                                                                                                                           |
| production           | `installed` | RR `2372422a` (image `sha256:8eaf609a61d6`) | 2026-12-20 08:42    | API/worker/web/scan on revision 2372422a, no restarts, ready=200, runtime ACL pass. No migration. Later releases up to `f8b25265` (2026-12-25) contain it. Feature acceptance not yet verified. |

`pending` means no verified completion is recorded. Use the [status contract](README.md#status-contract).

## Applicability and prerequisites

Ordinary API code rollout. No migration, configuration or feature flag.

Behaviour after rollout:

- GitLab answered 408/429 (after its 2 retries)/5xx, timed out or the network failed, including while reading the response body: the check is `transient`. Malformed, empty or oversized bodies stay final. The relay refuses before any native dispatch with 503 `{"error":{"code":"relay_saturated","effect":"not_dispatched"}}` and logs `review_run_gateway_authority_unavailable`. The runtime waits 1 s and retries in the same lease; no attempt, dispatch or usage is spent.
- GitLab answered 401/403/404, the MR moved/closed, or the local binding is no longer current: unchanged final 401 `authorization_denied`.
- A successful gitlab.com proof is shared by concurrent checks and reused for 10 s (key: binding tuple incl. project, MR, head/target/merge-base SHA, authorization, credential). The database binding and credential are re-read on every call; a proof is stored only after that recheck still matches.
- Each refused check logs `gitlab_current_revision_unavailable` with `stage`, `reason`, `transient` and `httpStatus` only (no token, body or URL).

Known trade-off: a push, close or target-branch move done on GitLab that has not yet arrived as a webhook, or a bot token revoked only on GitLab, is noticed up to 10 s later. A webhook supersession or an expired/revoked authorization is still refused immediately.

Not changed: a transient failure after a request was already forwarded stays the existing 401 with its dispatch effect; the companion (`scopedResponse`) pre-forward recheck still settles `effect_unknown` on any failure, but it normally hits the 10 s proof from the entry check. Lease renew (`execution_revision_unavailable`) also benefits from the shared proof only.

## Ordered rollout

1. Merge through the normal PR process.
2. Include it in the next API release ([release process](../operations/07-environments-and-release-management.md)).
3. Run one GitLab protected review on the disposable GitLab project and check the logs below.

## Verification and completion

- The GitLab review completes; API logs show at most one `gitlab_current_revision_unavailable` burst per gitlab.com incident and no `authorization_denied` for a still-current run.
- gitlab.com request volume per review drops (concurrent and back-to-back checks share one 6-request proof).
- Failure signals: `review_run_gateway_authority_unavailable` repeating for minutes (gitlab.com outage, the runtime gives up after its 120 s wait budget), or `transient:false` with `httpStatus` 401/403 (bot token problem).

## Retry, partial completion, and rollback

Stateless; the cache is in process memory. Rollback: deploy the previous API image; transient GitLab failures become 401 again.

## Related links

- `apps/api/src/gitlab/gitlab-current-review-revision.ts`, `apps/api/src/review-run-gateway-relay.ts`
- [Release process](../operations/07-environments-and-release-management.md)
