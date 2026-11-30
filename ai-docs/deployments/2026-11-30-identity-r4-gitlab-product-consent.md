# R4 GitLab product consent and resumable setup

- Task ID: `2026-11-30-identity-r4-gitlab-product-consent`.
- Accepted scope: [unified Identity/SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md),
  especially the GitLab capability, consent and R4 acceptance requirements.
- Affected owners: Auth, Web, Worker and the owning PostgreSQL schema.
- Source preparation is based on `ded5b2daeeed0d0650e09d32e957a6c5bd465ef7`.
  This document defines the new source contract; that baseline's earlier
  GitHub/native qualification does not qualify this changed GitLab surface.
- Existing deployment and historical qualification records remain historical.
  This task authorizes no production deployment or external GitLab application.

## Environment and qualification boundary

| Scope                         | Required evidence                                                                                                  | Current source-stage status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------- |
| Native generation and statics | Owning Prisma generation, package metadata, formatter, type/architecture checks and affected units                 | Pending                     |
| Persistence                   | Actual owning migrations on disposable PostgreSQL, exact case inventory, no skipped cases and cleanup              | Pending                     |
| GitLab TEST                   | Actual disposable GitLab, real public OAuth endpoints, real browser consent and existing Web/gateway/worker owners | Pending                     |
| Existing consumers            | Native sign-in/GitHub consent and current central-session/lifecycle assertions on the changed source               | Pending                     |
| Staging/production GitLab     | Explicit instance/version/application registration, callback, secret custody, permissions and rollout approval     | Not activated               |

The TEST input selects its official immutable GitLab CE image and records the
actual running version/digest. A passing isolated instance proves only that
selected profile. A local HTTP protocol-negative test of the public client is
separate evidence and cannot be labelled live GitLab qualification.

No third-party social-broker login is added. GitLab product consent does not
authenticate a ReviewRouter session or manufacture a central admission proof.

## Server configuration and unavailable behavior

The existing Web composition reads three dedicated server inputs:

| Input                                | Meaning                                                                            |
| ------------------------------------ | ---------------------------------------------------------------------------------- |
| `GITLAB_PRODUCT_OAUTH_BASE_URL`      | Trusted normalized GitLab instance, including an explicitly configured path prefix |
| `GITLAB_PRODUCT_OAUTH_CLIENT_ID`     | Registered product OAuth application                                               |
| `GITLAB_PRODUCT_OAUTH_CLIENT_SECRET` | Confidential application's server-side secret                                      |

The exact callback is the existing validated public Web origin followed by
`/api/connections/gitlab/callback`. No browser field selects the instance,
client, callback, requested scope or proof method. Missing/partial configuration
shows an unavailable product capability while retaining sign-in, workspaces and
the established encrypted connection. Native GitLab sign-in credentials are
not a fallback for this product application.

The production path requires HTTPS for both provider and callback. The existing
non-production localhost exception supports the reviewed disposable TEST
profile. Its use is recorded as TEST; it does not weaken production validation.
Client/instance rotation must reconcile retained native ownership and grant
records explicitly. A new client cannot silently take over a retained grant.

## Existing owners and public paths

The Auth feature exposes `@reviewrouter/features-auth/gitlab-connection`.
Web obtains the actual selected native or central principal through its existing
request/session composition, then uses the real Prisma consent store and public
`openid-client` implementation. No alternate authentication handler, cookie
injection, process-global setter or generic token broker is introduced.

The actual Web paths are:

- `/connections/gitlab`: inventory status, explicit account confirmation,
  cancellation, disconnect and a useful unavailable state.
- `/setup/gitlab`: preserved local source/project selection, repository
  discovery, distinct setup approval and the existing installer/result view.
- `/api/connections/gitlab/{begin,callback,confirm,cancel,disconnect,abandon}`:
  fixed OAuth and local consent operations.
- Existing `/api/dashboard/gitlab/{discover,install}`: same workspace
  permission owners and installation gateway, now with server-owned OAuth
  leases. A browser-supplied provider token is rejected.

The low-level installation adapter and its historical token tests remain.
They do not establish a qualified public PAT fallback. Such a self-hosted
profile requires its own explicit selected-instance qualification.

## Three distinct credential purposes

| Credential                 | Capability                                                      | Custody and lifetime                                                                                                                        |
| -------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Inventory OAuth grant      | Exactly `read_api`                                              | Encrypted server-side access/refresh pair, persistent across local logout/relogin                                                           |
| Setup OAuth grant          | Exactly `api` for the existing selected provisioning operations | One session/workspace/source/project selection, bounded by original consent/session expiry and at most ten minutes; no stored refresh token |
| Existing review credential | Review operations for the selected projects                     | Supplied separately to the existing installer and stored in GitLab CI/CD variables; never replaced by either OAuth grant                    |

`write_repository` grants Git-over-HTTP access and is not used as authority
for API writes. The setup credential is never stored as a persistent inventory
or review credential. It is erased after the first attempted setup operation,
explicit abandonment, session logout, parent inventory change or expiry.
Partial external effects still require inspection; the UI does not replay
an ambiguous setup request automatically.

## One-use consent and account ownership

The additive migration `000173_gitlab_product_consent` extends the existing
`GitHubConnectionIntent` and `GitHubConsentSessionFence` owners with closed
GitLab branches and creates `GitLabUserAuthorization`. Historical GitHub
rows retain their default discriminator, original purposes and state/lifetime
constraints. All earlier SQL bytes are unchanged.

Begin captures the user, exact signed-in generation, immutable issued central
fields, original deadline, purpose, expected grant revision, trusted
instance/client/callback and bounded local continuation. Caller-owned objects,
Dates and project arrays are copied before asynchronous locks or provider I/O.

The callback claims and erases the stored PKCE verifier before its sole code
exchange. It uses the public client's S256/state/exact-callback protocol and
does not follow provider redirects with credentials. `/oauth/token/info`
must attest the configured application, native owner, exact granted scope
and finite expiry; `/api/v4/user` must attest the same native owner. Requested
scope alone is not a granted capability witness. No default two-hour deadline
is guessed for a missing/null provider expiry.

The callback stores only an encrypted candidate pending explicit local account
confirmation. Cancelling or declining preserves the prior grant. Confirmation
uses the existing native-owner lock, current session fence, original deadline
and expected revision. A conflicting/quarantined native association or product
owner is refused. Product OAuth cannot create/reassign `UserExternalIdentity`,
change a central binding, merge Users or transfer workspaces/history.

A bounded continuation contains only workspace ID, source URL and selected
project IDs; it contains no access/refresh/review credential or arbitrary return
URL. It remains usable only by its recorded session and until its original
deadline. Expired/changed sessions require fresh consent.

## Live authority and transaction boundaries

Each operation captures the original live authority and original signed-session
deadline. Fresh principal reads before/after provider work cannot renew either.
The final local transaction checks the original authority again after awaited
SQL writes, immediately before returning for commit.

Configured consumer admission stays with the selected
`PrismaCentralSessionStore`, which uses its construction-owned consumer ID.
GitLab's additional SQL check verifies only local binding/session generations,
revocation, lifecycle ordering and authenticated cutoffs while holding the same
account lock. That helper is expressly not a complete consumer admission or a
proof source. No external status request is made inside a Prisma transaction,
and a process restart cannot rehydrate a live authority proof from these rows.

The existing installer rechecks the leased generation and actual workspace
authorization before provider dispatch and in its final inventory transaction.
A delayed disconnect, local logout, changed parent revision or expired original
proof cannot publish a newer local success from a stale lease.

## Refresh, disconnect and retention

Inventory refresh first commits a single durable revision/attempt claim.
Concurrent callers receive a busy state. Only that still-current claim may
replace the encrypted pair. GitLab invalidates both previous credentials on
refresh; a lost/ambiguous consumed response is therefore terminal for that
generation and requires explicit reconnect. There is no blind retry of the
old refresh token and no broader-credential fallback.

Disconnect advances the local revision and erases encrypted credentials and
pending candidates. Late refresh responses or provider 401 observations are
fenced to their exact prior generation. This is a local product disconnect,
not a claim of central logout, provider-wide revocation or repository erasure.
Read-only inventory survives local logout; short setup authority does not.

The existing retained Worker batch gains one fixed
`scm_consent.retention` owner. Each pass deletes at most 100 expired intents
and erases at most 100 expired setup/abandoned refresh claims. Eligibility is
checked before use, so a delayed retention pass cannot extend a grant. Worker
shutdown/drain and independent-owner behavior remain with the existing owner;
no flag, configurable registry or separate service is added.

## Required owning verification

The new PostgreSQL cases exercise one-use exchange, staged confirmation/cancel,
native ownership quarantine, SQL purpose constraints, serialized rotation,
late disconnect, parent/session setup fencing, bounded physical erasure and
rollback after real lock waits. Adversarial cases mutate the caller's
actor/Date/issued fields/project IDs and replace its live callback during a
real lock wait; wrong-consumer denial is exercised through the selected
central store, not a fabricated consumer value in the GitLab SQL helper.

Existing native identity tests preserve their original assertions and add the
required grant-read capability. Their minimal PostgreSQL fixture executes the
actual 170/173 consent migrations; the existing GitHub consent fixture executes
173 after its owning prerequisites. The full migrated browser profile remains
separate from these reduced unrelated-table fixtures.

The public-client HTTP negatives verify redirect refusal, state binding,
scope/application/native-owner mismatch and null expiry. The real GitLab TEST
browser separately must prove signed-in cancellation/recovery, explicit
inventory account confirmation, selected setup consent, useful failure
states, credential separation and current-source screenshots.

Before publication/merge, bind the actual generated schema/client and lock
metadata, exact unit/PG/browser case names, all command exits and full source
census to the selected commit. Preserve original failures and joined cleanup.
Do not substitute historical R4 screenshots or claim production activation
from TEST configuration presence.

## Rollout and recovery

Register a production product OAuth application only after the selected
instance/version/callback/secret owner decisions and ordinary rollout approval.
Use the existing release and migration runbook; do not skip an immutable
migration or relax a closed catalog admission to make setup pass.

On a partial provisioning error, inspect actual project variables, configuration
and setup merge requests together with the committed inventory before another
approval. Erased/ambiguous setup credentials are not reconstructed. A retained
owner conflict requires explicit verified repair; it does not authorize a
migration of the existing User or central account.

The earlier [installation inventory deployment record](2026-10-31-gitlab-installation-inventory.md)
and [Identity actual-Web record](2026-11-29-identity-actual-web-composition.md)
retain their original source and environment boundaries.

## Primary protocol references

- [GitLab OAuth API, PKCE and token information](https://docs.gitlab.com/api/oauth2/)
- [GitLab OAuth provider scopes](https://docs.gitlab.com/integration/oauth_provider/)
- Public `openid-client@5.7.1` request/refresh owners:
  [request helper](https://github.com/panva/openid-client/blob/v5.7.1/lib/helpers/request.js)
  and [client](https://github.com/panva/openid-client/blob/v5.7.1/lib/client.js).

These references describe protocol behavior; they do not select or verify a
production GitLab installation.
