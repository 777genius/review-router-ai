# Explicit GitHub connection consent

- Task ID: `2026-11-29-identity-r4-github-consent`.
- Goal: users choose GitHub repository access separately from signing in, with
  explicit reconnect/disconnect and recoverable consent failures.
- Affected services: Web and the application PostgreSQL database; configured
  GitHub App callback registration is an environment-owned prerequisite.
- Implementation: continuation of [PR #1039](https://github.com/777genius/review-router-ai/pull/1039)
  under the [accepted Identity/SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md#r4--separate-product-connection-consent-and-credential-custody).
- Source reference: the current isolated candidate starts from
  `f66ca54fcfbbbb0ef5b92f59292c9998a04bc006`; the later R3 fixes through
  `459903062f0a30829953c10d51184894b8d39909` are preserved outside this delta.
  Final publication and native qualification references must be recorded before
  a release is selected.
- Dependencies: existing GitHub grant custody/revision fencing, the ordinary
  application schema including migration `000169`, and the configured public
  Web origin. No central-auth cutover or new feature flag is included.
- Last updated: `2026-11-29`.

## Environment status

| Environment | Status    | Deployed version | Evidence / next step                                                                    |
| ----------- | --------- | ---------------- | --------------------------------------------------------------------------------------- |
| staging     | `pending` | Not verified     | Complete source/native qualification and reconcile callback/schema/fleet prerequisites. |
| production  | `pending` | Not verified     | Select an authorized release after staging and provider registration evidence.          |

These entries do not assert that an environment was inspected or changed.
The [deployment status contract](README.md#status-contract) remains authoritative.

## Scope and invariants

The existing auth feature owns the application ports, explicit connection use
cases and Prisma implementation. The Web adapter uses the already selected public
openid-client `5.7.1` for S256/state and code exchange. An authenticated, same-origin
POST creates a finite one-use intent for the exact local User, login generation,
App/client/callback, purpose and expected grant revision. The existing token
encryption owner stores the verifier until claim and stores successful credentials.
Provider response bodies and credentials are not public failure details.

The separate callback verifies the immutable native GitHub ID and writes only the
SCM grant and its display metadata. It never creates or relabels a sign-in identity,
central binding or workspace. Existing native ownership is checked under the same
lock used by ordinary sign-in and installation enrollment. Installation delivery
refuses an SCM-only owner conflict before creating a User, in its existing fenced
transaction. A matching native owner keeps the existing grant and membership role.
Equal emails do not merge accounts. Shared App installations, selected repositories
and other workspace users are unchanged by consent.

A GitLab or central-identity user who consents to a newly installed GitHub account
does not thereby acquire a native GitHub sign-in identity or App owner binding.
If installation enrollment conflicts with that SCM-only association, the delivery
fails explicitly; a trusted App binding or a separately accepted owner decision is
required. This increment does not claim seamless cross-provider first installation.

Disconnect keeps the advanced revision and denial state; stale callback/refresh
work cannot recreate a grant. Logout closes pending consent for the exact login
generation, including a begin request which commits after logout would otherwise
finish. Its retained consent-session fence does not revoke the established grant
or central session. New sign-in creates a new generation. Cancellation failure
returns HTTP 503 without nominal cookie cleanup; the client stays on the current
page and presents existing shared error feedback instead of following a success
redirect. A lost network response is described as unconfirmed, not a proven logout.

Migration `000170_github_connection_consent` is additive: nullable grant login
metadata, finite intent rows and an independent consent-session denial table.
It backfills no native identity or owner and defines no deletion/retention policy.
Old JWT sessions remain usable for existing product operations; new consent needs
a new sign-in if the signed generation claim is absent.

The existing GitLab connection flow, real upstream brokerage, central production
sign-in, legacy reconciliation and production proof/recovery decisions are outside
this GitHub increment. No current environment or real provider callback is
qualified by the controlled OAuth fixture alone.

## Source qualification

Current source is an authored candidate. Exact native formatter output has been
produced with the repository's Prettier `3.8.3`/OXC `0.2.4` wrapper; final source
format checking, generated importer lock, strict compilation, selected tests and
ordinary repository gates must be recorded at the final checkpoint. No green
R0/R2/R3 run is relabeled as qualification of these new Web/consent paths.

The focused controls use the existing real-PostgreSQL harness and an owned actual
HTTP OAuth peer through the public client. They cover one-use code/state/S256,
decline/replay, wrong issuer and browser generation, owner collision, both
consent-versus-sign-in and consent-versus-installation commit orders, a matching
native owner's unchanged grant and role, fenced delivery rollback, original expiry across a lock wait,
disconnect during callback/refresh, provider revocation through the SCM owner,
and both logout-versus-begin commit orders. Original identity/session/workspace/
installation facts remain unchanged. Additional Web tests cover the request-owned
failure response, concurrent sign-out isolation, stable rolling JWT generations,
public-session privacy, same-origin HTTP admission and safe browser redirection.

Record real named-case results, zero-skip requirements, exact source/lock hashes,
native tool versions and bounded UI keyboard/error/viewport review before treating
the source as ready. Prisma output is produced by the existing native generator;
the pnpm importer lock must come from pnpm, never a handwritten integrity value.

## Prerequisites and ordered rollout

Follow the [release process](../operations/07-environments-and-release-management.md)
and reconcile all applicable deployment tasks for the selected version.

1. Select the exact qualified application image and preserve a database backup.
   Verify the preceding schema and the current configured GitHub App/client,
   encryption key and `REVIEW_ROUTER_PUBLIC_WEB_URL` without recording secrets.
2. Have the App owner register the exact approved
   `/api/connections/github/callback` URI under that public origin, preserving
   existing sign-in and installation callbacks. Verify actual registration and
   permissions. This task does not authorize a provider configuration write.
3. Apply the owning migration through the existing application migration route
   before the new Web code starts. Record its applied checksum and schema.
4. Drain old sign-in/consent requests and deploy the coherent Web fleet. Older
   sign-in code saved SCM grants automatically, so mixed callback writers are
   not a qualified rollout or rollback. This is a code rollout, not a flag switch.
5. On the chosen disposable account/repository, verify ordinary login without an
   automatic SCM grant, explicit consent, decline, reconnect, local disconnect,
   retained shared installation and independent existing-product access. Confirm
   meaningful failure/retry feedback and that no credential reaches client state.
6. Record the real version, operator, timestamps, provider registration and
   scoped verification evidence separately for each environment before widening.

## Retry and rollback

Inspect the exact intent status, generation fence, grant revision and current
owner before retrying. A consumed callback/code is not replayed to create another
grant. A failed or expired attempt starts a new explicit intent; a logged-out
generation needs a new sign-in. Disconnect and repeated logout preserve their
existing denial facts instead of deleting or resetting them.

Keep migration `000170` and all retained revisions/fences on code rollback.
Do not restore an older automatic-grant writer over new disconnect choices or
drop denial history to recover access. Select and qualify a compatible rollback
binary through the release owner; a pre-R4 application is not automatically such
a binary. If fleet/provider registration is partial, keep traffic constrained,
record completed steps, and reconcile the remaining callbacks before retrying.

## Related source

- [Auth ownership](../architecture/30-auth-provider-boundary.md#explicit-github-source-consent-r4).
- [Public connection boundary](../../packages/features/auth/src/github-connection.ts).
- [Migration](../../packages/platform/db/prisma/migrations/000170_github_connection_consent/migration.sql).
- [Connections screen](../../apps/web/app/connections/page.tsx).
- [Quality gates](../operations/03-quality-gates.md).

## Execution log

| Time (UTC)   | Environment          | Version      | Observed result                                                    | Next action                                                             |
| ------------ | -------------------- | ------------ | ------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Not executed | staging / production | Not selected | No rollout or provider registration performed by this source task. | Complete final source qualification, then select an authorized release. |
