# Identity R0: NextAuth adapter compatibility

This disposable compatibility fixture is part of R0 in the
[accepted Identity and SCM plan](../../ai-docs/plans/2026-11-26-unified-identity-and-scm-connections.md).
It does not change Review Router's production providers, cookies, principal,
Prisma models, migrations or defaults. It uses the public NextAuth 4.24.15 API,
the existing Next 16.4.6 runtime, real Keycloak, real PostgreSQL and the exact
Identity candidate `a5cb13ddcf8208aba4aafea4cb5e42aa7fff70e6`.

## Questions this fixture answers

- Explicit `state`, `pkce` and `nonce` checks reject actual authorization flows
  with altered state/nonce or a downgraded PKCE method. Keycloak's built-in
  NextAuth provider does not select nonce by default.
- A genuine OIDC response without an email claim can resolve a central subject,
  create a local owner and issue a database session without email lookup or a
  synthetic email identity. The TEST client's scopes omit email; this does not
  claim an upstream GitHub or GitLab account without an email was exercised.
- The public adapter's separate `createUser`, `linkAccount` and `createSession`
  calls can share a request-owned PostgreSQL transaction. A real database
  failure after binding rolls all local rows back. The HTTP response is withheld
  until a positively adopted new local session commits.
- Repeated session reads cannot extend the original database deadline, even
  when NextAuth requests a rolling update. The original opaque cookie becomes
  unusable at that deadline. A separate live session is denied after local
  logout, preserving its local owner and original issuance facts.
- A real database logout failure produces HTTP 503 without a misleading cookie
  clear or successful signout response, even if NextAuth catches that adapter
  error internally. The unchanged live session proves that negative control.

The owning route creates options and its adapter per request. OIDC exchange and
Identity `ResolveSelf` complete before the lazy transaction begins. No provider
network call runs inside that transaction. Adapter exceptions may be swallowed
by NextAuth and converted into redirects, so a resolved handler or HTTP 302 is
insufficient evidence of a successful callback. Commit also requires this
request's newly created session, its exact opaque cookie, an allowed success
redirect and a still-live database row. Every other callback rolls back.

`AdapterUser.email` requires a string in this pinned version. Only its ephemeral
presentation object uses `""` for an absent claim. PostgreSQL retains `NULL`,
email lookup is forbidden, and the public session maps the field back to `null`.
No email value identifies, links or migrates a local owner.

NextAuth's cookie expiry envelope may still roll on a session read. Acceptance
is bounded by the immutable PostgreSQL deadline, so replaying that original
cookie after the deadline is denied even if its browser expiry moved forward.
The fixture does not claim that the `Set-Cookie` expiry field stays unchanged.

## TEST scope

The fixture's 20-second session cap and 2-second clock allowance are deliberately
bounded TEST values. The session deadline is clipped
to the real initial Identity status and admission deadlines. It selects no
production freshness, retention, migration or recovery policy. It stores no
provider access or refresh token. Its tables live only in an empty database
named `review_router_identity_r0_test`; they are not application migrations.

This slice does not finish R0, qualify upstream broker logins, migrate legacy
assets, implement production central lifecycle admission, or qualify an old
local cookie as fresh reauthentication. A callback that reuses an existing
local session without issuing a new one fails closed in this fixture. R2 must
make that explicit-login policy concrete after the supported adapter behavior
has been measured. D3-A is selected; D3 proof scope/age, D4 retention/restore,
D6 legacy ownership and D8 native-session enforcement remain separate owner
decisions. Published P5 packages and complete RR qualification remain R6 gates.

## Recorded native qualification

[V5 run 46190374763](https://github.com/agent-teams-ai/identity/actions/runs/46190374763)
passed on 2026-11-28, using helper commit
`1da52ce80f718faf562a288da857a2edcabd1685` and the exact Identity producer above.
The run materialized the public contracts package with the producer's native
build and `pnpm pack`, generated the fixture lock with pnpm 11.28.7, and then
installed from that frozen lock. TypeScript 7.0.2 passed before runtime startup
and again after Next generated its types. Real NextAuth, Keycloak, PostgreSQL,
Connect and Chromium completed all nine scenarios:

| Witness                               | Observed result                                                               |
| ------------------------------------- | ----------------------------------------------------------------------------- |
| `nonce-rejected`                      | Altered authorization nonce is refused without creating local owners.         |
| `state-rejected`                      | Altered authorization state is refused without creating local owners.         |
| `pkce-downgrade-rejected`             | The provider rejects a downgrade from S256 to plain.                          |
| `atomic-callback-rollback`            | A real PostgreSQL session-insert failure rolls back user and binding.         |
| `missing-email-resolved`              | A real response without email creates the binding and a live session.         |
| `existing-cookie-not-reauthenticated` | Reusing an old local session does not count as fresh local reauthentication.  |
| `absolute-session-expiry`             | Reads preserve the database deadline; the original cookie is denied after it. |
| `failed-logout-not-acknowledged`      | A real PostgreSQL logout failure returns 503 without clearing the cookie.     |
| `live-local-logout`                   | Successful logout denies the still-live original cookie.                      |

Owned-process cleanup and source custody passed. The Keycloak launcher receives
the fixture's SIGTERM and uses its documented exit code 143; acceptance also
requires a reaped leader and an empty owned process group. A pre-existing
nonzero exit, an unexpected process exit or forced termination remains a failure.

The retained GitHub artifact is `15280549427`. Its ZIP SHA-256 is
`a1ece43db2578ad669a37e7de69746a436acc434016707c3f1525eec023bab5d`;
the reviewed 18-file source manifest SHA-256 is
`013727c315bc649931ebdaa7320bf8e5e68d0efa5ad77d749e3a48770ac4aaf7`.
The committed native lock has SHA-256
`13e254ab3ee73956052142d3056feee0a82527173e4de224bd6e9746b8d94d24`.
The contracts tarball, provenance and lock were byte-identical across the four
native candidates. These results belong to that exact fixture qualification;
the integration commit still requires its own consumer checks.

## Permanent consumer workflow

[Identity R0 compatibility E2E](../../.github/workflows/identity-r0-e2e.yml)
checks the exact consumer commit, builds the immutable Identity producer and
installs the fixture from its committed native lock. It runs for matching pull
request and `main` changes, and exposes a reusable `source-sha` input for an
exact consumer commit. It derives the fixture manifest from checked-in source
and records all tracked inputs from both repositories before native execution.

The workflow runs strict compilation before and after the browser exercise,
requires every named scenario and complete cleanup, and verifies source and
lock bytes again before sealing the artifact. Its bounded artifact retains the
source manifests, tool versions, native package/provenance, lock and final
result. Private service logs, tokens and browser protocol data are not uploaded.
The ordinary consumer CI gates remain separate requirements.

## Native reproduction

The native harness accepts only the declared loopback TEST databases and owns
the Keycloak, Identity and Next processes it starts. It refuses nonempty
databases and does not truncate an existing database. Use the exact Identity
checkout above, its pinned Keycloak/JVM, and a real Chromium executable. The
permanent workflow is the executable setup reference, including the isolated
databases, verified archive downloads and source-manifest preparation. With
those prerequisites and environment variables in place, the qualification
sequence from the repository root is:

```sh
"$RR_R0_IDENTITY_PNPM" --dir "$RR_R0_IDENTITY_ROOT" install --frozen-lockfile --ignore-scripts
node scripts/identity-r0-e2e/prepare-contracts.ts
pnpm --dir scripts/local-checks/native install --ignore-workspace --frozen-lockfile --ignore-scripts
pnpm --dir scripts/identity-r0-e2e install --ignore-workspace --frozen-lockfile --ignore-scripts
pnpm --dir scripts/identity-r0-e2e run check
pnpm --dir scripts/identity-r0-e2e run e2e
pnpm --dir scripts/identity-r0-e2e run check
```

Use Node 26.11.1, consumer pnpm 11.28.7 and a separate producer pnpm 11.20.0
executable selected by `RR_R0_IDENTITY_PNPM`. The contracts preparation step
requires `RR_R0_IDENTITY_ROOT`, verifies the exact producer commit and clean
tracked inputs, and owns its declared native build and package operation.
Its tarball and provenance stay under `tmp/identity-r0/`. The workflow consumes
the committed native lock without regenerating it. A deliberate dependency
update must regenerate and qualify that lock with the actual native pack.
Generated bindings are consumed from the built public package; they are never
copied or edited by hand.

The runner also requires `KEYCLOAK_HOME`, `JAVA_HOME`,
`RR_R0_BROWSER_EXECUTABLE`, `RR_R0_DATABASE_URL`,
`RR_R0_IDENTITY_DATABASE_URL` and `RR_R0_KEYCLOAK_DATABASE_URL`.
The workflow supplies `RR_R0_REVIEWED_INPUTS` and its
`RR_R0_REVIEWED_INPUTS_SHA256` from the exact checked-in fixture. Every authored
fixture byte is checked before native startup and after cleanup. The committed
lock is checked separately. Next's `next-env.d.ts` and `tsconfig.tsbuildinfo`
remain generated files, and `.next/` remains a build cache; authored
`tsconfig.json` must remain unchanged. Effective strict checking runs before
and after Next. `next-env.d.ts` is retained in the native artifact, not committed
with references to a transient `.next` tree.
Their database names are respectively `review_router_identity_r0_test`,
`identity_r0_test` and `keycloak_identity_r0_test`. The RR database requires its
existing disposable PostgreSQL 17.5 profile from the `release-authority-pg17-contract`
job in [CI](../../.github/workflows/ci.yml). The Identity and Keycloak databases
require PostgreSQL 18.7 from the exact producer's runtime manifest. These are
separate native servers; qualification does not substitute one for the other.
Credentials and browser protocol data remain private; the final bounded report
contains completed case names and source provenance, not cookies or tokens.
