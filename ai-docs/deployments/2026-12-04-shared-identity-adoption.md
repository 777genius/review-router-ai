# Existing-owner shared Identity adoption: deployment

- Task ID: `2026-12-04-shared-identity-adoption`.
- Goal: explicitly connect an existing GitHub ReviewRouter owner to shared Identity while preserving local users, workspaces, memberships, roles and SCM grants.
- Affected targets: Web auth, existing lifecycle worker, PostgreSQL, auth-owned Identity transport adapters, required exact-version contracts/transport dependencies and the existing derived conflict-runtime artifact.
- Implementation: [PR #1057](https://github.com/777genius/review-router-ai/pull/1057)
  merged on 2026-12-04 UTC as
  [ee68af14db1f22dc418a77925242e379001fe278](https://github.com/777genius/review-router-ai/commit/ee68af14db1f22dc418a77925242e379001fe278),
  from final reviewed head
  [2109353c38b3b502142fccada43a955f1f8269e8](https://github.com/777genius/review-router-ai/commit/2109353c38b3b502142fccada43a955f1f8269e8).
- Source qualification: merge-main [CI](https://github.com/777genius/review-router-ai/actions/runs/47334854232)
  passed all 15 jobs; [Identity qualification](https://github.com/777genius/review-router-ai/actions/runs/47334854332)
  passed native, actual-host and all eight evidence exporters. Both runs used
  `ee68af14db1f22dc418a77925242e379001fe278`, attempt 1.
- Implementation foundation: [ReviewRouter #1057](https://github.com/777genius/review-router-ai/pull/1057) contains adoption and ownership safeguards. [ReviewRouter #1058](https://github.com/777genius/review-router-ai/pull/1058) is merged at `ca7833e0e2ca3797d81c6ec14403f66d3691219c`, pinning the exact GetTok consumer source. [ReviewRouter #1059](https://github.com/777genius/review-router-ai/pull/1059) records the R6 consumer composition, exact reviewed head, merge state and qualification results. No staging or production activation is recorded.
- Initial implementation reference: `2f9285aa8cf04988dcb1bcff936c065067d89391`; later review corrections remain part of #1057's final head.
- Source review: historical ReviewRouter foundation `e44b4c6293b66024ad805fc7681c5c59553b954b`; qualified Identity TEST producer `6727046d621e409317a2a488fbe29d32684840a3`; supported contracts release source `32fdc1b768f8245f8e38a3e8544671868d205027`; GetTok consumer commit `3cf5b613627c5e5ee793dd2871d2bd559d656252` / tree `33da63ee83bb8194315d8ba2f0ead73bc28f0bff`. Identity contracts `0.1.0` is published and verified through npm Trusted Publishing; see release run `47446146373` and retained artifact `15900376033`.
- Historical initial Identity source review: `94b7fa3db21c7ab87001ecfbc793f70d536747b1` (not a deployed release).
- Dependencies: existing [Identity plan](../plans/2026-11-26-unified-identity-and-scm-connections.md), [R2 persistence](2026-11-28-identity-r2-persistence.md) and [actual Web composition](2026-11-29-identity-actual-web-composition.md).
- Last updated: `2026-12-11` (automatic sign-in replaces in-app adoption; the sign-in mode follows the deployment configuration; see the sections at the end).

## Environment status

| Environment | Status     | Actual version / image          | Last verified (UTC) | Evidence / next step                                                                                                                                            |
| ----------- | ---------- | ------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| staging     | `pending`  | Not verified                    | Not verified        | Qualify published dependencies, reconcile actual state and select the reviewed release.                                                                         |
| production  | `deployed` | `6e4f9872`, rebuilt per release | `2026-12-12`        | Hosted sign-in via Identity (GitHub and GitLab) live, `IDENTITY_ACCOUNT_CREATION=automatic`, all 12 existing owners bound; see "Production rollout 2026-12-11". |

No live client, production credential, user adoption or environment
configuration was performed by this task. The supported
`@agent-teams/identity-contracts@0.1.0` package is now published through npm
Trusted Publishing from Identity source `32fdc1b768f8245f8e38a3e8544671868d205027`.
Release run `47446146373` retained artifact `15900376033`; its source archive and
downloaded registry archive both verify to SHA-512
`sha512-JGDFRrHW/DZCPQONogmpLXD3x/sw9vSCTFxRksBRUTIa6OA4kmBx6OK4hvIOoEwjyMlqH1LSd2qYtgomVMg3YA==`,
`latest=0.1.0`, signature/attestation verification passed and the SBOM was
retained. This establishes package publication, not R6 consumer qualification
or Identity service production readiness. Checked-in Web and worker deployment
selections remain native. Staging and production remain pending.

## Applicability and prerequisites

Additive migration `000174_central_owner_adoption` stores hashed intent/browser
identifiers, original proof timestamps and the atomic binding/session outcome.
Its checked-in SQL SHA-256 is
`dea326091377235c7289ceb7aa58cff8e2f437f3555b1cf771994f2f0112154a`, matching
the ordinary application migration catalog. It stores no OAuth code, access
token or PKCE verifier and migrates no users automatically. Apply it after the existing central session/lifecycle migrations.

### Small-cohort data movement

The current user base is small, so do not build a bulk backfill, import service,
migration orchestrator or generic reconciliation framework. Keep existing
ReviewRouter rows and identifiers in place; normal adoption binds the existing
owner to the central account. If an exceptional account genuinely requires data
movement, move only that account manually through an operator-reviewed,
repeatable checklist using the existing database/migration process. Verify the
owner directly and compare that account's User, workspace, membership, role,
entitlement and SCM records before and after. Never merge by email. This is an
exceptional manual operation, not a new automated product workflow.

The existing release catalog admits `000174` as an ordinary application migration
only with its checked-in SQL checksum. Frozen managed92 and historical96
execution catalogs and the historical rehearsal exclude this addition.

The derived `action-dist/conflict-runtime.cjs` is regenerated with
`node scripts/build-conflict-runtime.ts` and verified with its `--check` mode.
Public Action source publication completed for merge source
`ee68af14db1f22dc418a77925242e379001fe278`:
[Sync Public Action Runtime](https://github.com/777genius/review-router-ai/actions/runs/47347831652)
succeeded, publishing
[63e25143a7df0531e48fa35f0c586f4e975c1106](https://github.com/777genius/review-router/commit/63e25143a7df0531e48fa35f0c586f4e975c1106);
its [public push CI](https://github.com/777genius/review-router/actions/runs/47348261106)
also succeeded. Both runs completed on attempt 1. Published Identity contract
and deployment packaging qualification remain required below. Stable
`v1`/`workflow-v1` promotion follows the separate release process and does not
activate central Web authentication.

The shared transport adapters are now owned by
`packages/features/auth/src/infrastructure/identity` and exported through
focused `@reviewrouter/features-auth/identity/*` subpaths. Web imports only the
session adapter; worker imports lifecycle, closure and delivery adapters
separately, so Web does not load worker-only NATS transports.
`integrations/identity/README.md` documents the ownership boundary but is not an
installable runtime package. The auth feature declares the supported Identity contracts and transport packages as regular exact-version dependencies because the production adapters statically import them; the deployment selection remains optional. Identity PR #23 is merged. The supported `0.1.0` registry
release is verified by Identity release run `47446146373` and artifact
`15900376033`: registry integrity matches the source-built archive, `latest`
points to `0.1.0`, and npm signature/attestation verification passed. The
consumer lockfile records that exact registry integrity. The updated R0
harness downloads the public registry archive, compares it byte-for-byte with
the source-built candidate, and requires the frozen Web/worker workspace install
to resolve the published package without a local fallback. Exact-head native
and actual-host results must pass on the reviewed head before this is accepted
as consumer shipping evidence; #1059 retains those results. The separate Identity service implementation
remains a TEST candidate pending its own production-readiness acceptance.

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

## Required production cutover (owner direction, 2026-12-08)

The owner reports that the shared Identity service is already hosted in
production. Reuse that deployment as the single identity authority for
ReviewRouter and other products; do not deploy another Identity service,
Keycloak realm, account directory or parallel SSO system. Hosting availability
is owner-reported, not a verified live readiness receipt. The existing service's
exact endpoint, issuer, authority/incarnation, version, provider configuration
and production qualification still require operator readback against R6.

This is an explicit pending deployment task, not optional documentation or a
completed activation. Include it in the next authorized Identity rollout;
do not close it merely because the ordinary application release or CI passed.

### Minimal operator checklist

- [ ] Reconcile the already-hosted Identity service and existing consumer registry. Reuse its infrastructure and supported contracts; provision only missing ReviewRouter-specific clients, policy and recipient-scoped delivery using the existing R6 contract below. Record no secret values.
- [ ] Confirm live Identity production readiness, exact shipping CI/R0 evidence, staging real-provider sign-in and the single owning Web process topology.
- [ ] Inspect the small existing account population, including any GitLab-only users and owners with existing central accounts. Confirm a supported sign-in path for each affected account before cutover; do not strand GitLab-only users or infer their provider instance.
- [ ] Take the existing operational database backup and record the current deployment versions. Apply only missing additive migrations in order, including `000174`, and verify the ever-bound-owner guard.
- [ ] Deploy the reviewed central Web and worker selections against the existing production Identity service after staging acceptance and production approval. Use the existing deployment and secret management process.
- [ ] Superseded on 2026-12-11: the existing owners are bound once by the operator outside the application while account creation stays `closed`; open it only afterwards (see [automatic sign-in](#automatic-sign-in-and-operator-migration-owner-decision-2026-12-11)). Verify the same local User ID, workspace, memberships, entitlements and SCM grants on each owner's first sign-in. Do not copy password hashes, merge by email, recreate users or reinstall GitHub Apps.
- [ ] Verify new-user sign-in, returning-user SSO, logout, lifecycle/closure handling and continued SCM access. Reconcile every selected account and record any deferred account with its supported access path.
- [ ] Record actual deployment source/image, authority readback, migration receipt, account outcomes and live checks here and in the deployment index. Mark production deployed only after the acceptance gates pass.

Prefer a short, supervised rollout using the existing adoption flow over a
bulk migration job, new service or generalized migration framework. Keep
ReviewRouter product data local and reuse Identity for authentication and
account identity. If a pilot fails, stop further adoption and follow the
compatible rollback procedure below; never restore native authority for an
ever-bound owner. No production action is performed by this documentation change.

## Ordered rollout

1. Follow the [release process](../operations/07-environments-and-release-management.md).
   Reconcile source/image, schema and earlier Identity tasks. Before any adoption,
   deploy the compatible ever-bound-owner guard on every native authority path.
   Select only the small set of existing owners who actually need central sign-in;
   no full user-data census or bulk backfill is required.
2. Apply and verify the minimal `000174` schema after its existing central
   session/lifecycle prerequisites through the existing ordered procedure.
   Record successful migration completion before deploying any central Web or
   worker selection. Compatible Web/worker artifacts retain native selection
   until R6 prerequisites pass. Record actual versions per environment; existing
   user data stays in place.
3. Verify exact live client/policy readback, qualified dependency pins, TLS,
   recipient-scoped lifecycle delivery and separate workload credentials.
   After the migration receipt and R6 prerequisites are verified, select central
   Web/worker construction through the existing reviewed source composition.
   There is no new activation environment flag.
4. Superseded on 2026-12-11: bind each existing owner through the one-off
   operator migration before they can sign in, then verify that the same local
   User and workspace/SCM records are used on first sign-in. Email matching or a
   newly created user cannot substitute for that binding.

## Verification and completion

The R0 PostgreSQL adoption regression snapshots local users, external identities,
workspaces, memberships/roles, workspace entitlements, GitHub App installations,
repository connections and GitHub authorizations. It retains an admin membership
and existing installation/repository link while a separately deleted membership
must remain absent after adoption and returning central login. Require unchanged
local identifiers and assets in the selected environment. Verify lifecycle
denial, closure fencing, logout, restart, expired proof and pending SCM consent.
Wrong browser, owner conflict, stale proof and consumed intents must cause no
partial ownership or grant writes.

Status IO happens before SQL and never renews the original human proof. Lost
process-owned proof requires sign-in. An in-progress adoption must restart after
process loss. A committed adoption with lost HTTP delivery is recovered by
ordinary central login to the recorded binding, not a repeated migration.

Record actual source/image, operator, timestamp and durable verification before
marking an environment `deployed`. Source checks and review outcomes belong to
the [delta plan](../plans/2026-12-04-shared-identity-adoption.md) and PR; they do not
complete environment acceptance.

### Retained sign-in visual follow-up

The controlled [Identity run 47745705488](https://github.com/777genius/review-router-ai/actions/runs/47745705488)
on consumer `003ce309ef8c1fc657d962603138e87e231228ce` completed all ten
jobs successfully on 2026-12-07, attempt 1. The actual-host reports and selected
screenshots in artifact `16036119562` were inspected. This is source-specific
Identity evidence; ordinary CI and acceptance of the selected shipping build
remain separate.

On the light sign-in page at 390 and 1440 pixels, the secondary
adoption/new-account action labels and footer links appeared pale. The four
primary actions remained readable without clipping. Contrast was not measured;
this observation does not establish a disabled state or a production defect.

Include these labels and links in the existing staging UI verification at both
widths. Record the selected source/image and the result before closing the
observation. The retained home screenshot witnesses the Identity/account flow;
full landing-page qualification retains its own checks.

## Retry, partial completion, and rollback

Inspect existing binding and intent outcomes before retrying. Preserve historical
ownership, lifecycle floors, closure fences and local assets. Never delete binding
history or reset proof deadlines as a repair. Bounded cleanup removes expired
unconsumed intents; consumed outcomes remain durable. Keep retry/cleanup limited
to the existing intent rows; do not add a generalized migration-recovery subsystem.

Retain migration `000174` and the ever-bound-owner guard on rollback. After any
adoption, an older native artifact without this guard is incompatible. Compatible
native mode serves never-bound owners and refuses native authority to every
historically bound owner. Those owners need the central path restored; native
rollback does not promise their availability. Follow the existing release rollback
procedure and record the impact.

## Execution log

| Time (UTC)   | Environment          | Operator   | Actual version / image | Observed result                                                                                 | Next action                                                                                                                       |
| ------------ | -------------------- | ---------- | ---------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Not executed | staging / production | Unassigned | Not verified           | Source implementation, controlled qualification and public Action source publication completed. | Qualify published Identity dependencies and packaging; complete live policy/client acceptance and existing rollout prerequisites. |

R6 consumer frozen-install, actual-host and live client acceptance remain
separate from the published Identity contracts and completed Action source sync.
No staging or production Identity activation has been performed.

## Production operator configuration contract (R6)

The following names are the production composition inputs. They are deliberately
separate from every `RR_R0_*` / `RR_R5_*` fixture input. The checked-in
deployment remains native until publication and R6 qualification are accepted;
this table does not authorize a live selection.

### Web process

| Input                                                                 | Purpose / validation                                                                                                                    |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXTAUTH_URL`                                                        | Canonical public HTTPS ReviewRouter origin; no path, credentials, query or fragment                                                     |
| `AUTH_SECRET`                                                         | Existing NextAuth secret, at least 32 characters; never log                                                                             |
| `IDENTITY_ENDPOINT`                                                   | Canonical HTTPS Identity API endpoint; no URL credentials, query or fragment                                                            |
| `IDENTITY_ISSUER`                                                     | Exact HTTPS OIDC issuer; path identifies the realm, no trailing slash                                                                   |
| `IDENTITY_AUTHORITY_ID`                                               | Exact registered authority identifier                                                                                                   |
| `IDENTITY_AUTHORITY_INCARNATION`                                      | Exact registered authority incarnation; never infer from endpoint                                                                       |
| `IDENTITY_CONSUMER_ID`                                                | Must be `reviewrouter`                                                                                                                  |
| `IDENTITY_ACCEPTED_POLICY_ID`                                         | Exact accepted consumer policy from the Identity registry                                                                               |
| `IDENTITY_WEB_CLIENT_ID` / `IDENTITY_WEB_CLIENT_SECRET`               | Human BFF client; code flow, PKCE S256, scope `openid profile identity.resolve:self`                                                    |
| `IDENTITY_WEB_STATUS_CLIENT_ID` / `IDENTITY_WEB_STATUS_CLIENT_SECRET` | Separate Web workload client, only `identity.status:read`; distinct from the human BFF client                                           |
| `IDENTITY_GITHUB_BROKER_HINT`                                         | Exact registered Identity broker hint behind "Continue with GitHub"; required (production `github-app`)                                 |
| `IDENTITY_GITLAB_BROKER_HINT`                                         | Optional exact registered Identity broker hint behind "Continue with GitLab" (production `gitlab-com`); the button is hidden when unset |
| `IDENTITY_ACCOUNT_CREATION`                                           | `closed` (default when unset) refuses unbound Identity accounts; `automatic` creates the owner on first sign-in; other values fail      |
| `IDENTITY_SESSION_COOKIE`                                             | Secure host-only cookie name; use the approved `__Host-` name                                                                           |
| `IDENTITY_SESSION_MAX_AGE_SECONDS`                                    | Cookie lifetime in seconds; its millisecond value must not exceed `IDENTITY_LOCAL_SESSION_MAX_AGE_MS` (see coupled limits below)        |
| `IDENTITY_PERSISTENT_SIGN_IN`                                         | `enabled` keeps people signed in (default `disabled`); follow [persistent sign-in](2026-12-25-persistent-sign-in.md) first              |
| `IDENTITY_REQUEST_TIMEOUT_MS`                                         | Bounded Identity HTTP timeout, 1–10,000 ms                                                                                              |
| `IDENTITY_MAXIMUM_STATUS_AGE_MS`                                      | Status freshness ceiling, 1–60,000 ms                                                                                                   |
| `IDENTITY_CLOCK_UNCERTAINTY_MS`                                       | Non-negative clock uncertainty, strictly below maximum status age                                                                       |
| `IDENTITY_LOCAL_SESSION_MAX_AGE_MS`                                   | Local session ceiling in milliseconds; must be at least `IDENTITY_SESSION_MAX_AGE_SECONDS * 1000` (see coupled limits below)            |
| `IDENTITY_MAXIMUM_LIVE_SESSIONS`                                      | Bounded process-owned proof capacity, at most 10,000                                                                                    |

Since the automatic sign-in change (see the 2026-12-11 section below) the central
Web composition no longer reads `IDENTITY_GOOGLE_BROKER_HINT`,
`IDENTITY_ADOPTION_INTENT_MAX_AGE_SECONDS`,
`IDENTITY_ADOPTION_NATIVE_PROOF_MAX_AGE_SECONDS` or the `GITHUB_APP_*` OAuth
credentials (other Web features still use `GITHUB_APP_*`). The sign-in intent
lifetime is a fixed 300 seconds. Values left in the environment are ignored and
can be removed during a later configuration cleanup.

Both session limits must be positive integers:
`IDENTITY_SESSION_MAX_AGE_SECONDS` is at most 86,400 seconds, and
`IDENTITY_LOCAL_SESSION_MAX_AGE_MS` is at most 86,400,000 milliseconds. The
[production Web composition](../../apps/web/src/features/auth/application/central-production-composition.ts)
also requires
`IDENTITY_SESSION_MAX_AGE_SECONDS * 1000 <= IDENTITY_LOCAL_SESSION_MAX_AGE_MS`;
startup rejects an inconsistent pair with `central_identity_session_policy_invalid`.
These ceilings may shorten the original
Identity proof lifetime; they cannot extend it through status refresh.

The central human callback is exactly
`/api/auth/callback/identity`. It uses the Identity broker and never substitutes
email matching for ownership. The former native GitHub adoption callback
`/api/auth/callback/github` and `/api/auth/adoption` are no longer routed by the
central composition.

### Worker process

| Input                                                                                                                     | Purpose / validation                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `IDENTITY_ENDPOINT`, `IDENTITY_ISSUER`, `IDENTITY_AUTHORITY_ID`, `IDENTITY_AUTHORITY_INCARNATION`, `IDENTITY_CONSUMER_ID` | Same exact registered authority scope as Web                                                                          |
| `IDENTITY_REQUEST_TIMEOUT_MS`, `IDENTITY_MAXIMUM_STATUS_AGE_MS`, `IDENTITY_CLOCK_UNCERTAINTY_MS`                          | Same bounded transport and evidence policy                                                                            |
| `IDENTITY_WORKER_STATUS_CLIENT_ID` / `IDENTITY_WORKER_STATUS_CLIENT_SECRET`                                               | Worker-only workload credential, only `identity.status:read`; distinct from Web status and human clients              |
| `IDENTITY_TERMINAL_CLIENT_ID` / `IDENTITY_TERMINAL_CLIENT_SECRET`                                                         | Separate terminal workload credential, only `identity.closure:participate`; distinct client ID and secret from status |
| `IDENTITY_LIFECYCLE_NATS_URL`                                                                                             | TLS NATS endpoint (`tls://`); certificate verification is mandatory                                                   |
| `IDENTITY_LIFECYCLE_NATS_USER` / `IDENTITY_LIFECYCLE_NATS_PASSWORD`                                                       | Dedicated recipient-scoped delivery credentials                                                                       |
| `IDENTITY_LIFECYCLE_NATS_STREAM` / `IDENTITY_LIFECYCLE_NATS_DURABLE`                                                      | Pre-provisioned stream and durable; ReviewRouter does not create or mutate broker resources                           |

Before selecting the central worker, provision and read back the following NATS
policy with the Identity/NATS operator. The
[lifecycle delivery adapter](../../packages/features/auth/src/infrastructure/identity/delivery.ts)
rejects a stream or durable that does not satisfy these checks with
`delivery-incomplete`; ReviewRouter
does not create or mutate broker resources. JetStream duration values below are
in nanoseconds.

| Resource / field                                     | Required readback                                                                                                                              |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Stream `subjects`                                    | Exactly `["identity.lifecycle.v1.reviewrouter"]`; no additional subject or wildcard                                                            |
| Stream storage / retention / discard                 | `storage=file`, `retention=limits`, `discard=new`                                                                                              |
| Stream `max_age`                                     | Exactly `0` (no time-based expiry)                                                                                                             |
| Stream `max_msgs`, `max_bytes`                       | Both strictly positive                                                                                                                         |
| Stream `max_msg_size`                                | Strictly positive and at most 8,192 bytes                                                                                                      |
| Durable identity / filter                            | `durable_name` equals `IDENTITY_LIFECYCLE_NATS_DURABLE`; `filter_subject=identity.lifecycle.v1.reviewrouter`; `filter_subjects` absent or `[]` |
| Durable delivery / acknowledgement / replay          | `deliver_policy=all`, `ack_policy=explicit`, `replay_policy=instant`                                                                           |
| Durable `ack_wait`, `max_deliver`, `max_ack_pending` | All present and strictly positive                                                                                                              |
| Durable pull limits                                  | `max_batch=1`, `max_bytes=16384`, `max_expires=2000000000` (2 seconds)                                                                         |
| Durable `inactive_threshold`                         | Absent or exactly `0`                                                                                                                          |

Web status, worker status, terminal closure and NATS credentials are separate
from the human BFF credentials. Keep all secrets in the existing environment
secret manager; never place values in source, CI artifacts or PRs.

### Selection and validation order

1. Confirm the already-published supported Identity contracts release and its
   registry integrity/provenance against the exact consumer lockfile.
2. Build Web and worker from the exact R6 dependency lock; verify that the
   compiled output contains no fixture materialization or `RR_R0_*` references.
3. Reconcile the exact authority/incarnation, consumer, accepted policy, broker
   hint, callbacks, scopes, TLS and credentials with the Identity operator.
4. Verify the one-owning-Web-process topology before selecting the reviewed
   central composition. Split-request multi-instance proof continuity remains
   unqualified.
5. While native selection remains active, apply and verify staging migration
   `000174_central_owner_adoption` after the existing central session/lifecycle
   prerequisites through the ordered migration process. Record the successful
   migration receipt before deploying or starting the central Web/worker selection.
6. The sign-in mode follows the deployment's configuration (see
   [deployment sign-in mode](#deployment-sign-in-mode-owner-decision-2026-12-11)):
   setting the Identity inputs above selects the central Web and worker
   compositions, which then require the complete set. Provide them only after
   the migration receipt and all gates pass. After deployment, perform the
   staging acceptance checklist.
7. Production remains a separate operator decision after staging evidence.
   This code task does not create clients, secrets, npm tokens or registry
   entries and does not select production authentication.

## Future GitLab increment (explicitly excluded)

Since 2026-12-11 the sign-in page offers "Continue with GitLab" through the
registered Identity GitLab broker when `IDENTITY_GITLAB_BROKER_HINT` is set. It
only signs in or creates a central-bound owner; it adds no GitLab SCM behavior.
Real GitLab broker E2E against the hosted Identity, the provider-instance
namespace and GitLab SCM connections remain later work. Existing GitLab-only
owners are bound by the operator migration, never inferred in the application.
Historical GitLab identities must never be assigned to an inferred instance.

## Supported Identity contracts release status

The public package source is prepared on protected Identity main:

- Identity PR [#21](https://github.com/agent-teams-ai/identity/pull/21) prepared the public package.
- Identity PR [#23](https://github.com/agent-teams-ai/identity/pull/23) merged the supported `0.1.0` source at `6727046d621e409317a2a488fbe29d32684840a3`.
- Identity PR [#24](https://github.com/agent-teams-ai/identity/pull/24) corrected exact-main CI evidence selection for bootstrap/release and made the PostgreSQL recovery workflow run on protected-main pushes.
- Identity PR [#28](https://github.com/agent-teams-ai/identity/pull/28) merged at `be4bcf9ae126a3a853c2e1de293ec9f8e559f065`; it installs the pinned Go 1.27.4, `protoc-gen-go` 1.36.12 and `protoc-gen-connect-go` 1.21.1 required by both publication workflows. Its exact-head Identity CI, GetTok conformance and repository-admission checks passed.

The earlier bootstrap run `47425311350` failed before packing because the workflow lacked `protoc-gen-go`; Identity PR #28 corrected the pinned Go/Protobuf setup. For run `47432000095` on exact protected-main commit `be4bcf9ae126a3a853c2e1de293ec9f8e559f065`, attempt 1 completed build/pack and registry reconciliation but failed the subsequent registry deprecation readback with HTTP 404; attempt 2 was cancelled before any job step while the protected `npm-package-bootstrap` environment approval was pending.

The later run `47445272960` verified that the exact unsupported `0.0.0` archive already exists on npm with matching SHA-512 integrity `sha512-1pk2Xsqctd3XSJGFtzv6CR1FOjZ+e6lrLPGGuiejeYZEubDs0GKEqzbyrV7ADGeyvmgy7UXVtpuy7JNaNZMAzw==`, successfully applied the bootstrap deprecation and retained artifact `15899521678`; it then received HTTP 403 removing the `latest` dist-tag with the temporary bypass-2FA token. Repeat run `47447016552` received HTTP 422 because it retried the already-applied deprecation mutation. Identity PR [#31](https://github.com/agent-teams-ai/identity/pull/31) merged at `9c41c5d3ec606b70f3b0b4ae21e039841dd36768`; it makes deprecation reconciliation idempotent and moves the guarded `latest` removal into a separate npm OIDC operation requiring the Trusted Publisher's `manageDistTags` permission. On that exact main commit, Identity CI run `47449497988`, PostgreSQL Recovery Drill `47449497916`, Repository Admission `47449498417` and GetTok conformance `47449497892` all passed. The tag-repair requirement at that checkpoint is historical: the supported publication below now establishes `latest=0.1.0`, so the old bootstrap tag repair is not a remaining consumer prerequisite. Bootstrap credential retirement remains an operator reconciliation item; this task does not claim that the temporary token or `NPM_PACKAGE_BOOTSTRAP_TOKEN` secret has been revoked or deleted.

The supported `@agent-teams/identity-contracts@0.1.0` package is published through npm Trusted Publishing from Identity source `32fdc1b768f8245f8e38a3e8544671868d205027`. Release run `47446146373` retained artifact `15900376033`; the source-built and downloaded registry archives match SHA-256 `8b0e129f6e72940930949031ddd85f00d8cc1284980b67031b748c597fcb421b` and SHA-512 `sha512-JGDFRrHW/DZCPQONogmpLXD3x/sw9vSCTFxRksBRUTIa6OA4kmBx6OK4hvIOoEwjyMlqH1LSd2qYtgomVMg3YA==`. The registry `latest` dist-tag is `0.1.0`; npm signature/attestation verification passed and the SBOM was retained.

The supported package publication gate is complete. The remaining consumer gate is exact-head R6 qualification: frozen registry install, compiled Web/worker artifacts, PostgreSQL adoption, browser proof and actual-host lifecycle/closure/shutdown. The checked-in consumer lockfile records the registry integrity; no private tarball or workspace link is a production dependency.

The public package release and the Identity service's production qualification
are separate gates. The Identity contracts README and
`docs/contracts/identity-v1-test-candidate.md` explicitly describe the current
v1 service implementation as a TEST candidate and do not claim the complete
account lifecycle or stronger authentication profile is production-qualified.
Publishing `0.1.0`, verifying its registry integrity and provenance, or passing
ReviewRouter's controlled peers does not change that status. Before central
production selection, the Identity operator must separately qualify the real
provider Authorization Code + S256 PKCE/state/nonce and JWT-verification path,
code replay/wrong-verifier denial, workload-purpose separation, disabled
alternative grants, provider-session liveness/expiry and the accepted closure
semantics. ReviewRouter R6 only consumes the bounded
`PROVIDER_SESSION_CONTROL_V1` profile; it does not enable
`INDEPENDENT_CONTINUITY_V1` or extend human proof through status refresh.
The short proof lease remains an explicit accepted policy/rollout input.

## Completion gates (do not conflate)

| Gate                       | Status           | Evidence required                                                                                                                                                                       |
| -------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ReviewRouter R6 code ready | Tracked in #1059 | Reviewed exact head, executed ordinary CI, exact package pin/integrity, compiled Web/worker artifacts and native/actual-host gates                                                      |
| Identity package published | Complete         | npm registry version `0.1.0`, downloaded archive integrity, signatures and provenance; release run `47446146373`, artifact `15900376033`                                                |
| Staging verified           | Pending operator | Exact image/source, migration receipt, live clients/policies, GitHub browser E2E and selected-owner preservation checks; manual per-account checklist for any exceptional data transfer |
| Production enabled         | Not enabled      | Separate production approval, exact rollout record and post-deploy verification                                                                                                         |

Merging the source PR does not mark the package published. Publishing the package
does not enable ReviewRouter. Passing controlled actual-host peers does not
replace the operator's real GitHub OAuth and staging/production acceptance.

## R6 consumer implementation status

- ReviewRouter R6 composition [#1059](https://github.com/777genius/review-router-ai/pull/1059)
  merged on 2026-12-06 at 21:09:21 UTC as
  `2624f566c2881612c6bbc5c58d9134c256611bf9`. Its exact reviewed-head and
  resulting-main qualification remain linked from that PR; selected shipping
  source and environment acceptance retain their separate gates.
- Production composition source is explicit for Web and worker, while the checked-in native deployment selections remain unchanged.
- ReviewRouter #1058 is merged at `ca7833e0e2ca3797d81c6ec14403f66d3691219c`. R6 advances the joint consumer to GetTok `3cf5b613627c5e5ee793dd2871d2bd559d656252` and tree `33da63ee83bb8194315d8ba2f0ead73bc28f0bff` in the R0 workflow and evidence exporter. The existing native/GitHub/Google joint modes and complete source-custody checks remain required on this pair.
- The #1058 post-merge main verification is complete: main CI run `47435001511` passed all 15 jobs, including static checks, quality, migrations, hosted runtime, installer locks and self-hosted E2E. Main Identity R0 run `47435001505` passed native, actual-host and all eight public evidence shards.
- The R0 harness downloads the exact published Identity contracts `0.1.0` registry archive, verifies its SHA-256/SHA-512 against the retained release receipt and source-built candidate, and requires the frozen Web/worker dependency graph to resolve the published package. No local candidate fallback is accepted.
- The actual-host R0 stage also builds the worker dependency graph, records the compiled `apps/worker/dist/worker-identity-production.js` byte count/SHA-256, imports it under Node's `production` export condition, and uses that compiled factory in the actual worker lifecycle/closure/acknowledgement/shutdown exercise. Only controlled Identity/NATS peers are injected by the TEST construction module; the worker host and lifecycle scheduling remain the existing owners. This is still controlled-peer evidence, not a live production Identity service qualification.
- Ordinary CI and R0 native/actual-host results must match the reviewed head, followed by resulting-main verification. Draft PRs intentionally skip the ordinary heavy CI lanes; a successful Draft aggregator is not execution evidence. The existing `ready_for_review` event runs those lanes. Queued, cancelled and skipped jobs are not passes.
- The frozen consumer graph keeps runtime dependency snapshots in `snapshots`, separate from workspace `importers`. The exact supported `@agent-teams/identity-contracts@0.1.0` release is included in the existing first-party minimum-release-age exclusions; its registry integrity and byte-for-byte source archive check remain mandatory. No global age policy or frozen-lock check is disabled.
- Supported npm package publication is complete and verified. No live client/secret creation, production migration, user adoption, staging activation or production activation is claimed.
- No production GitLab sign-in or new GitLab SCM behavior is included.

Web shutdown ownership is explicit: the selected
`central-auth-deployment.ts` retains the concrete `IdentitySessionAuthority`,
exports an idempotent `closeCentralWebAuth()`, and requests close on SIGTERM
and SIGINT. The worker selection owns its lifecycle, closure and NATS adapters
and joins them from the existing worker shutdown path before Prisma disconnect.

Since 2026-12-11 the central production selector exposes the registered GitHub
Identity broker (required) and the GitLab broker (optional, when its hint is
set); Google is no longer offered. The existing native GitLab provider and
native deployment composition remain unchanged in source. Already-bound owners
still must not fall back to native authority.

Recommended initial bounded values (operator may choose lower values consistent
with the registered Identity policy and the session-limit relationship above):
request timeout 5,000 ms; maximum
status age 60,000 ms; clock uncertainty 1,000 ms; local session ceiling
300,000 ms; NextAuth session cookie ceiling 300 seconds; adoption intent
300 seconds; native GitHub proof 120 seconds; and maximum live sessions
10,000. The implementation requires every value explicitly and rejects
out-of-range or inconsistent values; these recommendations are not defaults.

## Production rollout, 2026-12-10

Owner direction: reuse the already hosted Identity (`https://auth.agentteams.live/realms/identity`, authority `keycloak-primary`, incarnation `identity-prod-20261202-v1`), central-only sign-in with GitHub, and the owner accepted a short sign-in outage because the product has almost no active users.

Done on the production host, all additive to the existing GetTok clients:

- Keycloak realm `identity`: client scope `identity.closure:participate` and four clients `reviewrouter-prod-bff` (human, code + S256), `reviewrouter-prod-web-status`, `reviewrouter-prod-worker-status` (status workloads) and `reviewrouter-prod-terminal`. Created through the existing operator client; secrets are generated into `/etc/platform/projects/review-router/identity-secrets.json` (root, 0600) and never printed.
- NATS: container `rr-nats` (`nats:2.15.3-alpine`, JetStream file store, TLS with the public `identity.agentteams.live` certificate copied from Caddy, published only on the two docker gateways `172.19.0.1:4222` and `172.24.40.65:4222`). Stream `REVIEWROUTER_LIFECYCLE` (exact subject `identity.lifecycle.v1.reviewrouter`, file, limits, discard new, max age 0) and durable `reviewrouter-worker` (pull, explicit ack, batch 1, 16384 bytes, 2 s expiry). Three users: publisher, consumer and provisioner, with scoped permissions. The certificate is a copy; since 2026-12-12 the systemd timer `rr-nats-cert-sync.timer` (daily, `/usr/local/sbin/rr-nats-cert-sync.sh`) installs Caddy's renewed certificate and key when they change (key must match, at least ten days of validity left) and signals `rr-nats` to reload; the current copy is valid until 2027-03-03.
- Identity service: `identity.env` backed up (`identity.env.before-reviewrouter-*`), `IDENTITY_CLIENTS_JSON` extended with the four clients (policy `reviewrouter-ordinary-login`, version 1) and `IDENTITY_LIFECYCLE_RECIPIENTS_JSON` added. The service was recreated with a compose override (`rr-extra-hosts.override.yml`) mapping `identity.agentteams.live` to its gateway. It is healthy and GetTok sign-in and discovery still answer 200.
- ReviewRouter: branch `feat/central-identity-selection-20261210` at `4aca4978f3bca5e60e8bfcde5c836770e515c3d0` selects the central Web and worker compositions, builds the Web composition lazily and renders the root layout per request, because the Identity configuration only exists at runtime. Image `sha256:f3401a1d86cb...` was built on the host and installed through the fleet overlay with the Identity environment (web and worker) and an `identity.agentteams.live` extra host. All four roles run the revision without restarts; the sign-in page offers "Continue with GitHub through Identity".

Superseded on 2026-12-11: in-app adoption was replaced by the operator migration, all 12 existing owners are bound (see the production rollout section); the staging step was skipped by owner decision; the native authentication modules stay in the source as the self-hosted sign-in mode (superseded removal plan; see [deployment sign-in mode](#deployment-sign-in-mode-owner-decision-2026-12-11)). Rollback of an ever-bound owner to native authority is not allowed.

### Sign-in verification and corrections, 2026-12-10

The first browser check of "Continue with GitHub through Identity" failed with HTTP 400 because the central origin check compared the plain-HTTP request URL seen behind the TLS proxy. Two fixes followed on the same branch: the check now uses the proxy-forwarded `Host` and `X-Forwarded-Proto`, with a test for the proxied case. Production now runs `68d97698240cff430f52ae57f082daeb04cffc62` (image `sha256:74c432e6f7d3`): all four roles run without restarts, `/api/auth/providers` answers 200, and the browser chain ReviewRouter, Keycloak realm `identity` (GitHub broker, client `reviewrouter-prod-bff`) and the GitHub authorization page was observed. No GitHub credentials were entered, so a completed sign-in and an owner adoption are not verified. The review path was re-checked afterwards: [canary run 48635955967](https://github.com/777genius/rr-codex-rotating-e2e/actions/runs/48635955967) succeeded with App-authored comments.

## Automatic sign-in and operator migration (owner decision, 2026-12-11)

Status: implemented on branch `feat/central-identity-auto-admission-20261211`
([PR #1088](https://github.com/777genius/review-router-ai/pull/1088), not deployed). It supersedes the unreleased
one-button page from `feat(auth): simplify the sign-in page`, whose blocker
(no path from an unbound Identity account to a usable account) it resolves.

### Owner decision

The owner decided: signing in and signing up are one action; ReviewRouter signs
in through Identity only with GitHub or GitLab (no email or password on the
ReviewRouter page); the first sign-in creates the account; users confirm nothing.
The owner migrates the existing owners (12 users) once, outside the application,
and does not want in-app migration code. The product has almost no active
users, breaking changes are accepted and no legacy path is kept. Because an
early automatic account cannot be re-pointed later, account creation is an
explicit environment setting that stays closed until that migration is done.

This consciously replaces the plan's legacy-migration
[Option A](../plans/2026-11-26-unified-identity-and-scm-connections.md#proof-classes-and-the-legacy-migration-choice)
for ReviewRouter. The in-app dual-proof adoption (fresh native GitHub proof
plus central proof in one browser intent, explicit confirmation and the
adoption intent receipt) and the separate "Create a new account" step are no
longer part of sign-in. There is no in-app linking of existing owners at all:
the residual risk Option A accepted (a stolen live provider session could
confirm a link) no longer applies to the application. It moves to the one-off
operator migration, whose correctness rests on the operator's own verification.

### Behaviour

- `/auth/signin` shows "Continue with GitHub" and, when its broker hint is set,
  "Continue with GitLab". Each posts the public NextAuth sign-in with
  `kc_idp_hint` set to the configured broker, so Identity goes straight to the
  provider without its own login form.
- `IDENTITY_ACCOUNT_CREATION` selects what happens to an Identity account
  without a ReviewRouter binding. It is sign-in mode configuration, read at
  startup; any value other than `closed` or `automatic` fails startup.
  - `closed` (default when unset): a binding signs in its owner; an unbound
    account is refused before any write and returns to
    `/auth/signin?error=AccountNotLinked` ("Your ReviewRouter account is still
    being set up. Please contact support.").
  - `automatic`: after the verified Identity callback the store decides under
    the existing central-account lock, in the same transaction: a binding signs
    in its owner (`existing-bound`); an unbound, unfenced account gets a new
    local User, binding, personal workspace and session (`explicit-new`).
    Concurrent first callbacks converge on one owner. The page then says that
    the first sign-in creates the account.
- No lookup by email, login or provider ID, and no automatic binding of an
  existing ReviewRouter owner in either mode.
- Closure fences, closed bindings and a closed lifecycle floor refuse sign-in
  without provisioning. Lifecycle floors, stale-admission checks, the
  ever-bound-owner guard, CSRF, PKCE/state/nonce, one-use sign-in intents and
  destination validation are unchanged.
- A failed callback returns HTTP 303 to
  `/auth/signin?error=SignInFailed|SignInExpired|AccountNotLinked|AccountUnavailable`
  (with the validated destination) and sets no session cookie. A failed sign-in start
  returns JSON with the same page URL, which the NextAuth client opens.

### Risks the owner accepted

1. **Opening account creation too early.** With `automatic`, an owner who signs
   in before being bound gets a new, empty bound owner. Bindings are immutable
   by database trigger (`protect_central_account_binding`), so this cannot be
   repaired by an ordinary update; the old owner stays unbound and their later
   "Connect GitHub" hits the existing native-identity ownership conflict. That
   is why creation is `closed` by default: set `automatic` only after all 12
   owners are bound (or explicitly deferred) and verified.
2. **Operator verification replaces in-app proof.** Bind an owner only after
   confirming in Identity that the central account's GitHub/GitLab link has the
   same immutable provider user ID as the local owner (`User.githubUserId` /
   `UserExternalIdentity`). Never by email or login. An owner without an
   Identity account cannot be bound in advance; keep them out until they have
   one, or create it with that federated link first.
3. **Open sign-up (with `automatic`).** Any GitHub or GitLab account that
   Identity admits gets a User and personal workspace. Rate limits and abuse
   control belong to Identity.
4. **"GitHub or GitLab only" is a page property.** A crafted sign-in request
   without a hint reaches Identity's own chooser. Enforcing it for this client
   is Identity realm configuration.
5. Existing sign-in limit (unchanged): one Web process keeps at most 32 pending
   sign-in intents for 300 seconds.

### One-off operator migration (outside the application)

For each existing owner, in one transaction on the production database after the
backup: first take the same account lock the application uses
(`SELECT pg_advisory_xact_lock(hashtextextended(key, 0))` with `key` the exact
`JSON.stringify(["auth-central-account-v1", authorityId, authorityIncarnation,
accountId])`, no spaces; see `lockAccount`), so a closure cannot commit between
the checks and the insert. Then verify that no `CentralClosedAccountFence` and no
`CentralAccountBinding` exists for the central account and none for the User;
insert one `CentralAccountBinding` with the exact authority, incarnation and
opaque account ID, the User ID, observed revision, security epoch and attachment
generation equal to (never above) Identity's current values, and `createdAt` /
`factsRecordedAt` set to now. The owner's next sign-in is then `existing-bound`
and records the lifecycle floor. Record completed, pending and exceptional
owners here, without secrets. (The 2026-12-11 run of the 12 owners did not take
this lock; no closure existed for any of those accounts, which were created in the
same minutes, and nothing was fenced.)

### Rollout

1. Deploy this branch's build through the existing release process with
   `IDENTITY_ACCOUNT_CREATION` unset (`closed`). No database migration; worker
   code is unchanged. Verify that an unbound Identity account returns to the
   sign-in page with the "still being set up" message and writes nothing.
2. Bind the existing owners as above and verify each one signs in to the same
   User, workspaces, memberships and SCM grants.
3. Only then set `IDENTITY_ACCOUNT_CREATION=automatic` and restart Web; verify
   that a new GitHub account (and a new GitLab account, once its hint is set)
   gets exactly one new owner.
4. Set `IDENTITY_GITLAB_BROKER_HINT=gitlab-com` only after confirming the
   `gitlab-com` broker on the hosted Identity realm; the GitHub hint stays
   `github-app`. Cancelling at the provider must return to the sign-in page with
   a message.

### Verification on this branch

- PostgreSQL store tests (local PostgreSQL 15): concurrent automatic first
  sign-ins create one owner and never bind an existing owner with the same
  email and GitHub ID; a closed account is neither provisioned nor rebound.
- Web unit tests: with creation `closed` the verified callback asks the store
  only for an existing binding and an unbound account returns
  `error=AccountNotLinked`, while `automatic` asks for automatic admission;
  the mode defaults to `closed` and rejects other values; failed callbacks
  redirect with HTTP 303 and no cookie; removed admissions and unknown brokers
  are refused before sign-in starts.
- Local offline preview screenshots of the page (desktop, tablet, mobile, both
  themes). Not run: the R0/actual-host and joint Identity harness (updated for
  the new buttons and flow, typechecked only) and any real Identity, GitHub or
  GitLab sign-in.

## Deployment sign-in mode (owner decision, 2026-12-11)

Hard-selecting the central compositions in source (PR #1087) left no sign-in
for a deployment without Identity: the worker stopped with
`central_identity_configuration_missing`, every Web page failed in the root
layout, and the self-hosted stack, the browser acceptance harnesses and the R0
native baseline went red. The owner decided that each deployment runs exactly
one mode, chosen from its configuration:

- `identity` (primary, hosted SaaS): any Identity operator input from the Web
  or worker tables above is set. Both processes load the central compositions
  on demand and require their complete validated set; a partial set fails
  startup. There is no fallback to native.
- `native` (self-hosted, supported): no Identity input is set. Web and worker
  keep the native compositions and never load Identity modules. It gets bug
  and security fixes and is developed further when the change is small;
  larger sign-in capabilities go to Identity first.

Two modes per deployment, never two sign-in paths for one user. The single
decision is `authModeFor` in `@reviewrouter/features-auth/auth-mode`; only the
Web (`auth-deployment.ts`) and worker (`worker-identity-deployment.ts`)
composition roots act on it, and `worker.ts` imports the worker root again.
ESLint keeps the central and native Web adapters from importing each other. No
new variable or flag was added. Production already sets the Identity inputs, so
its mode is unchanged; the native modules are kept for self-hosted instead of
being removed. The R0 construction pins for both roots were recomputed for the
new content.

Residual risk: if a hosted deployment lost every Identity input at once, it
would start in native mode. Bound owners would still be refused by the
ever-bound-owner guard, but new native accounts could be created. Keep the
Identity inputs in the managed environment file and verify the sign-in page
after each rollout.

### Unused adoption code to remove in a follow-up

Kept unchanged but no longer reachable from sign-in:
`apps/web/src/features/auth/application/central-adoption-browser.ts` (+ test),
`github-connection-callback.ts`, the `adoption` parameter of
`CentralSessionRequest`; in `packages/features/auth`:
`central-adoption-records.ts`, `prisma-central-adoption-transaction.ts`,
`central-adoption-store-port.ts`, the adoption methods of
`PrismaCentralSessionStore`, the `adopt-existing` choice,
`OpenIdGitHubConnectionOAuth.proveIdentity` and
`central-adoption.postgres.test.ts`; the `CentralAdoptionIntent` table
(migration `000174`), whose removal needs a new migration and an updated
release catalog. The R0 harness adoption scenario was removed with this change.

## Silent return after the short Identity session (owner decision, 2026-12-11)

Identity admits a human proof for at most 300 seconds and a consumer may not
renew it: the status refresh is bounded by the proof deadline. Extending the
local session while the Identity status stays live would break that contract,
so it was not done. Instead a browser that signed in before returns through
Identity with `prompt=none` while its Identity SSO session lives (production
realm: 30 minutes idle, 8 hours maximum). No flag was added; native sign-in is
unchanged.

- Every accepted Identity callback sets a non-secret marker cookie
  (`__Host-rr-return`, 8 hours, `HttpOnly`, `SameSite=Lax`; without the
  `__Host-` prefix on a loopback HTTP origin). Sign-out and a failed silent
  attempt clear it.
- Only page navigations start a return: the sign-in page (without an error) and
  the signed-out dashboard redirect, which sends the visitor to the sign-in page
  with the validated dashboard destination. API and fetch requests never do.
- The sign-in page posts the same CSRF-protected sign-in with `prompt=none`;
  PKCE, state, nonce, the one-use intent and the validated destination are
  unchanged. `prompt` accepts only `none`, never with a broker hint, and the
  authorization URL must carry exactly the requested value.
- Loop guard: starting a silent attempt sets `__Host-rr-return-attempt` for 60
  seconds, during which no further silent attempt starts. `login_required`,
  `interaction_required` or any other failure of a silent attempt lands on the
  plain sign-in page without an error message and clears the marker.
- The marker names must not start with `IDENTITY_SESSION_COOKIE`, because
  NextAuth reads such cookies as chunks of the session token. The composition
  refuses that configuration with `central_silent_cookie_conflict`.

Rollout checks: before deploy, confirm `IDENTITY_SESSION_COOKIE` is not a prefix
of `__Host-rr-return`. After deploy, sign in, wait past the 5-minute session and
open `/dashboard`: it must return without a click. After sign-out, and after the
Identity SSO session ends, the plain sign-in page must show without an error and
without a further redirect.

## Production rollout 2026-12-11 (actual)

- Releases (built on the host by `deploy/hetzner/release.sh`, no migration):
  `6cbc3784`, then `576a0beb` (fix: the live Identity authority is shared
  across Next server bundles; `/dashboard` redirected to `/` with a valid
  session), then `da0fe8b5` (silent re-login with `prompt=none`, GitHub login and
  avatar in the header), then `d2538349` (the review pause control moved into
  the repository setup details; `IDENTITY_ACCOUNT_CREATION=automatic` and
  `IDENTITY_GITLAB_BROKER_HINT=gitlab-com` on the web role through the overlay).
  After #1087 was merged (`e7e72e0e`) the review follow-ups of
  [#1091](https://github.com/777genius/review-router-ai/pull/1091) were shipped
  as `5fc2a88462105dbe1274b021e4ba757b9bc8e1bb` (expired silent callback stays
  quiet, silent sign-in failure clears its status, `Paused` badge on collapsed
  repository rows, complete lazy `webAuth` proxy). Final state: web, api, worker
  and scan on that revision, `/ready` 200, sign-in and dashboard checked in a
  browser, `IDENTITY_ACCOUNT_CREATION`, both broker hints unchanged.
- Source CI for these heads was queued behind other repositories' runs on the
  account when they were deployed; PR #1088 was merged without a finished CI run
  on its final head, on the owner's instruction, and the owner merged #1087 into
  `main` (`e7e72e0e`) while its required checks were still queued behind other
  repositories' runs; failures on `main` are fixed forward.
- Operator migration: the owner signed in once while creation was `closed`
  (Identity account `01a239f0-07e4-741c-97ac-2317eb4257e7`, attached to the
  `reviewrouter` consumer), then one `CentralAccountBinding` was inserted for the
  local owner whose `githubUserId` equals the Keycloak GitHub federation id
  (`13103045`). The other 11 owners were bound without
  signing in: a one-off operator script, run on the host, created for each a
  Keycloak user with the GitHub federation link (alias `github`, numeric GitHub
  id from the local `User`), the Identity account, the `reviewrouter` attachment
  and the `account.attached` outbox event in one Identity transaction (mirroring
  `resolveSelf`, after a `pg_dump` of the Identity database), then the
  `CentralAccountBinding` with the observed values read back from Identity.
  Identity rejects an impersonation session (no `auth_time`), so impersonation
  cannot create accounts. Result: 12 of 12 bindings, 12 lifecycle floors, the two
  remaining unpublished outbox rows are old GetTok events. The users sign in with
  GitHub as usual; no real sign-in of those 11 was exercised. Then
  `IDENTITY_ACCOUNT_CREATION=automatic` was enabled.
- Verified with a real browser: GitHub sign-in through Identity, dashboard with
  the four existing workspaces and repositories, header shows the GitHub login,
  and a silent return after the 5-minute session expired.
- GitLab: OAuth application created on gitlab.com (callback
  `https://auth.agentteams.live/realms/identity/broker/gitlab-com/endpoint`);
  its credentials are stored root-only on the host. The approved broker tool
  refuses GitLab, so the `gitlab-com` broker was created with a temporary
  Keycloak admin (owner-approved), which was deleted afterwards. The broker
  mirrors the GitHub one (`identity-first-broker-no-link`, no token storage).
  `IDENTITY_GITLAB_BROKER_HINT=gitlab-com` is set; a browser check reached the
  GitLab authorize screen with the right application and scopes. On
  2026-12-12 the owner's GitLab account was authorized there; Keycloak then
  stopped in `first-broker-login` with "User with email ... already exists",
  because the GitLab primary email equals the email of an existing migrated
  user and `identity-first-broker-no-link` deliberately never links by email.
  The policy is unchanged; the visitor sees a Keycloak error page. A GitLab
  sign-in with a new email has not been exercised, and linking a second
  provider to an existing account belongs to the planned account-linking
  feature.
- GitLab with a new email and the account lifecycle, run on 2026-12-12 with a
  disposable GitLab account (own e-mail alias, signed up for the check; its
  primary e-mail is not in Keycloak). GitLab sign-in created the Keycloak user
  (`gitlab-com` link), the Identity account with a `keycloak-primary` binding
  and `reviewrouter` attachment, and the RR user, binding and personal
  workspace; the session saw 0 repositories and no GitHub authority. An
  Identity-side `suspend` reached the RR lifecycle floor in about 3 seconds and
  refused sign-in; `enable` restored it only after a fresh authentication (the
  existing SSO session predates the authentication cutoff). `close` (run on the
  host through the Identity core `transitionAccount` use case on this account
  only, guarded by account and subject) produced the RR terminal fence, revoked
  sessions, reported `repair-required` and refused sign-in. It exposed one
  defect: the ordinary CLOSED status failed with `counter-conflict` after the
  fence and was retried forever. Fixed in
  [#1095](https://github.com/777genius/review-router-ai/pull/1095), shipped as
  `6e4f98721f225b9762b48e9aa832c578f9c182ee` (floor `closed`, 0 pending events,
  no failures in the worker log). Erasure has no implementation (the closure
  participant never reports `erased`), so it was not exercised. Live
  sign-in of the 11 migrated owners is not required by owner decision
  (2026-12-12: they are migrated by the operator without signing in); their 12
  of 12 bindings were checked for consistency across Keycloak, Identity and RR.
  Erasure is not implemented and not exercised (separate future work). R1
  step 3 was verified on RR `5385caf2` with the owner account linked to GitHub
  and GitLab and its `get-tok` role temporarily lowered to `member` (restored);
  see the [separation record](2026-11-28-identity-scm-separation.md).
- Review path: the disposable canary PR (rr-codex-rotating-e2e #147) received a
  push, the production control plane dispatched the review workflow and run
  `48866019552` completed successfully on this build.
- Identity limits a sign-in admission to about 300 seconds, so the session cannot
  be extended by configuration; silent re-login covers it while the Keycloak SSO
  session lives (idle 1800 s, maximum 28800 s in the production realm).
