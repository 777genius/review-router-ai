# Existing-owner shared Identity adoption: deployment

- Task ID: `2026-12-04-shared-identity-adoption`.
- Goal: explicitly connect an existing GitHub ReviewRouter owner to shared Identity while preserving local users, workspaces, memberships, roles and SCM grants.
- Affected targets: Web auth, existing lifecycle worker, PostgreSQL, optional Identity integration packaging and the derived conflict-runtime artifact.
- Implementation: [PR #1057](https://github.com/777genius/review-router-ai/pull/1057); select its final reviewed head with successful required checks.
- Initial implementation reference: `2f9285aa8cf04988dcb1bcff936c065067d89391`; later review corrections remain part of the final PR head to qualify.
- Source review: ReviewRouter `e44b4c6293b66024ad805fc7681c5c59553b954b`, Identity `94b7fa3db21c7ab87001ecfbc793f70d536747b1`. These are inspected inputs, not an installed release.
- Dependencies: existing [Identity plan](../plans/2026-11-26-unified-identity-and-scm-connections.md), [R2 persistence](2026-11-28-identity-r2-persistence.md) and [actual Web composition](2026-11-29-identity-actual-web-composition.md).
- Last updated: `2026-12-04`.

## Environment status

| Environment | Status    | Actual version / image | Last verified (UTC) | Evidence / next step                                                                    |
| ----------- | --------- | ---------------------- | ------------------- | --------------------------------------------------------------------------------------- |
| staging     | `pending` | Not verified           | Not verified        | Qualify published dependencies, reconcile actual state and select the reviewed release. |
| production  | `pending` | Not verified           | Not verified        | Separate operator rollout after staging and the existing R6 gates.                      |

No live client, registry entry, credential, user adoption or environment change
was performed by this task. Checked-in Web and worker deployment selections
remain native. Controlled qualification establishes source behavior only.

## Applicability and prerequisites

Additive migration `000174_central_owner_adoption` stores hashed intent/browser
identifiers, original proof timestamps and the atomic binding/session outcome.
It stores no OAuth code, access token or PKCE verifier and migrates no users
automatically. Apply it after the existing central session/lifecycle migrations.

The existing release catalog admits `000174` as an ordinary application migration
only with its checked-in SQL checksum. Frozen managed92 and historical96
execution catalogs and the historical rehearsal exclude this addition.

The derived `action-dist/conflict-runtime.cjs` is regenerated with
`node scripts/build-conflict-runtime.ts` and verified with its `--check` mode.
After protected merge and successful main CI, verify the existing public Action
source-sync workflow and the matching artifact on public `main`; record those
source publication results in the PR. Stable `v1`/`workflow-v1` promotion follows
the separate release process and does not activate central Web authentication.

The optional [integration source](../../integrations/identity/README.md) uses the
public Identity contracts. Its qualification graph uses an exact, genuinely built
private candidate. Its source exports require the owning Web/worker build.
Before activation, qualify an immutable published contract, pin the deployment
dependency graph and verify the compiled artifacts. This candidate is not a
published SDK or production packaging result.

The operator supplies the canonical HTTPS origin, exact issuer, consumer,
authority/incarnation and accepted policy. Keep these clients separate:

| Purpose          | Permission                             | Callback / use                                                  |
| ---------------- | -------------------------------------- | --------------------------------------------------------------- |
| Human BFF        | `openid profile identity.resolve:self` | Code + S256; exact `/api/auth/callback/identity`                |
| Ordinary status  | `identity.status:read`                 | Workload credential for status/lifecycle reconciliation         |
| Terminal closure | `identity.closure:participate`         | Separate workload credential for existing closure participation |

Adoption also requires direct GitHub authorization with the exact native callback
`/api/auth/callback/github`. It reads the subject without creating a connection or
persisting provider credentials. Existing SCM App and repository grants remain
independent. Historical GitLab-only attribution needs separate authorized work.

Construction explicitly selects `dual-session-control` and proof ages: fresh
OAuth exchanges for both accounts, without promising provider password entry or
MFA. TEST policy IDs and age values are not accepted live configuration.

This increment qualifies one owning central Web process. Native adoption,
central callbacks and authenticated session reads must reach that process.
Verify this topology before activation: split-request multi-instance routing and
proof transfer are not qualified. Durable database rows do not reconstruct
process-owned proof. A lost process requires fresh sign-in and a new attempt for
unfinished adoption; this requirement is not a claim about a deployed topology.

## Ordered rollout

1. Follow the [release process](../operations/07-environments-and-release-management.md).
   Reconcile source/image, schema and earlier Identity tasks. Before any adoption,
   deploy the compatible ever-bound-owner guard on every native authority path.
   Capture an approved, redacted census of local users, workspaces, memberships,
   roles and SCM-owner identifiers.
2. Apply migration `000174` through the existing ordered procedure. Deploy
   compatible Web/worker artifacts; retain native selection until R6 prerequisites
   pass. Record actual versions and migration completion per environment.
3. Verify exact live client/policy readback, qualified dependency pins, TLS,
   recipient-scoped lifecycle delivery and separate workload credentials.
   Select central Web/worker construction through the existing reviewed source
   composition. There is no new activation environment flag.
4. Use an approved existing GitHub owner: explicit connection action, native proof,
   then central sign-in. Compare the asset census and verify repeat central login
   resolves the same local owner before widening rollout. Email matching or a
   newly created user cannot substitute for adoption.

## Verification and completion

Require unchanged local user/workspace/member/SCM-owner identifiers and grants,
including a deliberately removed membership remaining removed. Verify lifecycle
denial, closure fencing, logout, restart, expired proof and pending SCM consent
in the selected environment. Wrong browser, owner conflict, stale proof and
consumed intents must cause no partial ownership or grant writes.

Status IO happens before SQL and never renews the original human proof. Lost
process-owned proof requires sign-in. An in-progress adoption must restart after
process loss. A committed adoption with lost HTTP delivery is recovered by
ordinary central login to the recorded binding, not a repeated migration.

Record actual source/image, operator, timestamp and durable verification before
marking an environment `deployed`. Source checks and review outcomes belong to
the [delta plan](../plans/2026-12-04-shared-identity-adoption.md) and PR; they do not
complete environment acceptance.

## Retry, partial completion, and rollback

Inspect existing binding and intent outcomes before retrying. Preserve historical
ownership, lifecycle floors, closure fences and local assets. Never delete binding
history or reset proof deadlines as a repair. Bounded cleanup removes expired
unconsumed intents; consumed outcomes remain durable.

Retain migration `000174` and the ever-bound-owner guard on rollback. After any
adoption, an older native artifact without this guard is incompatible. Compatible
native mode serves never-bound owners and refuses native authority to every
historically bound owner. Those owners need the central path restored; native
rollback does not promise their availability. Follow the existing release rollback
procedure and record the impact.

## Execution log

| Time (UTC)   | Environment          | Operator   | Actual version / image | Observed result                                          | Next action                                                                        |
| ------------ | -------------------- | ---------- | ---------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Not executed | staging / production | Unassigned | Not verified           | Source implementation and controlled qualification only. | Complete publication, policy/client acceptance and existing rollout prerequisites. |


## Production operator configuration contract (R6)

The following names are the production composition inputs. They are deliberately
separate from every `RR_R0_*` / `RR_R5_*` fixture input. The checked-in
deployment remains native until publication and R6 qualification are accepted;
this table does not authorize a live selection.

### Web process

| Input | Purpose / validation |
| --- | --- |
| `NEXTAUTH_URL` | Canonical public HTTPS ReviewRouter origin; no path, credentials, query or fragment |
| `AUTH_SECRET` | Existing NextAuth secret, at least 32 characters; never log |
| `IDENTITY_ENDPOINT` | Canonical HTTPS Identity API endpoint; no URL credentials, query or fragment |
| `IDENTITY_ISSUER` | Exact HTTPS OIDC issuer; path identifies the realm, no trailing slash |
| `IDENTITY_AUTHORITY_ID` | Exact registered authority identifier |
| `IDENTITY_AUTHORITY_INCARNATION` | Exact registered authority incarnation; never infer from endpoint |
| `IDENTITY_CONSUMER_ID` | Must be `reviewrouter` |
| `IDENTITY_ACCEPTED_POLICY_ID` | Exact accepted consumer policy from the Identity registry |
| `IDENTITY_WEB_CLIENT_ID` / `IDENTITY_WEB_CLIENT_SECRET` | Human BFF client; code flow, PKCE S256, scope `openid profile identity.resolve:self` |
| `IDENTITY_WEB_STATUS_CLIENT_ID` / `IDENTITY_WEB_STATUS_CLIENT_SECRET` | Separate Web workload client, only `identity.status:read`; distinct from the human BFF client |
| `IDENTITY_GITHUB_BROKER_HINT` | Exact registered Identity broker hint; required to expose the GitHub sign-in choice |
| `IDENTITY_GOOGLE_BROKER_HINT` | Optional exact registered Google broker hint; no GitLab broker is selected in this increment |
| `IDENTITY_SESSION_COOKIE` | Secure host-only cookie name; use the approved `__Host-` name |
| `IDENTITY_SESSION_MAX_AGE_SECONDS` | Local session ceiling; may shorten, never extend the source proof |
| `IDENTITY_REQUEST_TIMEOUT_MS` | Bounded Identity HTTP timeout, 1–10,000 ms |
| `IDENTITY_MAXIMUM_STATUS_AGE_MS` | Status freshness ceiling, 1–60,000 ms |
| `IDENTITY_CLOCK_UNCERTAINTY_MS` | Non-negative clock uncertainty, strictly below maximum status age |
| `IDENTITY_LOCAL_SESSION_MAX_AGE_MS` | Local session ceiling in milliseconds |
| `IDENTITY_MAXIMUM_LIVE_SESSIONS` | Bounded process-owned proof capacity, at most 100,000 |
| `IDENTITY_ADOPTION_INTENT_MAX_AGE_SECONDS` | Operator-approved browser intent lifetime, 1–600 seconds |
| `IDENTITY_ADOPTION_NATIVE_PROOF_MAX_AGE_SECONDS` | Operator-approved native GitHub proof lifetime; positive and no greater than intent lifetime |
| `GITHUB_APP_CLIENT_ID` / `GITHUB_APP_CLIENT_SECRET` / `GITHUB_APP_SLUG` | Existing GitHub App OAuth credentials and exact registered slug for direct adoption proof only; no App installation or permission change |

The central human callback is exactly
`/api/auth/callback/identity`. The existing native GitHub adoption callback is
exactly `/api/auth/callback/github`. The latter proves control of the historical
ReviewRouter GitHub owner; it does not persist a provider token or create an SCM
connection. The human callback uses the Identity broker and never substitutes
email matching for owner adoption.

### Worker process

| Input | Purpose / validation |
| --- | --- |
| `IDENTITY_ENDPOINT`, `IDENTITY_ISSUER`, `IDENTITY_AUTHORITY_ID`, `IDENTITY_AUTHORITY_INCARNATION`, `IDENTITY_CONSUMER_ID` | Same exact registered authority scope as Web |
| `IDENTITY_REQUEST_TIMEOUT_MS`, `IDENTITY_MAXIMUM_STATUS_AGE_MS`, `IDENTITY_CLOCK_UNCERTAINTY_MS` | Same bounded transport and evidence policy |
| `IDENTITY_WORKER_STATUS_CLIENT_ID` / `IDENTITY_WORKER_STATUS_CLIENT_SECRET` | Worker-only workload credential, only `identity.status:read`; distinct from Web status and human clients |
| `IDENTITY_TERMINAL_CLIENT_ID` / `IDENTITY_TERMINAL_CLIENT_SECRET` | Separate terminal workload credential, only `identity.closure:participate`; distinct client ID and secret from status |
| `IDENTITY_LIFECYCLE_NATS_URL` | TLS NATS endpoint (`tls://`); certificate verification is mandatory |
| `IDENTITY_LIFECYCLE_NATS_USER` / `IDENTITY_LIFECYCLE_NATS_PASSWORD` | Dedicated recipient-scoped delivery credentials |
| `IDENTITY_LIFECYCLE_NATS_STREAM` / `IDENTITY_LIFECYCLE_NATS_DURABLE` | Pre-provisioned stream and durable; ReviewRouter does not create or mutate broker resources |

The lifecycle consumer validates the existing stream/durable policy and consumes
only `identity.lifecycle.v1.reviewrouter`. The worker does not provision NATS
resources. Web status, worker status, terminal closure and NATS credentials are
separate from the human BFF credentials. Keep all secrets in the existing
environment secret manager; never place values in source, CI artifacts or PRs.

### Selection and validation order

1. Publish and verify the supported Identity contracts release and its registry
   integrity/provenance.
2. Build Web and worker from the exact R6 dependency lock; verify that the
   compiled output contains no fixture materialization or `RR_R0_*` references.
3. Reconcile the exact authority/incarnation, consumer, accepted policy, broker
   hint, callbacks, scopes, TLS and credentials with the Identity operator.
4. Verify the one-owning-Web-process topology before selecting the reviewed
   central composition. Split-request multi-instance proof continuity remains
   unqualified.
5. The reviewed source selection is deliberately explicit and has no runtime flag:
   `apps/web/src/auth/auth-deployment.ts` re-exports
   `webAuth` from `./central-auth-deployment` instead of constructing
   `createNativeWebAuth(authOptions)`; `apps/worker/src/worker.ts` imports
   `createWorkerIdentityLifecycle` from
   `./worker-identity-central-deployment` instead of
   `./worker-identity-deployment`. Keep the native modules unchanged for
   never-bound/rollback compatibility and deploy only the reviewed central
   selection after all gates pass.
6. Only then run staging migration `000174_central_owner_adoption` through the
   existing migration process and perform the staging acceptance checklist.
7. Production remains a separate operator decision after staging evidence.
   This code task does not create clients, secrets, npm tokens or registry
   entries and does not select production authentication.

## Future GitLab increment (explicitly excluded)

Preserve existing GitLab provider ports and broker-hint support, but do not enable
production GitLab sign-in or add GitLab SCM behavior in this increment. A later
increment must separately qualify GitLab broker registration, real provider
E2E, provider-instance namespace and safe adoption of existing GitLab-only users.
Historical GitLab identities must never be assigned to an inferred instance.


## Supported Identity contracts release status

As of 2026-12-04:

- Identity PR [#23](https://github.com/agent-teams-ai/identity/pull/23) is merged.
- Supported source version: `@agent-teams/identity-contracts@0.1.0`.
- Identity protected-main merge: `6727046d621e409317a2a488fbe29d32684840a3`.
- Exact PR-head qualification passed: Identity CI, native authentication, GetTok conformance, PostgreSQL recovery, repository admission, contract candidate generation and isolated packed consumer.
- Candidate source: `7f2c444208d0a53e3d1646b0f66f7d25198c2e48`.
- Candidate package tree: `6ed801f3fa8fd9c34ee27c73c2e2ef54a2808929`.
- Candidate archive SHA-512:
  `sha512-JGDFRrHW/DZCPQONogmpLXD3x/sw9vSCTFxRksBRUTIa6OA4kmBx6OK4hvIOoEwjyMlqH1LSd2qYtgomVMg3YA==`.

The value above is the reviewed candidate archive integrity only. It is not
npm registry integrity, provenance or proof of publication. The protected-main
push workflows must finish successfully; the operator must then perform the
documented bootstrap, configure npm Trusted Publishing, publish the exact
`identity-contracts-v0.1.0` tag and verify downloaded registry bytes,
`dist.integrity`, signatures and provenance. ReviewRouter must not pin
`0.1.0` or claim final R6 qualification until those registry receipts exist.


## Completion gates (do not conflate)

| Gate | Status | Evidence required |
| --- | --- | --- |
| ReviewRouter R6 code ready | In progress | Reviewed Draft PR, exact package pin/integrity, compiled Web/worker artifacts and actual-host gates |
| Identity package published | Pending operator | npm registry version `0.1.0`, downloaded archive integrity, signatures and provenance |
| Staging verified | Pending operator | Exact image/source, migration receipt, live clients/policies, GitHub browser E2E and owner-preservation census |
| Production enabled | Not enabled | Separate production approval, exact rollout record and post-deploy verification |

Merging the source PR does not mark the package published. Publishing the package
does not enable ReviewRouter. Passing controlled actual-host peers does not
replace the operator's real GitHub OAuth and staging/production acceptance.
