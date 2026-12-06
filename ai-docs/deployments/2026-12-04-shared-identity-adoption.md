# Existing-owner shared Identity adoption: deployment

- Task ID: `2026-12-04-shared-identity-adoption`.
- Goal: explicitly connect an existing GitHub ReviewRouter owner to shared Identity while preserving local users, workspaces, memberships, roles and SCM grants.
- Affected targets: Web auth, existing lifecycle worker, PostgreSQL, optional Identity integration packaging and the derived conflict-runtime artifact.
- Implementation: [PR #1057](https://github.com/777genius/review-router-ai/pull/1057)
  merged on 2026-12-04 UTC as
  [ee68af14db1f22dc418a77925242e379001fe278](https://github.com/777genius/review-router-ai/commit/ee68af14db1f22dc418a77925242e379001fe278),
  from final reviewed head
  [2109353c38b3b502142fccada43a955f1f8269e8](https://github.com/777genius/review-router-ai/commit/2109353c38b3b502142fccada43a955f1f8269e8).
- Source qualification: merge-main [CI](https://github.com/777genius/review-router-ai/actions/runs/47334854232)
  passed all 15 jobs; [Identity qualification](https://github.com/777genius/review-router-ai/actions/runs/47334854332)
  passed native, actual-host and all eight evidence exporters. Both runs used
  `ee68af14db1f22dc418a77925242e379001fe278`, attempt 1.
- Initial implementation reference: `2f9285aa8cf04988dcb1bcff936c065067d89391`;
  the final reviewed head above includes the later review corrections.
- Source review: ReviewRouter `e44b4c6293b66024ad805fc7681c5c59553b954b`, Identity `94b7fa3db21c7ab87001ecfbc793f70d536747b1`. These are inspected inputs, not an installed release.
- Dependencies: existing [Identity plan](../plans/2026-11-26-unified-identity-and-scm-connections.md), [R2 persistence](2026-11-28-identity-r2-persistence.md) and [actual Web composition](2026-11-29-identity-actual-web-composition.md).
- Last updated: `2026-12-06`.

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

| Time (UTC)   | Environment          | Operator   | Actual version / image | Observed result                                                                                 | Next action                                                                                                                       |
| ------------ | -------------------- | ---------- | ---------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Not executed | staging / production | Unassigned | Not verified           | Source implementation, controlled qualification and public Action source publication completed. | Qualify published Identity dependencies and packaging; complete live policy/client acceptance and existing rollout prerequisites. |
