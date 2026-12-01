# Identity social sign-in: deployment

- Task ID: `2026-12-01-identity-social-sign-in`.
- Goal: a selected central ReviewRouter deployment offers configured GitHub and
  GitLab.com sign-in through its existing Identity account authority.
- Affected services/targets: Web and the separately operated Keycloak broker
  configuration. No API, worker, database or SCM migration is introduced here.
- Implementation PR: [#1047](https://github.com/777genius/review-router-ai/pull/1047).
- Initial implementation reference: `a76778006a382051c7908b040951de0474a7d8e3`.
  This is source provenance, not merge, deployment or activation evidence.
- Dependencies: [central Web composition](2026-11-29-identity-actual-web-composition.md)
  and the existing Identity SDK, session, ownership and central-activation gates.
- Last updated: `2026-12-01`.

## Environment status

| Environment / target | Status    | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker                                                   |
| -------------------- | --------- | ------------------------------- | ------------------- | -------------------------------------------------------------------------------- |
| staging              | `pending` | Not verified                    | Not verified        | Qualify the broker increment and retain existing central-activation gates.       |
| production           | `pending` | Not verified                    | Not verified        | No central activation or social-provider configuration is recorded by this task. |

`pending` means no verified completion is recorded; it does not assert that a
particular deployment or provider configuration is absent.

## Scope and applicability

The Web change extends its existing optional broker capabilities with GitLab.
The page uses the configured alias and the existing `identity` provider. Both
provider shortcuts retain `existing-bound`; creating a separate local owner
remains an explicit choice. Email, provider login and SCM metadata do not transfer
ownership. Source connections and consent retain their existing owners.

The native production construction in `apps/web/src/auth/auth-deployment.ts`
remains selected. Deploying this source alone does not replace native sign-in.
An environment already approved for central auth may expose a broker only when
its real Keycloak configuration and matching immutable Web capability are
qualified together. GitLab scope is GitLab.com; this task does not introduce
self-hosted instances, a new SCM flow, a feature flag or new dependencies.

## Prerequisites and ordered rollout

1. Select a release containing the implementation and its passing required CI.
   Confirm the existing central SDK, consumer/session lifecycle, ownership and
   environment prerequisites in the linked central Web deployment task.
2. Through the Identity-owned broker procedure, verify the intended existing
   GitHub application and GitLab.com client, exact callback allowlist and fixed
   first-login flow. Keep secrets out of evidence. Do not enable automatic
   linking of pre-existing owners by email or provider login.
3. Follow the [release process](../operations/07-environments-and-release-management.md)
   to deploy Web. No migration, backfill or data conversion belongs to this change.
4. For an independently approved central environment, construct the matching
   `brokerHints` capabilities only after their broker configuration is ready.
   Leave absent brokers undisplayed. Preserve ordinary central sign-in.
5. Verify the actual browser journeys, ownership and source-connection separation;
   record the real image/source, operator, time and durable evidence separately
   for each environment before marking it deployed.

## Verification and completion

The initial source has four local focused configuration assertions covering the
empty capability set, both aliases and defensive copying/freezing. The committed
Vitest coverage additionally exercises GitHub/GitLab authorization hint forwarding.
Local TypeScript syntax parsing, Python exporter compilation, and construction /
cleanup checks for all three fixture profiles also passed. Full native CI and
actual-host social brokerage qualification remain pending; ordinary Keycloak/SSO
receipts do not qualify new social providers.

The existing actual-host runner now requires four additional broker cases and a
separate six-case GitHub joint SSO run, retaining its original 27 observations
and six generic joint cases. The exact selected fixture producer is
`d6c86bc3c3c58cb27578463c8723ac5f604ad700` and GetTok is
`9eaf935f21809c024435591980b14639a08ce423`. The closed artifact includes the
new broker witnesses and eight additional PNGs; all 34 screenshots need review.
These are implementation prerequisites, not a recorded native-run pass.

Completion requires an actual ReviewRouter button through Keycloak's built-in
broker and Identity back to the actual application callback; explicit new local
ownership followed by admission to the same bound owner; no duplicate workspace
or new SCM connection; generic sign-in and shared session/lifecycle regressions;
and readable desktop/mobile sign-in states. Controlled provider fixtures prove
the bounded TEST path only. Real provider acceptance and actual environment
activation must have their own recorded evidence.

## Retry, partial completion and rollback

Inspect the selected release, central construction and broker readiness before
resuming. A failed or absent broker must not advertise a shortcut. Removing its
optional capability withdraws the shortcut while preserving generic central
sign-in and existing sessions. Use the release process to roll Web back to its
previous selected image if necessary. Do not delete account bindings, local
owners, credentials or SCM connections as rollback; no data migration is owned
by this task. Production native auth is unchanged by the source increment.

## Related links

- [Implementation PR #1047](https://github.com/777genius/review-router-ai/pull/1047).
- [Accepted Identity and SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md).
- [Actual-host qualification](../../scripts/identity-r0-e2e/README.md).
- [Quality gates](../operations/03-quality-gates.md).

## Execution log

| Time (UTC)   | Environment          | Operator   | Actual version / image | Step and observed result                                                        | Evidence | Next action                                                     |
| ------------ | -------------------- | ---------- | ---------------------- | ------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------- |
| Not executed | staging / production | Unassigned | Not verified           | Source implementation and qualification work only; no deployment was performed. | PR #1047 | Complete qualification, then follow existing environment gates. |
