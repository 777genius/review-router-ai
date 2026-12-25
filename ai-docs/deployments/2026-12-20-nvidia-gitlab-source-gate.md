# NVIDIA relay source gate accepts bound GitLab repositories: deployment

- Task ID: `2026-12-20-nvidia-gitlab-source-gate`.
- Goal: reviews of GitLab repositories with an NVIDIA Build model reach the Gateway instead of a silent 403 `authorization_denied` before dispatch. Local relay refusals before native preparation become visible in API logs.
- Affected services/targets: API (Account Gateway relay). GitHub behaviour is unchanged.
- Implementation PR/issue: [PR #1133](https://github.com/777genius/review-router-ai/pull/1133) (Draft).
- Implementation reference: the PR head commit; not proof of merge or installation.
- Dependencies: none. No runtime/Action release needed.
- Last updated: `2026-12-20`.

## Environment status

| Environment / target | Status      | Actual deployed version / image            | Last verified (UTC) | Evidence / next step / blocker                                                                                                                                                                                                                                                                                                   |
| -------------------- | ----------- | ------------------------------------------ | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`   | Not verified                               | Not verified        | Ship with the next API release batch.                                                                                                                                                                                                                                                                                            |
| production           | `installed` | RR `6f2a83a9` (image `sha256:b71db67f...`) | 2026-12-20          | Release 2026-12-20 after 18:03 UTC via `deploy/hetzner/release.sh all`; api/worker/web/scan on this revision, no restarts, ready=200; pgBackRest 20261220-180324F, no new migrations (ledger 207), runtime ACL pass. Later releases up to `f8b25265` (2026-12-25) contain it. Feature acceptance (see Verification) not yet run. |

`pending` means no verified completion is recorded. Use the [status contract](README.md#status-contract).

## Applicability and prerequisites

Ordinary API code rollout. No migration, configuration or feature flag.

Behaviour after rollout:

- The NVIDIA gate (`profileRef` `nvidia-build-chat-apikey-v1`) uses one provider-neutral resolver (`apps/api/src/review-run-source-repository.ts`): the existing strict GitHub checkout reader first, otherwise the existing GitLab runtime reader `readGitLabRuntimeTarget` that already guards GitLab runtime config, metadata and lifecycle access. The GitLab row must also match the authorization's repository connection and SCM identity.
- GitLab is accepted only for `https://gitlab.com` pinned in that reader (identity, connection and user authorization), with a bound current identity, selected non-archived connection, active project installation, completed provisioning, an active unexpired `api` user authorization and an owner/admin member. A self-managed base URL stored in the binding is still denied; nothing from the runtime request is consulted.
- Every refusal before native preparation of an authorized run (valid token, current authority, live allocation; not caller aborts) logs `review_run_companion_gateway_request_failed` (or `review_run_gateway_request_failed` for ordinary requests) with `stage: "resolve"`, `relayCode` and, when present, the dispatch `requestRef`. No token, body or URL.

Not changed: the 403 body already carries `effect: "not_dispatched"`. A v2 model dispatch reserved by the runtime stays `dispatch_may_have_started` until the runtime settles it through its receipt; the API accepts `not_dispatched` + `local_before_forward` when the dispatch was never forwarded. If the slot still ends `effect_unknown`, the runtime's settlement of this refusal is the cause and is fixed in the runtime repository, not here.

## Ordered rollout

1. Merge through the normal PR process.
2. Include it in the next API release ([release process](../operations/07-environments-and-release-management.md)).
3. Run one GitLab protected review with an NVIDIA model on the disposable GitLab project.

## Verification and completion

- The GitLab NVIDIA review reaches the Gateway and completes; no `stage:"resolve"` log with `relayCode:"authorization_denied"` for that run.
- A GitHub NVIDIA review still completes.
- Failure signals: `stage:"resolve"` + `authorization_denied` for a GitLab run (binding not current: check installation, provisioning, user authorization expiry, member role).

## Retry, partial completion, and rollback

Stateless. Rollback: deploy the previous API image; GitLab NVIDIA reviews return to the 403 refusal.

## Related links

- `apps/api/src/review-run-source-repository.ts`, `apps/api/src/review-run-gateway-relay.ts`, `apps/api/src/gitlab/gitlab-runtime-config-target.ts`
- [Release process](../operations/07-environments-and-release-management.md)
