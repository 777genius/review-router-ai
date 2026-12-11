# Web feature slices: deployment handoff

- Task ID: `2026-12-03-web-feature-slices`.
- Goal: deliver the reorganized Web application while preserving routes, authorization, server actions, visible behavior and existing data.
- Affected target: Web; the ordinary Hetzner production release still uses its coordinated Web/API/worker/Skills-scan cohort.
- Implementation: [PR #1055](https://github.com/777genius/review-router-ai/pull/1055) is open and unmerged at this checkpoint. It is not part of inspected main `2361e8cc5eb5a3906c972b3eb64f127d5f44022e`.
- Inspected candidate: `476d077a30e5d4fb3014d90f50695b885e780e42`. This identifies the source inspected for this handoff, not a qualified or selected release.
- Dependencies: completion of the owning refactor's qualification and review, its required owner merge approval, and the ordinary release prerequisites for the eventual merged source.
- Last updated: `2026-12-06`.

## Environment status

| Environment | Status     | Actual version / image     | Last verified (UTC) | Evidence / next step                                                         |
| ----------- | ---------- | -------------------------- | ------------------- | ---------------------------------------------------------------------------- |
| staging     | `pending`  | Not verified for this task | Not verified        | Finish source qualification and authorized merge before selecting a release. |
| production  | `deployed` | Not verified for this task | Not verified        | Reconcile the eventual merged source, actual fleet and staging evidence.     |

No deployment or runtime qualification was performed by this documentation task.
`pending` does not prove that code or a migration is absent from an environment.
The open candidate is excluded from the merged-source reconciliation in the
[deployment index](README.md#implementation-reconciliation-2026-12-06).

## Applicability and prerequisites

The [owning refactor plan at the inspected candidate](https://github.com/777genius/review-router-ai/blob/476d077a30e5d4fb3014d90f50695b885e780e42/ai-docs/plans/2026-12-03-web-feature-slices-refactor.md)
requires preserved URL/HTTP behavior, cookies, query handling, server-action
exports, route inventory and UI behavior. Follow that plan's exact-source
qualification and the current PR results; earlier receipts do not qualify a
later candidate. This record does not close its pending checks or authorize
merging the implementation PR.

The inspected complete PR path list contains Web runtime changes, repository
tooling/tests/workflows and dependency manifests; no database migration or
Prisma-schema change was found. The owning plan specifies ordinary Web code
delivery without schema, API or behavior changes; this handoff adds no
task-specific migration, data conversion, activation flag or Action promotion.
Recheck the final merged diff and dependency graph, including later corrections,
before release selection. Other changes between the actual installed baseline
and the selected release retain their own migrations and prerequisites.

## Ordered rollout

1. After the implementation is qualified and merged through its owning process,
   select the exact reviewed release and reconcile actual image, schema and
   configuration under the [release process](../operations/07-environments-and-release-management.md).
   Carry forward the relevant Identity and relay/recovery behavior when selecting
   the combined build; a frontend source move does not remove those requirements.
2. For production on Hetzner, use the [production release steps](../../deploy/hetzner/README.md#steps-in-order),
   including the ordinary backup and applicable migrations before the coordinated
   swap. Before staging, record its authorized host, database/configuration,
   readiness URL and applicable procedure under the existing
   [environment separation](../operations/07-environments-and-release-management.md#environments).
   The linked helper defaults `RR_HOST` and `RR_API_READY` to production and uses
   production-specific paths/database settings; changing only `RR_HOST` does not
   establish a staging procedure. Keep staging pending until those prerequisites
   and its checks pass. Install the built Web artifact with its matching dependency graph; do
   not mix source files or assets from old and new layouts. The normal release
   command verifies all four roles at the requested revision.
3. Complete the existing [post-release verification](../operations/07-environments-and-release-management.md#post-release-verification)
   and the approved Web smoke/canary: sign-in and workspace selection, dashboard
   navigation, settings/server actions, and the affected account, review and
   Skills surfaces. Confirm preserved authorization and route responses, no
   unexpected HTTP/runtime errors and correct static-asset loading.
4. Record the actual revision/image, environment, operator, UTC timestamp and
   durable verification results before marking that environment `deployed`.
   Existing CI/browser receipts remain source evidence, not a live canary.

## Retry and rollback

Inspect the installed revision, migration state and any partial rollout before
resuming; do not repeat a completed rollout solely to fill an evidence gap.
On Hetzner production, use the [production rollback](../../deploy/hetzner/README.md#rollback)
and its saved configuration/container custody to restore a compatible cohort.
For staging, use the rollback procedure for its explicitly recorded target. Any
API replacement still follows the existing
[rollback protocol preflight](../operations/07-environments-and-release-management.md#api-rollback-protocol-preflight).
This refactor introduces no schema rollback. Preserve all durable application
state and any schema/configuration prerequisites from the rest of the release.

## Execution log

| Time (UTC)   | Environment          | Operator   | Actual version / image | Observed result                                            | Next action                                                                                    |
| ------------ | -------------------- | ---------- | ---------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Not executed | staging / production | Unassigned | Not verified           | Deployment handoff prepared for an open implementation PR. | Complete the owning source qualification and merge process, then select an authorized release. |

## Production rollout, 2026-12-10

Production Web, API, worker and Skills scanner run main `37600df683e4c5b9632c2a20928057a2625a99f6` (image `sha256:b4354b753994`), built on the host and installed through `deploy/hetzner/release.sh` (swap and verify). Main CI for that commit succeeded ([run 48396289777](https://github.com/777genius/review-router-ai/actions/runs/48396289777)). Verification: one running container per role without restarts, runtime privilege checks passed, API `/ready` and `/health` 200. PR #1055 is merged in this commit. Only the landing page and API health were checked on this image; a full UI regression pass and a review E2E on this exact image were not completed (the canary run was still queued at GitHub). The review E2E on the previous `ccefc78f` image passed. Staging was not exercised. Rollback and the preceding `ccefc78f` rollout are recorded in the [paired Action 247 record](2026-12-07-paired-action-247.md).
