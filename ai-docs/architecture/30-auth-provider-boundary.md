# Auth Provider Boundary

## Goal

Use Auth.js to move quickly without letting Auth.js define the product architecture.

Auth provider code belongs at the edge. Domain/application code should only see ReviewRouter-owned types.

## Internal Types

Application services should work with normalized types:

```text
AuthenticatedPrincipal
  userId
  githubUserId
  primaryEmail optional
  loginSnapshot
  sessionId

WorkspaceActor
  userId
  workspaceId
  role
```

Do not pass raw Auth.js session objects into application services.

## Feature Placement

```text
features/auth/
  domain/
    User.ts
    GitHubExternalIdentity.ts
    UserSession.ts
  application/
    ports/
      AuthSessionReaderPort.ts
      OAuthIdentityPort.ts
      SessionRevocationPort.ts
      CsrfProtectionPort.ts
    use-cases/
      GetCurrentPrincipal.ts
      LinkGitHubIdentity.ts
      RevokeSession.ts
  infrastructure/
    authjs/
      AuthJsConfig.ts
      AuthJsSessionReaderAdapter.ts
      AuthJsCsrfAdapter.ts
    prisma/
      PrismaUserRepository.ts
  interface/
    next/
      auth-routes.ts
    trpc/
      auth-router.ts
```

Current beta implementation:

- `features/auth` owns normalized identity, workspace access policy, and Prisma
  ports/adapters for users and workspace membership.
- `apps/web/src/auth/auth-options.ts` is the Auth.js edge adapter.
- `apps/web/src/auth/auth-env.ts` exposes an explicit readiness check so build
  imports stay safe while dashboard mutations fail closed when OAuth env is
  missing.
- `apps/web/src/server/dashboard-mutations.ts` converts the Auth.js session into
  normalized `githubUserId`/`githubLogin` inputs before calling auth use cases.

## Dependency Direction

```text
interface/authjs adapter -> application ports -> domain
```

Never reverse it.

## Central identity persistence: R2

The [accepted Identity and SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md)
adds central login alongside the existing ownership model. The public
`@reviewrouter/features-auth/central-session` export exposes repository-owned
facts and a transaction port; its Prisma implementation remains in auth
infrastructure. Auth.js objects stay in the outer adapter.

`CentralAccountBinding` binds an exact authority/incarnation/account reference
to an existing `User` model. Only a verified explicit-new flow may create a new
User for an absent binding. Existing-bound login resolves that exact retained
binding; it cannot adopt a native owner by email, provider login or request
UserId. Restrictive foreign keys and immutable ownership history prevent a
deleted relation from silently making an old owner appear unbound.

`AuthSession` is the local human session store. It retains only the opaque token
digest, original admission/session deadlines, issued authority counters and
binding revision. The first local revocation is irreversible through the
ordinary port. PostgreSQL time is observed after lock acquisition and again
after local framework response preparation. A positive callback commits User,
binding, personal workspace/member and session together; a caught adapter error,
unfinished operation or expiry rolls the transaction back. The caller releases
its prepared response only after the store confirms commit.

`CentralClosedAccountFence` retains the exact authenticated terminal tuple even
if no local User was provisioned. The same account lock serializes new admission
with closure. Recording the fence closes the retained binding and revokes its
sessions atomically; exact replay preserves the original recording time, while
a conflicting tuple fails. This operation neither erases product data nor
reports an upstream outcome.

The bounded `consumeCentralClosures` application use case consumes one page
through an auth-owned terminal port. It validates the complete page before
writing, commits each exact fence, then reports only `repair-required`. A failed
or uncertain report returns no advanced cursor. A later sweep starts from an
empty cursor; pending-page absence alone is not evidence of delivery. The TEST
adapter maps the fixed public Identity candidate into local types using a
separate terminal credential. Consumer identity comes from the authority's
trusted client mapping. No generated DTO, provider SDK, credential or transport
enters the application use case. The current production host has no terminal
worker or automatic erasure path; see the
[R5 terminal participation record](../deployments/2026-11-29-identity-r5-terminal-closure.md).

The [real R0 fixture](../../scripts/identity-r0-e2e/README.md) consumes this public
port using actual NextAuth, Identity, Keycloak and PostgreSQL. The application
login default is unchanged. Local facts do not become `AuthenticatedPrincipal`
or fresh central evidence, and stored dates cannot recreate P5's original
monotonic clock origin. The isolated TEST Next host now consumes the accepted
public `pinConsumerSession` helper from its exact packed candidate. Its bounded
in-memory owner retains the original logical request and process clock through
callback commit and session reads; it never rebuilds authority from database
facts. Missing live state denies an old cookie after a real process restart,
while a genuine new login can establish its own new proof. This new R3 source
and native lock still require current-source qualification; see the
[R3 TEST live-proof record](../deployments/2026-11-29-identity-r3-live-proof.md). Production proof policy, cross-process freshness,
legacy reconciliation, native-session enforcement and retention/restore remain
under their owning decisions in the plan. See the
[R2 migration and rollout record](../deployments/2026-11-28-identity-r2-persistence.md)
for this additive increment's exact delivery boundary.

## Explicit GitHub source consent: R4

Ordinary GitHub/GitLab sign-in creates or resolves the existing identity owner;
it does not save a GitHub repository grant. The separate `/connections` surface
starts a one-use GitHub App consent through the public
`@reviewrouter/features-auth/github-connection` boundary. Its application ports
carry only a local User, a signed-in generation, connection configuration and
grant facts. NextAuth, openid-client and Prisma stay in their outer adapters.

Same-origin POST admission precedes intent creation. The intent binds the exact
User, stable per-login generation, App client, callback, purpose and expected
grant revision. The original S256 verifier uses the existing server-token
encryption owner and is removed from storage when the callback is claimed.
Claiming precedes the one-use external code exchange; expiry and original
ownership are checked again after waits and before the grant transaction ends.

Verified GitHub metadata belongs to `GitHubUserAuthorization`. Consent never
fills `User.githubUserId`, creates `UserExternalIdentity`, changes a central
binding, or adopts another retained owner. The same native-identity advisory
lock serializes consent with legacy sign-in and installation enrollment. The
installation adapter calls the existing auth package's public native-owner guard
inside its current fenced transaction, before User creation. A conflicting SCM-only
owner is refused; a matching native owner keeps its grant and membership role.
Consent does not supply a trusted App owner binding. A collision is an explicit
conflict, with no email merge or account reconciliation. Dashboard
reads use the local user's SCM association and reject inconsistent retained
native ownership; token checks and provider revocation retain the existing
revision fence and selected App scope.

Disconnect retains the grant row, advances its revision and clears only its
permission cache. A late callback or rotating refresh cannot restore that
generation. Sign-out instead cancels pending consent and records a
`GitHubConsentSessionFence` for that exact login generation. This retained denial
also covers a begin request queued behind logout. It is neither a central
logout fence nor a grant revocation; a genuinely new sign-in gets a new
generation. No retention duration is inferred for these denial records.

The request-owned NextAuth adapter leaves CSRF and cookie semantics with the
public library. If consent cancellation fails, it returns a bounded 503 response
without forwarding nominal session-cookie deletion. The browser uses the public
sign-out client without automatic redirection and shows existing shared error
feedback when success cannot be confirmed. Older JWT sessions keep ordinary
product access; starting new consent requires a new login when the generation
claim is absent.

See the [R4 GitHub consent rollout record](../deployments/2026-11-29-identity-r4-github-consent.md)
for migration `000170`, callback registration, actual qualification evidence and
the separate production/GitLab boundaries.

## GitHub OAuth Identity Rules

Use immutable GitHub ids for account linking:

```text
githubUserId
```

Do not use GitHub login as primary identity because users can rename accounts.

Store login only as a snapshot/display field.

## CSRF and State

Auth provider must handle OAuth callback state. Dashboard state-changing routes still need application-level CSRF or equivalent same-site protections.

Important actions:

- create workspace
- install or connect GitHub App
- create workflow setup PR
- update repository config
- invite/remove member
- change role
- dismiss security-sensitive finding later

## Tests

- invalid OAuth state fails
- account rename does not create a second user
- raw Auth.js session does not cross application boundary
- missing CSRF rejects mutations
- session cookie settings are secure in production
- sign out revokes server-side session
