# Shared Identity integration source

This optional deployment bundle implements ReviewRouter's existing auth ports.
It has no dependency on fixture source. The normal native workspace does not
install or select it. The existing Identity actual-host qualification installs
this package from its checked-in source and supplies the exact public contract
candidate. The package is private: successful candidate qualification is not a
published Identity SDK or production activation. The TS exports require the owning
Next/worker build; this is not a compiled npm SDK that plain Node can import from
`node_modules`. Compiled deployment packaging and published contracts remain R6 work.

## Construction

The operator provides one exact `endpoint`, `issuer`, `authorityId`,
`authorityIncarnation`, and `consumerId`. The human BFF remains the existing
`createCentralWebAuth` client; the integration receives its short-lived access
token only after that verified callback. Set `policyId` to the exact Identity
registry value for this consumer. The `statusCredential` is a separate workload
client with only `identity.status:read`. The closure adapter accepts a different
`terminalCredential` with only `identity.closure:participate`.

```ts
import type { IdentitySessionConfiguration } from "@reviewrouter/identity-integration/configuration";
import { createIdentitySessionAuthority } from "@reviewrouter/identity-integration/session";

const configuration: IdentitySessionConfiguration = {
  endpoint: "https://identity.example.com",
  issuer: "https://login.example.com/realms/shared",
  authorityId: "shared-identity",
  authorityIncarnation: "registered-authority-incarnation",
  consumerId: "reviewrouter",
  policyId: "reviewrouter-web",
  requestTimeoutMs: 5_000,
  maximumStatusAgeMs: 60_000,
  clockUncertaintyMs: 1_000,
  localSessionMaxAgeMs: 300_000,
  maximumLiveSessions: 10_000,
  statusCredential: {
    clientId: "reviewrouter-status",
    clientSecret: protectedSecrets.identityStatusClientSecret,
  },
};
const authority = createIdentitySessionAuthority(configuration);
// Supply this owner through createCentralWebAuth.createAuthority.
// The existing auth request calls await authority.prepare(digest) before SQL;
// authority.use(digest, persistedFacts) performs only synchronous local checks.
```

The example's addresses, registry identifiers, timing and capacity are illustrative;
use the values approved for the existing shared Identity deployment. `protectedSecrets`
is the owning host's secret source. It is not a new environment selector. The local
age can shorten admission; the public SDK always enforces the original human proof.

The concrete Web composition is
[`createActualWebTestAuth`](../../scripts/identity-r0-e2e/src/actual-web-test-auth.ts).
It supplies this factory and the existing `PrismaCentralSessionStore` to
[`createCentralWebAuth`](../../apps/web/src/auth/central-composition.ts), including
the explicit optional adoption store, `dual-session-control` policy and direct
GitHub OAuth adapter. Copy the composition shape, then supply HTTPS provider
configuration and an approved deployment selection. Its loopback peers, `RR_R0_*`
inputs and source materialization belong only to the disposable qualification.

`createIdentityLifecycleAuthority` supplies the worker's existing status port;
`IdentityLifecycleDelivery.create` supplies its recipient-scoped, preprovisioned
NATS durable. Compose these with `PrismaCentralLifecycleStore` and the existing
`createCentralLifecycleWorker`; the adapter creates no broker resources.
`createIdentityClosureAuthority` supplies the existing terminal sweep. ReviewRouter
still reports `repair-required`: this integration does not claim product erasure.

## Lifetime and ownership

Each logical human resolution uses one idempotency key and original monotonic
clock origin. Automatic resolver retries, refresh-token custody and distributed
proof caches are deliberately absent. Status refresh uses the public consumer
guard and never extends the original human proof or local session ceiling. A
process restart, expired proof, invalid status, credential refusal or uncertain
refresh requires sign-in. Concurrent refreshes for one local session share one
bounded request. Forgotten proofs cannot be restored by an in-flight response.

The process owns bounded session entries, HTTP agents and calls. The host must
call `close()` on replaced/stopped adapter owners. The worker already joins its
owned adapters. The Web composition retains its one process authority. Keep its
configuration identity stable for a selected construction; changing that identity
requires a new process/authority and therefore reauthentication.

The qualified central Web topology for this increment uses one owning Web process.
Native adoption start/callback, central sign-in/callback and authenticated session
reads must reach that process. Split-request multi-instance routing and proof
transfer are not qualified. Durable intent/session rows cannot reconstruct proof
authority. Verify this topology before activation; process loss requires fresh
sign-in and restarting an unfinished adoption.

HTTPS/TLS is the default. Only disposable fixture constructors select
`transportSecurity: "loopback-test"`, which permits numeric loopback addresses.
No environment variable switches deployment selection or disables verification.
All outbound operations are bounded and errors omit provider bodies and credentials.
The NATS client reconnects while its owner is alive, using its normal backoff and
bounded connection attempts. Each delivery read has its own wall-clock deadline;
`close()` stops reconnecting and joins pending work. This does not renew human proof.

## Qualification and release

The existing `scripts/identity-r0-e2e` dependency graph installs this source as a
local package. `check:integration` checks the original checked-in source, while
`check` checks the actual fixture import graph. Package custody verifies installed
source bytes against this directory before execution. `test:integration` covers
the actual HTTP constructor and session ownership; existing native actual-host,
lifecycle and closure runs exercise the same adapters against real services.

R6 still requires an immutable published qualified Identity contract artifact,
matching package/lock pins, supported provider and live-client acceptance, the
explicit migration policy, and the separately operated source selection. Do not
ship the private candidate tarball as an unannounced normal runtime dependency.


## Production composition ownership

The shared adapters are now owned by the existing auth feature package under
`packages/features/auth/src/infrastructure/identity` and exported through
`@reviewrouter/features-auth/identity`. This keeps the adapters inside the
existing compiled feature boundary rather than shipping the private
`integrations/identity` source package as a production dependency.

- Web production construction: `apps/web/src/auth/central-production-composition.ts`.
  It uses the existing `createCentralWebAuth`, `PrismaCentralSessionStore`,
  `OpenIdGitHubConnectionOAuth` and SCM consent cancellation port.
- Worker production construction: `apps/worker/src/worker-identity-production.ts`.
  It uses the existing lifecycle worker, Prisma stores, pre-provisioned NATS
  durable and separate terminal closure adapter.
- The existing `auth-deployment.ts` and `worker-identity-deployment.ts`
  remain native selections. No runtime feature flag or implicit fallback was
  added. The operator must select the reviewed factories only in a separately
  approved deployment revision after R6 and staging acceptance.
- The actual-host qualification must call these same production factories with
  isolated controlled peers and fixture-only inputs supplied by its test host.
  Production modules themselves must not read `RR_R0_*` / `RR_R5_*`, materialize
  fixture source, or accept loopback transport.
- `@agent-teams/identity-contracts` remains an optional exact-version package
  dependency of the auth feature. Its supported registry version and integrity
  must be committed only after the operator publishes and verifies the release.
