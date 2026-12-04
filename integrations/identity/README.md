# Shared Identity integration

This document records the construction and ownership boundary for the optional
ReviewRouter shared Identity integration. It is not a separately installed
runtime package. The implementation is owned by the existing auth feature:

- Adapters: `packages/features/auth/src/infrastructure/identity`
- Focused feature exports: `@reviewrouter/features-auth/identity/session` for Web, and `/lifecycle`, `/closure`, `/delivery` for worker construction; shared types/configuration use `/identity/configuration`
- Web composition: `apps/web/src/auth/central-production-composition.ts`
- Explicit Web deployment selection: `apps/web/src/auth/central-auth-deployment.ts`
  (exports `closeCentralWebAuth()` and joins it on SIGTERM/SIGINT)
- Worker composition: `apps/worker/src/worker-identity-production.ts`
- Explicit worker deployment selection:
  `apps/worker/src/worker-identity-central-deployment.ts`

The checked-in `auth-deployment.ts` and `worker-identity-deployment.ts`
remain native. The production factories are not selected by a feature flag and
must be selected only in an operator-approved deployment revision after the
supported contract package and R6 qualification are accepted.

## Construction

The Web factory reuses `createCentralWebAuth`, `PrismaCentralSessionStore`,
`OpenIdGitHubConnectionOAuth` and the existing SCM consent cancellation port.
It does not install or configure the GitHub App. The direct GitHub OAuth callback
is used only to prove control of the historical ReviewRouter GitHub owner during
explicit adoption; it does not persist a provider token or create an SCM grant.

The human BFF uses the dedicated Identity web client with code flow, PKCE S256
and the exact `/api/auth/callback/identity` callback. Its scope is
`openid profile identity.resolve:self`. A separate Web status workload client
has only `identity.status:read`. The existing native GitHub callback remains
exactly `/api/auth/callback/github`.

The worker reuses `createCentralLifecycleWorker`,
`PrismaCentralLifecycleStore` and `PrismaCentralSessionStore`. It composes
`IdentityLifecycleAuthority` with the worker-only status credential and
`IdentityClosureAuthority` with a distinct terminal credential limited to
`identity.closure:participate`. `IdentityLifecycleDelivery` consumes the
pre-provisioned recipient-scoped NATS stream/durable and never creates or
mutates broker resources. The worker owns and closes the adapters it creates.

## Lifetime and ownership

The session adapter preserves the original human proof deadline. Status refresh
may renew status freshness only; it cannot extend human proof. The proof origin
is process-owned and is never reconstructed from durable rows after restart.
A lost or expired proof requires a fresh sign-in and, for an unfinished adoption,
a new attempt.

The lifecycle worker owns the delivery and status adapters, joins pending work
on shutdown, and closes both. Closure processing uses the existing durable
closure fences and reports only the existing repair-required outcome; it does
not claim product erasure. A process restart begins closure reconciliation from
the first page, relying on the existing idempotent fences and receipts.

The qualified Web topology is one owning process for adoption start/callback,
central sign-in/callback and authenticated session reads. Multi-instance proof
transfer is not qualified. No new distributed proof cache or fallback authority
is introduced.

## Configuration and release

Use the exact operator inputs and validations in the
[deployment registry](../../ai-docs/deployments/2026-12-04-shared-identity-adoption.md#production-operator-configuration-contract-r6).
All production endpoints require HTTPS/TLS. Loopback transport is accepted only
by the existing isolated test constructors and never by the production
composition. Human, Web status, worker status, terminal closure and NATS
credentials remain separate.

The auth feature package declares the Identity contracts dependency as
optional and exact-versioned at `0.1.0`. The current Draft PR lockfile carries
the source-built candidate archive integrity as a provisional qualification
input; it is not registry evidence and must not be treated as a verified
shipping dependency. After the operator publishes the supported package, verify
the downloaded registry tarball, `dist.integrity`, signature and provenance
against the candidate. Regenerate the consumer lock from the registry if any
resolved metadata or integrity differs, then rerun the exact shipping Web/worker
build and R6 actual-host qualification. The private fixture tarball is never a
production dependency.

## Qualification

The existing R0 actual-host and transport suites remain the owning qualification
harness. They now exercise the adapters from the auth feature package rather
than a parallel private integration package. Controlled OAuth/Identity peers
qualify source behavior; the real GitHub production E2E remains an operator
acceptance step. No new qualification framework or provider matrix is added.

Production GitLab sign-in and new GitLab SCM integration are excluded from this
increment. Existing GitLab native behavior and provider ports remain intact.
A future increment must separately qualify broker registration, real provider
E2E, instance namespace and safe adoption of GitLab-only users without guessing
their historical instance.
