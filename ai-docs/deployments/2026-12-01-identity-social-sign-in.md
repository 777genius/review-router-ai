# Identity social sign-in: deployment

- Task ID: `2026-12-01-identity-social-sign-in`.
- Goal: a selected central ReviewRouter deployment offers configured GitHub,
  GitLab.com and Google sign-in through its existing Agent Teams AI Identity
  account authority.
- Affected services/targets: Web and the separately operated Keycloak broker
  configuration. No API, worker, database or SCM migration is introduced here.
- Implementation PR: [#1047](https://github.com/777genius/review-router-ai/pull/1047).
- Initial implementation reference: `a76778006a382051c7908b040951de0474a7d8e3`.
  This is source provenance, not merge, deployment or activation evidence.
- Dependencies: [central Web composition](2026-11-29-identity-actual-web-composition.md)
  and the existing Identity SDK, session, ownership and central-activation gates.
- Last updated: `2026-12-12`.

## Environment status

| Environment / target | Status      | Actual deployed version / image | Last verified (UTC) | Evidence / next step / blocker                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------- | ----------- | ------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`   | Not verified                    | Not verified        | Qualify the broker increment and retain existing central-activation gates.                                                                                                                                                                                                                                                                                                                                                                                                 |
| production           | `installed` | RR `5fc2a884`                   | 2026-12-11          | Source is included in the running fleet (revision 5fc2a884, 2026-12-11) with the central selection and the GitHub and GitLab brokers; Google is not offered. Actual evidence: [adoption rollout](2026-12-04-shared-identity-adoption.md#production-rollout-2026-12-11-actual) (owner's real GitHub sign-in, silent re-login, GitLab authorize screen reached). Task-specific live verification: no completed GitLab sign-in and no real sign-in of the 11 migrated owners. |

`pending` means no verified completion is recorded; it does not assert that a
particular deployment or provider configuration is absent.

## Scope and applicability

The Web change extends its existing optional broker capabilities with GitLab
and Google. The page uses the configured alias and the existing `identity` provider. All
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
   GitHub application, GitLab.com client and shared Agent Teams AI Google client,
   exact callback allowlist and fixed
   first-login flow. Keep secrets out of evidence. Do not enable automatic
   linking of pre-existing owners by email or provider login.
   A GetTok environment requiring email on third-party signup also requires a
   legitimately verified central email. Its onboarding must supply that proof;
   the joint fixture's prepared account does not qualify real mailbox verification.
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

The authorized Google extension adds its optional alias to construction and
public configuration, the existing central sign-in component, and configured
hint coverage. It uses the shared Identity authority, with no Google client
secret in ReviewRouter. Google native browser qualification remains pending
until its selected producer-owned fixture and actual-host cases complete with
verified evidence.

The Google increment's bounded local checks passed: five assertions against
the actual configuration module; construction and joined cleanup of all four
TEST profiles; the three exact joint modes and rejection of unsupported input;
and a complete 67-member archive / 66-row manifest round trip with the 38-image
closed roster. The fixture passed a strict TypeScript 7.0.2 check with cached
Node 26 types under local Node 24. These checks and the pinned formatter do not
replace the required Node 26.11.1 project checks and real browser qualification.

The Google control uses approved action text and the unchanged official
[gradient G asset](https://developers.google.com/static/identity/images/g-logo.png)
under the [Google button guidance](https://developers.google.com/identity/branding-guidelines).
The existing shared button keeps its interaction and focus behavior, with the
official light colors and HTML configurator's font fallback; no remote font or
Google frontend authentication SDK is loaded. Shared Identity branding is
explained outside the button. Asset SHA-256:
`d1ce9c2af0b10a7333abc99bc706f9a6a199e5b65bf3e3009624f076b8638e6a`.

The existing actual-host runner now requires six additional broker cases and
separate six-case GitHub and Google joint SSO runs, retaining its original 27 observations
and six generic joint cases. The exact selected fixture producer is
`4ddfb9e96fb8bfd0ff88a71eb217372f7ad99bc3` and GetTok is
`126caec24d9fbb6eb9b90d1c9e8f70ac5697c70f`. The closed artifact includes the
three providers' native broker witnesses and retains all 34 existing image paths.
Four added Google joint screenshots bring the required visual review to 38
images. The four sign-in images now include Google. Google also requires native
signing-key retrieval; GitHub/GitLab witnesses retain their four-counter shape.
These are implementation prerequisites, not a recorded native-run pass.

The GitHub and Google joint runs start with an explicitly pre-existing,
email-verified Keycloak account and its exact provider-ID federated binding,
imported before startup. The same provider fixture identity supplies its email
and stable subject. Before browser login, both product databases must have zero
users, central bindings and sessions; real callbacks still create both local
owners. The strict GetTok verified-email rule and `trustEmail=false` are retained.
Separate native and actual-host first-broker cases remain fresh. This bounded
joint proof does not cover mailbox verification or new upstream-account
onboarding. Real external-provider acceptance remains pending.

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
