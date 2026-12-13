# Explicit GitHub connection consent

- Task ID: `2026-11-29-identity-r4-github-consent`.
- Goal: users choose GitHub repository access separately from signing in, with
  explicit reconnect/disconnect and recoverable consent failures.
- Affected services: Web and the application PostgreSQL database; API for the
  later #1044 authorization-webhook correction. Configured GitHub App callback
  registration is an environment-owned prerequisite.
- Implementation: continuation of [PR #1039](https://github.com/777genius/review-router-ai/pull/1039)
  under the [accepted Identity/SCM plan](../plans/2026-11-26-unified-identity-and-scm-connections.md#r4--separate-product-connection-consent-and-credential-custody).
- Source reference: the historical R4 implementation was published at
  `f7ce5f86e86d2716afd2a016c3f23f25dc3b5b42` and is preserved through
  consumer `25d62051ca23acb5dfde99f0a07992d6d1d52e9a`.
  The reviewed corrections passed source qualification on `59ee5bfa` in run
  `46251107938`; those results remain historical for that exact source.
  Product commit `43463c0c1fad3f4435fb5df777f8e27146f65081` adds one owning
  paragraph-wrapping class after the connected-state viewport assertion failed.
  Its fresh source qualification passed all 52 PostgreSQL and 40 unit cases.
  Run `46270141856` passed the exact original-POST 303/expired and stale-tab
  recovery assertions, then failed the immediate End-key Sign out focus assertion.
  The subsequent run `46271696443` passed that focus stage and the synthetic
  signout-failure checks, then timed out waiting for the page heading before its
  error-state screenshot while the menu was open. Neither attempt completed the
  UI matrix. The earlier joined source was consumer `840212f103fc304d18f84493fcf0416a6cbd118e`,
  including main `661c8dd3`, the native merged root lock and the shared toast
  title correction. Run `46277398834` passed all 45 fresh phases, all 52
  PostgreSQL / 40 unit cases and the complete six-context UI matrix with
  input `c6d559a4`. All 18 actual PNGs were inspected successfully. Separate
  fresh R3 run `46279056085` passed on the same consumer. Ordinary final PR
  gates remain separately owned; earlier receipts retain their exact source
  scope and environments remain pending.
- Latest executed source: consumer `2365b0d69b8e58afc6213ba306fe0eb76121397d`,
  tree `bd88ed2d4c0accdf8ca6ded2da427ce2b8954cb3`. Run `46297964828` passed
  all 45 phases, 52 PostgreSQL / 40 unit cases, 178 migrations and the complete
  six-context UI matrix. All 18 PNGs were inspected. Separate ordinary R3 run
  `46297744909` also passed. These exact-source results do not predeclare any
  later source, protected merge, resulting-main run or deployment successful.
- Dependencies: existing GitHub grant custody/revision fencing, the ordinary
  application schema including migration `000169`, and the configured public
  Web origin. No central-auth cutover or new feature flag is included.
- Last updated: `2026-12-12`.

## Environment status

| Environment | Status      | Deployed version | Evidence / next step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------- | ----------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| staging     | `pending`   | Not verified     | Complete ordinary final PR gates; reconcile callback/schema/fleet prerequisites.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| production  | `installed` | RR `5fc2a884`    | Source is included in the running fleet (revision 5fc2a884, 2026-12-11), including the #1044 API follow-up; migration `000170` was applied on 2026-12-02 ([paired 246](2026-12-01-paired-action-246.md#migrations-acl-and-remaining-activation)). Actual sign-in evidence: [adoption rollout](2026-12-04-shared-identity-adoption.md#production-rollout-2026-12-11-actual). Task-specific live verification: GitHub App registration of `/api/connections/github/callback`, explicit consent/decline/reconnect/disconnect on a disposable account (step 5) and the #1044 authorization-webhook 200/401 behaviour remain unverified. Live check 2026-12-12 on `2ed54561`: the App callback `/api/connections/github/callback` was added to the GitHub App by the owner; before that GitHub refused the redirect. The first callback then failed on `iss mismatch` (GitHub sends `iss=https://github.com/login/oauth`, RFC 9207); fixed in the OAuth adapter, and the owner's real connect ended with `GitHub connected` (`result=connected`). Disconnect and the declined path were not exercised live. |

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

### Latest executed source: consumer 2365

[Run 46297964828 / job 141456143455](https://github.com/agent-teams-ai/identity/actions/runs/46297964828/job/141456143455),
attempt 1, passed on exact consumer `2365b0d69b8e58afc6213ba306fe0eb76121397d`,
tree `bd88ed2d4c0accdf8ca6ded2da427ce2b8954cb3` (5,230 tracked files).
Identity qualification helper `3d9025e8e295c35704adaf00ef2184f1e17a315c`
uses the already checked-in fixture. All 45 fresh phases passed, including
52 real PostgreSQL and 40 unit cases, frozen native installation, auth, installation, Web and tooling strict checks,
architecture checks, all 178 application migrations and owned cleanup.
The complete source census changed only the declared `apps/web/next-env.d.ts`
output, yielding observed tree `c69bd4fcf538e21737cf9a2f20205a8e6b7c401e`.
The root lock and all 178 SQL files remained exact.

[Artifact 15324659541](https://github.com/agent-teams-ai/identity/actions/runs/46297964828/artifacts/15324659541)
is 4,968,648 bytes, SHA-256
`6787b3bec0aaf029d9edbc8786c9aab00b18538dd030b9542a648902358621a4`.
Independent reviewers reused the existing archive and verified its closed
31-member inventory, all 30 output digests, all named test cases with zero
failures/skips/todos, the full source trees, migration census and resource cleanup.
All six viewport/theme contexts passed the five required interactions. The
200% text-size witness passed. All 18 original PNGs were visually inspected:
12 at 390/900 pixels and six at 1440, across both themes and all three states.
Long labels wrap, controls stay usable and the signout error/retry text is legible.
All six fixed poster requests were locally fulfilled; unexpected external
requests and browser runtime errors were zero.

The [durable independent review bundle](https://api.github.com/repos/777genius/review-router-ai/git/blobs/496ce46530954cfaac7a37bac403c8e8b318b393)
is Git blob `496ce46530954cfaac7a37bac403c8e8b318b393`, 44,345 bytes,
SHA-256 `b5c960106c835342e4eb4e990f07baa2b6947bea577ba66f22cad91495741b36`.
It includes archive/source reviews and the separately attributed 12-image and
six-image visual reviews. The original automated artifact is not rewritten.

This qualifies actual `apps/web` connection pages/handlers, PostgreSQL and
Chromium with declared TEST JWT/grant seeds, controlled decline, first-signout
HTTP 503 and local poster bytes. It does not qualify upstream GitHub/GitLab
credentials or central login in actual Web. The separate [ordinary R3 receipt](2026-11-29-identity-r3-live-proof.md#latest-executed-source-consumer-2365)
passed on the same source in run `46297744909`. Protected merge, natural main
checks and any later changed auth/schema source retain their own required gates.
Staging, production and provider registration remain pending. The earlier
joined-source and failed-attempt records below preserve their exact scope.

### Historical joined-source native and UI qualification

[Run 46277398834 / job 141391623600](https://github.com/agent-teams-ai/identity/actions/runs/46277398834/job/141391623600)
completed successfully on `2026-11-29 15:22:49 UTC`. Its exact source includes the
joined main runtime, merged lock and current shared notification-title correction.
It executes the six frozen TEST files from `c6d559a4` without changing product
authentication or substituting the old retained-source test reports.

| Boundary                           | Exact evidence                                                                                                                                                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Consumer commit / tree             | `840212f103fc304d18f84493fcf0416a6cbd118e` / `ac89cd4a85a6687e00900303c01525d4c551b227`                                                                                                               |
| Identity helper                    | `55df5b6e60e07c99d9e70bfa65a45020fa4e75d6`                                                                                                                                                            |
| Frozen six-file UI input           | `c6d559a4b77d552d50970c81e1acfc8631aa00e3`; SHA-256 `cffc0e65dfec0ce97640a7c06be72d8369f32d482a93199744079fbb2fd19436`                                                                                |
| Input manifest                     | SHA-256 `897ff3ee6ec09fd175352e97333d01f414057703d22340ba45d875f58bfe49ac`                                                                                                                            |
| Combined tree before native output | `097ffa14a7a153110cea93dfbd9d74538de58560`, 5,179 files: 5,173 consumer files plus six TEST additions                                                                                                 |
| Observed tree after Next           | `5256229e5bb5a3cb4ee7492cd6bc34ec0d2eaacb`; only owning `apps/web/next-env.d.ts` differs                                                                                                              |
| Artifact                           | [15316259841](https://github.com/agent-teams-ai/identity/actions/runs/46277398834/artifacts/15316259841), 4,993,497 bytes; SHA-256 `a01062fdb0b2d6f22921bbd91cd6821f113308bb6c18c305ed9ad54791e1b474` |

Independent archive review verified the closed 31-file inventory, all 30 declared
output hashes, all six returned source files, both complete source snapshots and
the Git trees above. All 45 fresh native phases passed, including native frozen
installation/build/generation, owning format/lint/strict and architecture gates,
the full application migration chain, browser checks and mandatory cleanup.
All 52 named PostgreSQL cases across five files and all 40 named unit cases
across 11 files passed with no skipped, pending or todo cases. The test databases
were dropped and the owned PostgreSQL instance was stopped and removed; the
before, post-test and post-UI censuses contain only the same three baseline databases.

All six viewport/theme contexts (390, 900 and 1440 pixels, light and dark) passed
the same five required checks: missing-state feedback, real begin and callback
around a controlled decline, seeded connected-state rendering, real disconnect
with stale-tab recovery, and synthetic first-signout failure followed by real
CSRF signout. The exact held original stale POST returned 303/expired; request,
revision, cookie, identity and shared-asset assertions remain intact. Actual
Tab/Enter/End/Escape and focus assertions passed. The connected/900/light case
also passed the computed 200% root-font-size witness; that is separate from the
18 ordinary-scale screenshots.

All 18 original PNGs were inspected. The long connected name stays inside its
paragraph, controls and focus outlines remain visible, and the error title and
retry explanation are readable at all three widths in both themes. This proves
the current `840212f1` title class, whose product blob is
`bff7d1a62e366cd2ff41fba3ab065a6dd353ab1e`; it does not substitute the distinct
earlier danger-tone-only patch. The immutable automated manifest correctly says
visual review was pending when produced. This later review records its completion
without rewriting the original artifact.

The exact source-pinned homepage poster was intercepted and fulfilled with local
static SVG bytes once per context, after the successful real logout reached `/`:
six observed and six locally fulfilled requests. No request was sent to Mux.
All other external requests remained rejected; unexpected external requests and
browser runtime errors were both zero. This new witness does not recover the
unrecorded destinations of the six requests in historical run `46273210651`.

JWT sessions, initial grants, the decline peer, the first HTTP 503 and the local
poster are explicit TEST inputs. The running product Web UI, owning handlers,
PostgreSQL transactions, Chromium and successful native CSRF signout are real.
External GitHub/GitLab provider qualification, central product sign-in and
deployment remain unqualified. This run does not execute R3. Earlier RR59,
`43463c0c`, and the separate `338e7668`/`70a93160` UI proof keep their historical
source boundaries; none is relabeled as this joined-source result.

The executed six-file fixture is checked in byte-for-byte, including its
pre-execution README. This record supplies the later run and visual result.
The four documentation updates are outside the executed tree above. Ordinary
checks for their final integration commit are owned by the live
[PR #1039 checks](https://github.com/777genius/review-router-ai/pull/1039/checks),
separately from native qualification. Hosted Actions executed this successful
job; the earlier billing interruption is historical, not a current source blocker.

### Durable receipts and the ordinary-CI test follow-up

The [durable R4 evidence packet](https://api.github.com/repos/777genius/review-router-ai/git/blobs/1c57a2530d0fc0180ed9801698f45ab735531a9d)
preserves the exact public manifest, native results, both named-case projections,
UI manifest/progress and complete independent root/peer/image-review receipts.
Its Git blob is `1c57a2530d0fc0180ed9801698f45ab735531a9d`, 156,818 bytes,
SHA-256 `cbce0ce6ed3e1a1b11032fd058afacbe786c547761d5d073d44010404703375e`.
The sealed manifest has SHA-256
`96570a5b50ff75259029e5b5cd83ada10aa7459ab18991e9334aa14ec4ccbc07`;
the 52-case PostgreSQL and 40-case unit projections have SHA-256
`e22c68eaa10ab3607ae6b562acb0faec57aaf8259c4ab6cd61a51c609d7b3332`
and `1ad069cc41809990723cdc30629b4ba940df1823272288c6fc91bdf940c4535e`.
The packet contains the full later review of all 18 actual PNGs, SHA-256
`c262e4cc7a298cec02e7ba557fe0adc17b57df44a19c20324b483ed8f486f574`,
without changing the artifact's original pending-visual-review field.

All six checked-in UI files remain byte-identical to the successful input,
including README blob `940278448da8f3a9bc21becba1860b2a9edf8494`.
Its preparation-time statements that qualification remains required are the
immutable pre-execution record; actual `55df5b6e` satisfies those requested
R4/UI checks. The fresh R3 record above is also preserved with its exact
`840212f1` / `5b51856e` inputs.

Ordinary CI on the exact `840212f1` tree separately found an omitted public-auth
export in the provider-accounts test loader and an outdated 173-entry migration
expectation. The subsequent corrective overlay is limited to three TEST files:

- `packages/features/provider-accounts/tests/register-source-loader.mjs`
  redirects its auth boundary to the new TypeScript bridge.
- `packages/features/provider-accounts/tests/auth-source.ts` reexports the real
  public `assertWorkspaceAdminAllowed`, `assertGitHubIdentityOwner` and
  `lockExternalIdentityOwner`; it adds no mock owner or duplicate SQL logic.
- `packages/features/review-config/src/tests/gateway-configuration.postgres.test.ts`
  keeps a closed 175-entry inventory and 36-entry tail, explicitly including
  `000169_central_identity_sessions` and `000170_github_connection_consent`.

Those harness changes preserve product code and all six qualified UI blobs,
but are outside the exact source inventories of `55df5b6e` and `1898c00b`.
Their targeted validation and ordinary final-head/resulting-main CI remain
separate requirements. No unexecuted local PostgreSQL check, later-tree native
pass, merge completion or environment rollout is inferred from these receipts.

### Current catalog admission and generated-runtime follow-up

The three test-harness changes above were qualified on consumer
`a518fed7009a104412586434f81c4e7bd143bb9e` by
[run 46284600066](https://github.com/agent-teams-ai/identity/actions/runs/46284600066),
using immutable helper `3a9417b9fb1057668188498400f6910144f61905`.
Provider Accounts C1 passed all 48 unit and 27 PostgreSQL cases, its native
typechecks/build, schema validation and architecture checks. Operator S applied
all 175 migrations and passed both owning gateway-grant and policy/CAS cases.
Its separate H-mode case retained the owning workflow's existing skip; this is
not a three-case pass. Both jobs verified the exact source before and after
execution and completed disposable PostgreSQL cleanup.

Ordinary [CI 46282770319](https://github.com/777genius/review-router-ai/actions/runs/46282770319)
then exposed two independent integration blockers on the same tree. The database
contract job and both historical89 recovery jobs rejected the 175-entry checkout
with `render_schema_handoff_rejected:checkout_extension`; their blocked cases
did not execute. The managed prerequisites job reached the same admission error.
The dedicated authority contract also rejected the two unclassified migrations
through `resolvePreReleaseMigrationExclusions`. This contract runs on full-tier
pull requests; only its later activation-adversarial/evidence steps and the
separate full PG16-to-PG17 rehearsal retain their PR-specific skip conditions.
Source/certification separately reported `conflict_runtime_bundle_stale` after
the rotating-action smoke passed. Neither failure changes the earlier R3/R4
receipt scope, and successful browser tests do not replace these ordinary gates.

The checkout-catalog correction admits exactly the two ordered Identity tail
migrations, with SHA-256 values
`e91efe3edd03346fe3ddbc928a69550308a217990f549ea4f0a1688fe5ed726d`
for `000169_central_identity_sessions` and
`d9dbf5ad0335fb258d303fcd233081006108a3ae4a0188d81ce4a05307dec001`
for `000170_github_connection_consent`. It then delegates the preceding 173
entries to the unchanged earlier validator. Historical96 and pre-release fixture
classification exclude just those two additional checkout migrations. Frozen
92/96/160/161/173 histories and all SQL files remain unchanged. The three owning
suites retain previous-catalog cases and reject changed checksums, missing,
renamed, reordered or unknown future entries.

[Native qualification 46289892447](https://github.com/agent-teams-ai/identity/actions/runs/46289892447)
on helper `389e329ebfdda624986c1bb182f7561c1d7b92c1` applied exactly the six-file
overlay to the complete `a518fed7` checkout and passed all 342 cases: 126 policy,
82 historical96, 133 rollout-unit and one standalone runtime case. There were
zero failures, skips or todos. Native Oxc formatting, offline Prisma generation,
the owning runtime generator, source-parity check and full existing Action
artifact smoke also passed with the unchanged toolchain.

The generated `action-dist/conflict-runtime.cjs` is Git blob
`f511c673e6c894141873766a2aadbb3c4919c35c`, 656,979 bytes, SHA-256
`04d565e986a329672528eb8448624fea5bc2040bf67fbb5a83be11dc53050489`.
The complete catalog-plus-artifact tree is
`6d76cbc5b246bf59b1d5d7200fe79ed4989f31e6`, with 5,180 files and 5,173
unchanged. Independent readers verified the actual job, all 14 successful
steps, exact producer/lock inputs and all 214 output chunks. The
[retained evidence packet](https://api.github.com/repos/777genius/review-router-ai/git/blobs/8f09df78e869a97d7b8939f9cfab10c6f72e994b)
contains the full actual log and bounded receipt. Artifact `15321895922` was
retained; this review does not claim an independent ZIP-member inspection.

The ordinary unit run also exposed six stale TEST fixtures. Three whole-module
auth mocks need the existing configured App-slug resolver. The sign-in test
now requires exactly `read:user user:email`; repository permission remains a
separate consent concern. A historical projection excludes just migrations
169/170 while keeping its 161-entry/hash oracles, and the full-checkout custody
test explicitly expects 175 entries ending at migration 170. Actor, live
permission, authorization-order, cache-write, role and credential-redaction
assertions remain intact. These six files contain 84 existing cases and change
no product auth implementation.

The first targeted fixture attempt,
[run 46291348167](https://github.com/agent-teams-ai/identity/actions/runs/46291348167)
on helper `d77c94a30d6e5d6fec2a91ca4cb7b2d9d9316f5c`, passed 83 of 84 cases.
A second independent historical160 comparison still included migrations
169/170. The test-only follow-up excludes exactly those two rows there as well;
the 160-entry, checksum and complete ordered-array assertions remain unchanged.
No successful fixture result or completed documentation export is claimed for
that first attempt.

Targeted [fixture qualification](https://github.com/agent-teams-ai/identity/actions/runs/46291971079) on helper `ccf924b1b7b86d1b6924e677860b7cdc19d89b0a` passed all 84 existing cases across the six owning suites, with zero failures, skips or todos. Native formatting and source closure were also verified. These results retain their exact fixture input scope; ordinary final-head and resulting-main gates remain separate.

The earlier incomplete-donor local attempt is not acceptance; the full hosted
342-case result above supplies the catalog qualification. Ordinary final-head
and resulting-main gates remain required. No release, environment rollout,
installed catalog or production authority change is inferred.

### Historical R4 preparation

[Native run 46234674625](https://github.com/agent-teams-ai/identity/actions/runs/46234674625/job/141257956048)
passed all 30 preparation phases, including 50 real-PostgreSQL cases and
29 unit cases, for the R4 source later published at
`f7ce5f86e86d2716afd2a016c3f23f25dc3b5b42`.
[Artifact 15299408329](https://github.com/agent-teams-ai/identity/actions/runs/46234674625/artifacts/15299408329)
retains the exact source, native importer lock, strict/static checks and all
79 named-case results. This receipt remains evidence for that historical source.
It did not qualify the product browser matrix, real GitHub registration, a
complete application migration rollout or any environment deployment.

### Reviewed corrections and RR59 source qualification

The follow-up contains six concrete corrections within the existing owners:

- The Web connection entry opens `/connections` independently of the optional
  App installation URL, so local connection management remains reachable.
- Missing or blank raw provider configuration refuses composition before
  constructing dependencies; it cannot become a misleading configured status.
- Connection status uses the token reader's existing 300,000-millisecond
  refresh margin. The correction adds no new lifetime or refresh policy.
- Consent claim rechecks database time after the final grant lock, so a lock
  wait cannot consume a now-expired intent.
- A token without `expires_at` remains a valid non-expiring provider token;
  the adapter does not invent an expiry or reject it for lacking that field.
- The existing 5,000-millisecond request budget owns the actual HTTP/HTTPS
  socket through response-body completion. Body stalls cannot outlive it.

The seven-path review input `0d2130320ff825a0f330f905fb409a2132d0312e`
and three-path OAuth input `c1f4f3d9aca95477f7509760c3e842050e0f7f7e`
have exact native formatter and scoped lint results for all ten paths.
The OAuth correction also passed a local strict TypeScript `7.0.2` compile
of its selected source dependencies with `skipLibCheck: false`, plus five
actual HTTP-peer cases. Three selected cases fail against the preceding adapter,
which discriminates the expiry and complete-body budget defects.
Those bounded local checks retain their original scope. The separate RR59
run below supplies its owning static and PostgreSQL results; the new product
source, browser and real-provider qualification remain distinct.

### Historical RR59 source result

[Run 46251107938, job 141309309805](https://github.com/agent-teams-ai/identity/actions/runs/46251107938/job/141309309805)
qualified consumer `59ee5bfa3b2c9701ccc2e873aa24722577752266`, tree
`0e5cd84bc8f8423586d187895b04b27857bf35f4`, with helper
`1521215bba9f161fe0ce80fc4c8e877eddb48c06` and reviewed UI input
`81f9200fe407f0ec7e8e7f1ed96d679718a89fda`. The root lock remained
Git blob `146fdab844b5c5dd0c161574bf77bad37aee2649`, SHA-256
`edbc4cb023fe36e5fae0d2be9eef5f83cd66568f0110f116285743b278eedbec`.
All **52 real-PostgreSQL cases in five files and 40 unit cases in eleven files**
passed, with zero failed, skipped, pending or todo cases. The owning schema,
architecture, formatter, lint, auth/Web strict and tooling strict gates passed;
tooling strict also passed after Next generated its native metadata.

The actual UI launcher completed the unchanged owning migration chain before
starting the Web process. PostgreSQL 17.5 reported the same database census
before the tests, after the tests and after the UI attempt. The dedicated webhook
TEST database was created and dropped without `FORCE`; logical PostgreSQL and
owned-container cleanup passed. The separately successful R3 job was not repeated.

[Artifact 15306571377](https://github.com/agent-teams-ai/identity/actions/runs/46251107938/artifacts/15306571377)
is a 1,358,817-byte ZIP, SHA-256
`3ca920235fd3777cf8838cfa5b0d340de8702910c60a840820409424ee28bc9f`.
Root and independent review verified its closed 13-file archive, all 12 declared
output hashes, every named result, all 5,162 base files and six UI inputs, and
both 5,168-file runtime inventories. The reviewed combined tree was
`9d2debb907090730de07e7e10d862c6a25c71d02`; the observed tree was
`024ad373980300472e94e540d72fd64636f081a8`. Its only source change was the declared
native `apps/web/next-env.d.ts` output, `ce4e94a6` to `a419cbe4`.
Source custody passed. The PG and unit report SHA-256 values are respectively
`450d59f289711f3ac2e9c608bbbf7a0fe5931759fcf4efe1dd4b3ba69e3028ab`
and `7fd9f45faae61b283953579f7703579cfa8a86b03c82437dbdbd9836702d742e`.

This was a mixed result: 43 helper phases executed, comprising 42 passes and
one `actual-ui` failure. The final `ui-final-format-check` and
`source-diff-check` phases were not reached; the separate evidence seal still
verified the complete source inventory. The source result does not relabel the
whole workflow or the browser matrix as successful.

### Historical browser attempts and their remaining qualification

The first missing-state capture at 390 pixels in the light theme stopped at
`identity-connections-browser.ts:108:22`: the existing zero-runtime-error
assertion observed one browser error before any screenshot. The artifact records
zero unexpected external browser requests, completed UI cases, text-scale checks and PNGs.
The observer had discarded the original event details, so its exact cause is
unknown. The connected long-login, consent, disconnect and signout scenarios were
not reached. A narrowly scoped fixture initialization and bounded error diagnostic
were exercised in the subsequent attempt below; the cause of the original event
remains unproved.

The next [browser run `46253891178`](https://github.com/agent-teams-ai/identity/actions/runs/46253891178),
job `141318045548`, helper `53adcd4eb3f3731caa9e9bee89e01dea53cea470`,
used UI input `d0cd199d7d726a67f73c757bd1d7bf8c2ebb5adb` on the same product source.
It executed 38 of 40 fresh phases: 37 passed and `actual-ui` timed out waiting
for the controlled cancellation link at `identity-connections-journey.ts:193:18`.
Full owning migrations, strict before/after the UI attempt, PostgreSQL cleanup
and complete source custody passed. Runtime errors were zero. One actual
390-pixel light missing-state screenshot was produced and independently viewed;
the Connect GitHub keyboard focus was visible and the content was contained.
Connected-state and 200% text checks were not reached. The unchanged 52 PG / 40 unit
results were retained from `46251107938`, not rerun or presented as fresh executions.

Artifact `15307851206` contains a closed 13-file archive with all 12 output
hashes independently verified. Its 1,542,090-byte ZIP has SHA256
`f533da98268783b67e9613bef6a02fe2893c53fca523970fdb13868a24d44cb7`.
All 5,162 product files, six submitted UI files and both 5,168-file snapshots
were verified; only the declared native `next-env.d.ts` changed.
The original route handler counted 39 external attempts; destinations were not
retained and that counter did not observe redirected requests themselves.
The pinned Playwright Chromium implementation skips route interception for
redirected requests, so the original handler could not replace the real begin
endpoint's external 303 navigation.

The reviewed fixture correction executes the real same-origin begin POST with
redirects and retries disabled, validates its actual 303, authorization Location,
S256/state and persisted intent, then serves the controlled cancellation page
at that local boundary. Cancel still invokes the real callback. A request-event
observer counts unexpected external attempts, including redirects, without
retaining URLs; the initial-request abort guard and zero-count assertion remain.
For that fixture correction, the RR59 product source and all other
interaction/layout checks remained unchanged. The following attempt exercised
the corrected redirect boundary but did not complete the browser matrix.

#### Connected-state viewport assertion

[Run 46256873158, job 141327363917](https://github.com/agent-teams-ai/identity/actions/runs/46256873158/job/141327363917),
helper `02a32ae8f4ecc81810a5d7fb91048abb4399ca53`, used reviewed UI input
`5d93d2c8d290f770f07ca9011455a06afe6ed882` on the unchanged RR59 product.
It executed 38 of 40 fresh phases: 37 passed and `actual-ui` failed after
26,529 ms at `identity-connections-browser.ts:247:10`, where the existing
assertion requires `observation.overflow <= 1`. Both unexpected external
browser requests and browser runtime errors were zero. The only retained image
was again missing/390/light; no connected screenshot, completed context or
200% text witness was produced.

The source order places that failure at the first connected/390/light capture,
after the real begin/controlled decline/real callback flow and the seeded grant
readback. This is an inference from the fixed journey order, failure frame and
retained screenshot, not a separately emitted completed-case result. Numeric
geometry was not retained, so the archive does not prove that the login
paragraph was the only overflow contributor.

[Artifact 15309110130](https://github.com/agent-teams-ai/identity/actions/runs/46256873158/artifacts/15309110130)
is a 1,544,176-byte ZIP with SHA-256
`2358931a83750e59f982763cdc733d41409e055f7e161b432780639ff0d56f86`.
Independent archive review verified the closed 13-file archive, all 12 declared
outputs, complete source custody and owned cleanup. The missing-state PNG is
176,046 bytes, SHA-256
`e4ab45c9234cdf040a1a4dc2982efbb701f522252c7854b431dcffa2de0aebbd`.
Owning migrations and strict before/after the UI attempt passed. The final
formatter and source-diff phases were not reached; the separate seal verified
the source census. This UI-only attempt retained the 52 PG / 40 unit results
from RR59 run `46251107938`; it did not execute them again.

#### New product source and fresh qualification

Product commit `43463c0c1fad3f4435fb5df777f8e27146f65081`, parent
`59ee5bfa3b2c9701ccc2e873aa24722577752266`, has tree
`189faa69104e9515606d2b8f09c3b01f6313288c`. Its only product change appends
`[overflow-wrap:anywhere]` to the existing `Connected as…` paragraph in
`apps/web/app/connections/page.tsx`. Shared Card/body styles, product logic
and every browser assertion are unchanged. The one-file native formatter and
scoped lint checks passed; these do not establish rendered behavior.

All six UI source files remain byte-identical to `5d93d2c8`. Envelope
`cef0ec4413a0e11b5819a74a5f13887045eff937` changes only their metadata
binding to the new product source; the combined 5,168-file tree is
`d3366bfe53572e9d0943d1184899e4db5911afc0`.
The fresh qualification helper `2ccf07cc` restores all 45 phases, including
the closed 52-PostgreSQL and 40-unit inventories, owning static/strict gates,
full migration chain, cleanup, source custody and complete browser matrix.
[Run 46258379066, job 141332165036](https://github.com/agent-teams-ai/identity/actions/runs/46258379066/job/141332165036)
qualified this exact product source: all 52 PostgreSQL cases across five files
and 40 unit cases across 11 files passed, with no failed, pending or todo cases.
The owning static gates, full tooling strict before and after the UI attempt,
full application migrations, database/container cleanup and source custody
also passed. No retained-source guard was widened: these are fresh results for
`43463c0c`; the RR59 results keep their original scope.

The attempt executed 43 of 45 phases: 42 passed and `actual-ui` failed after
19,982 ms. Its closed failure frame is `Error` at
`identity-connections-browser.ts:293:34`, inside the `text.evaluate()` callback
in `assertConnectedTextFits`. This is before the outer assertions on
`clippedText` and `clippedControls`; the retained failure frame does not expose
the internal error message. It must not be reported as a clipping assertion or
a completed browser context. Unexpected external requests, page/runtime errors
and omitted runtime-error details were all zero. No 200% text witness was
completed. The final formatter and source-diff phases were not reached; the
separate sealing census passed.

[Artifact 15308449989](https://github.com/agent-teams-ai/identity/actions/runs/46258379066/artifacts/15308449989)
is a 1,535,463-byte ZIP, SHA-256
`4de546d19a9bdc680669f2ba7761de871511b99cb0cc7b54567de7aaf9f6d0ba`.
Root and independent review verified its closed 14-file archive, all 13 declared
outputs, the full 5,162-file product and six submitted files, both 5,168-file
source snapshots, all 92 exact test names and owned cleanup. The only generated
source change was the declared `apps/web/next-env.d.ts`; the observed tree was
`cbf23bdca0497561917bf650dc81829c97fa7230`. Both reviewers inspected the one
actual missing/390/light screenshot: its text and controls are readable and the
Connect button has a visible focus ring. Its 176,169 bytes have SHA-256
`4d1348ff466069bd2c618dfe6452d70043fb6e01d3dd0075ce174baf5988e4c0`.
This single image does not qualify the complete six-context matrix.

#### Self-contained browser geometry callback

An exact pinned-transform control identified a concrete callback serialization
defect. `tsx` 4.23.1 uses esbuild 0.28.1 with name preservation. It adds a
module-level `__name` dependency to the nested named `outside` arrow function;
Playwright transfers the callback's function text without that module scope.
The original callback therefore raises `ReferenceError: __name is not defined`
when evaluated in a fresh JavaScript realm. This separately reproduced result
does not recover the discarded message from the hosted attempt.

The fixture correction puts the same six boundary comparisons directly in
the two anonymous `some()` callbacks. Card padding/borders, viewport bounds,
the one-pixel tolerance, zero-size filtering, missing-card guard and all outer
assertions remain unchanged. Actual transformed function strings from all 11
browser callback sites were inspected; only this callback had the injected
dependency. The corrected callback passed ten bounded geometry controls and
the missing-card guard. This local control used the public Node `--import tsx`
loader and a fresh VM realm; it did not execute Chromium or qualify the full
hosted CLI/browser workflow. The corrected owning browser matrix remains the
required runtime gate.

#### Corrected Range callback and later keyboard target

[Run 46260777718, job 141339720043](https://github.com/agent-teams-ai/identity/actions/runs/46260777718/job/141339720043)
used helper `bfe05ee004e282aa25591c2150bbf3e6d68f59f6` and UI envelope
`fe964dfd39544be5f44a924881a6d2b3ceec4689` on the unchanged `43463c0c`
product. It retained the separately sealed current-source 52 PG / 40 unit proof
from `46258379066`; neither these suites nor the successful R3 job ran again.
It executed 38 of 40 fresh phases: 37 passed and `actual-ui` failed after
51,624 ms. Owning migrations, tooling strict before/after the attempt, owned
cleanup and source custody passed. The final formatter and source-diff phases
were not reached; the separate sealing census passed.

The new failure is `TimeoutError` at
`identity-connections-journey.ts:440:16`, on `target.waitFor()` inside `tabTo`,
before the keyboard loop. This common helper is called at several journey
boundaries; the retained frame does not identify the caller or missing target.
It must not be reported as proof of a particular menu or disconnect failure.
Runtime errors and unexpected external browser requests were zero; there were
no completed contexts or 200% text witnesses.

[Artifact 15309793616](https://github.com/agent-teams-ai/identity/actions/runs/46260777718/artifacts/15309793616)
is a 1,730,122-byte ZIP, SHA-256
`44fba4106135a75aa863069903ef3fd7c5ecc5e76212b59393fe2805a4a19beb`.
Root and independent review verified the closed 14-file archive, all 13 output
hashes, the full source inventory and both 5,168-file snapshots. The reviewed
combined tree is `ad88ecbeede7191fcae418d871b0b14d0b40dc2e`; the sole declared
`next-env.d.ts` normalization yields `eafae9e108437b214d39d60b0b619ba277b1cc99`.
The exact retained 92 named source cases and their original failed UI result
remain distinct from this fresh attempt.

Two actual 390/light screenshots were inspected. The missing image is
byte-identical to the previously inspected `e4ab45c9` image. The new connected
image is 390 by 2,242 pixels, 188,175 bytes, SHA-256
`2343aa994fd2f1e16c2d7a640cdd6066f4110dc8c854227e5798cffca14db43b`.
The long SCM label wraps inside the card and both Reconnect and Disconnect
controls are visible. The fixed source executes the viewport and Range
assertions before writing that image. These two states do not qualify the
subsequent keyboard sequence or the complete 18-image matrix.

#### Manifest preflight and located stale-tab target

The subsequent menu/accessibility and safe-frame fixture change first reached
[run 46263975478, job 141349677913](https://github.com/agent-teams-ai/identity/actions/runs/46263975478/job/141349677913).
It stopped at the compact-manifest identity preflight, before Node setup,
native phases or browser execution. JavaScript decimal durations and Python's
scientific notation produced different compact JSON hashes. This was not another
browser attempt: no native artifact, new screenshot or source-suite result was
produced. The existing helper selected metadata-corrected input
`7eef4ee5f60e420ceb410fd5f218d5eb80345678`, declaring the actual Python compact
digest while preserving all six UI source files.

[Run 46264316645, job 141350747474](https://github.com/agent-teams-ai/identity/actions/runs/46264316645/job/141350747474)
then used that input with helper `37a53c149723c45eea55da9a4d93bb242c418929`
on the unchanged `43463c0c` product. It executed 38 of 40 fresh phases:
37 passed and `actual-ui` failed after 59,730 ms. Owning migrations, tooling
strict before/after the attempt, cleanup and source custody passed; final
formatter and source-diff phases were not reached. The exact current-source
52 PG / 40 unit proof remained retained from `46258379066`, without rerunning
those suites or R3.

The four closed frames are `identity-connections-journey.ts:452:16`,
`identity-connections-journey.ts:93:11`,
`identity-connections-browser.ts:117:26` and
`identity-connections-run.ts:193:17`. They identify `tabTo` waiting for the
second tab's exact Disconnect button after the first tab's real disconnect and
revision, revocation, owner, asset and session-cookie assertions. That button had
been observed earlier. The DOM/navigation cause of its disappearance was not
retained; menu interactions and the synthetic 503 were not reached. This result
does not identify the caller in the earlier `bfe` run.

[Artifact 15311448362](https://github.com/agent-teams-ai/identity/actions/runs/46264316645/artifacts/15311448362)
is a 1,732,353-byte ZIP, SHA-256
`27b8bbddcd4b2642baf8c368e24cd32ae17af3361757955be909471af6a94c71`.
Root and independent review verified its closed 14 files, all 13 output hashes,
the complete source census and retained 92 named cases. The reviewed combined
tree is `0e41853193f57725d0c9acc26ce0ec19e9f3c3a5`; the sole declared
`next-env.d.ts` normalization gives
`ccf48e5c9ee48441f3b7e035eba53e91749c05eb`. The two PNGs are byte-identical
to the previously inspected missing/connected 390/light images above. Runtime
errors and unexpected external requests remained zero; no context or 200% text
witness completed. The root archive review receipt has SHA-256
`4dec214faecefcef96671a7885e9ac0cde440aa6f8afb49c0a5d7f1fb3b2a53b`;
the independent receipt has SHA-256
`d92690afe6865a644e26ca64c008e9d4d8145ea34ca8e9fc138bf598660044f2`.

#### Held original stale request and direct response observation

Reviewed input `f3edd24287c793590c489d76fb02be7133694bf6` changes only
the journey and its README; the other four UI files and product `43463c0c`
remain exact. It keyboard-submits the second tab's real original form before the
first commit and holds that tab's exact local POST. The original rendered and
submitted revision must match. Only after the first tab's existing real
disconnect, database, owner, asset and cookie witnesses pass may the original
request continue unchanged. Its actual handler must then reject the stale
revision and render the safe expired/replaced notice. Failure cleanup aborts an
unreleased request, removes only its page route and joins its handler. No stale
DOM, request body, cookie or server response is manufactured.

The natural
[run 46266229420, job 141356696303](https://github.com/agent-teams-ai/identity/actions/runs/46266229420/job/141356696303)
used helper `1d3a4cb43f6a5a41fc54ad60fe54f2f82a93c264` and that input.
It executed 38 of 40 fresh phases: 37 passed and `actual-ui` failed after
145,649 ms. The main tab's disconnect, revision, revocation, owner/assets and
cookie assertions had passed before the hold was released. The safe frames
were `identity-connections-journey.ts:111:17`,
`identity-connections-browser.ts:117:26` and
`identity-connections-run.ts:193:17`. They locate the expected expired-URL wait;
Playwright's default also waits for document `load`. This result did not retain
the original HTTP response, current URL or reason that navigation failed to
finish, and does not prove a historical HMR event.

[Artifact 15311668761](https://github.com/agent-teams-ai/identity/actions/runs/46266229420/artifacts/15311668761)
contains the 1,733,654-byte ZIP, SHA-256
`39d8e6e5e859b811e6fa1f7648643bfad7e2ef5ec3592f579e4082a718454e59`.
The closed 14 files, all 13 outputs, source census, retained 92 named cases and
cleanup were independently verified. Reviewed tree
`d5b0cb75b741d6eed52e155222f2ef7c39a0b763` became observed tree
`f6023e0059cbc933938aef93f7b5ea903f7b9ea7` only through the declared
`apps/web/next-env.d.ts` output. The peer receipt is 4,166 bytes, SHA-256
`09a78e7224e3d8cb5b8c906f0c4df62d856ea905d4755509bb701371232c8968`.
The two missing/connected 390/light PNGs are byte-identical to the earlier
reviewed images. Browser runtime errors and external requests were zero;
no context or 200% text check completed. Migrations, strict checks before/after
the attempt and cleanup passed; final formatter/source-diff steps were not reached.

The next source input `4470bb9903c16aee69691daeef3bf4e1210dc073` added an
awaited original-request observation without replacing that browser request.
Inside the existing 30-second bound it joins the route task, propagates an
observed route failure, then asks the exact captured Request for its response.
A real HTTP 303 and exact local expired Location must pass before the unchanged
URL/load, notice, database and recovery assertions. An optional WeakMap-bound
failure record keeps only a fixed stage/result code and an HTTP status or null;
it does not expose URLs, headers, bodies or error messages.

[Run 46268316047, job 141363232028](https://github.com/agent-teams-ai/identity/actions/runs/46268316047/job/141363232028)
used that input with helper `28af50fe87cd1f9990348d112d80e075fa3d8c21`.
It again executed 38 of 40 phases, with 37 passes and `actual-ui` failure after
33,391 ms. The exact closed diagnostic was `{code: "no-response", status: null}`.
The four frames were `identity-connections-journey.ts:241:18`,
`identity-connections-journey.ts:651:12`,
`identity-connections-journey.ts:232:7` and
`identity-connections-journey.ts:137:5`. The original Request produced no
Response object after forwarding-task completion and before the later page-load
check. The historical transport reason and HMR cause remain unobserved; this
does not identify a wrong owning redirect.

[Artifact 15313346284](https://github.com/agent-teams-ai/identity/actions/runs/46268316047/artifacts/15313346284)
is 1,736,082 bytes, SHA-256
`a18ce9428edc795ea209018f99ebb1e923ebeb4810f110f2be9ac54995a0b927`.
Independent review verified the closed 14 files, all 13 outputs, full source
census and retained 92 named cases. Reviewed tree
`99ebd4d91de52758432caa5c8e875c0b106b3650` became observed tree
`6889e7e50d38777e34dacc2aebc78392d26c0249` only through the declared
Next metadata. The 4,361-byte peer receipt has SHA-256
`71847654ed9670cb9e97041d6cebe8e1470e7205b4cfab51dd9a541d3d9ff385`.
Strict checks, owning migrations and cleanup passed. The final formatter and
source-diff steps were not reached. Runtime errors and external requests were
zero; the same two PNGs were retained, with zero completed contexts and zero
200% text checks. Neither attempt reran the unchanged product's 52 PostgreSQL /
40 unit cases or the separate R3 fixture.

#### Pre-browser route readiness: completed attempt and remaining focus check

The adopted source input is `2ff77faad7108b6b7e19f53cb0b5c2e0dd4d349c`
(106,841 bytes, SHA-256
`553d187f8f79d674ea301945ea208de2ff1b9aec74c4d4f057516f3bcf8df4df`).
It changes only the TEST runner and README from input `4470bb99`; all four
other UI files, including the exact held-request journey and its diagnostic,
and all 5,162 product files remain unchanged. The reviewed combined tree is
`f5c3c737d533f17a18e73f89b24fa84e9005bd10`.

After the owned Next process passes its existing health readiness and before
any browser context or fixture identity is created, the runner sends one
same-origin OPTIONS request to the owning disconnect route. Redirects are manual
and a 30-second abort signal covers the response body. It requires HTTP 204,
exact `Allow: OPTIONS, POST` and an empty body, and cancels an unused body.
The pinned [Next automatic-method implementation](https://github.com/vercel/next.js/blob/54b876b6b161b0ecda19562eb264bec637e60d6d/packages/next/src/server/route-modules/app-route/helpers/auto-implement-methods.ts)
returns that response for a POST-only route without invoking POST. This is
a preventive compilation-readiness prerequisite, not evidence that HMR caused
either earlier failure or that future HMR is disabled.

[Run 46270141856, job 141368993283](https://github.com/agent-teams-ai/identity/actions/runs/46270141856/job/141368993283)
used helper `61bfe9674823558d722f7c577c3dd18dd9995186` and this exact
input. It completed with failure at 14:02:49 UTC. Of 40 planned fresh phases,
38 executed: 37 passed and `actual-ui` failed after 26,028 ms. Its bounded
capture completed without timeout, overflow or forced process termination.

The retained source order places this failure after the exact original Request
passed its real HTTP 303 and local expired Location checks, followed by the
existing expired notice, current revision and stale-tab recovery assertions.
The journey then entered `signoutRecovery`. This demonstrates that those checks
passed in this attempt; it does not recover the historical transport/HMR cause
of the earlier `no-response` result or prove why route readiness changed it.

The safe failure is `AssertionError`, with owning frames
`identity-connections-journey.ts:603:10`,
`identity-connections-journey.ts:484:5`,
`identity-connections-journey.ts:157:5` and
`identity-connections-browser.ts:117:26`. The first frame checks whether the
Sign out menuitem is `document.activeElement` immediately after keyboard End.
That equality was false. The archive retains no signout-menu screenshot or
actual focused-element value, so it does not establish the cause of that
focus mismatch. It contains no `staleDisconnect` failure code.

[Artifact 15313827388](https://github.com/agent-teams-ai/identity/actions/runs/46270141856/artifacts/15313827388)
is 1,737,607 bytes, SHA-256
`6e2f6c8b6211bc7f9b6efe1065c2880dbf0c649d81fbcccf4ad3278a46c97953`.
Independent verification checked the closed 14 files, all 13 output hashes,
all 5,162 product files and six submitted UI files, both 5,168-file snapshots,
and the unchanged source's retained 92 named cases. The observed tree
`70fd2224cff5b8118f17c4977b7eb11e1c2fbb0f` differs from reviewed tree
`f5c3c737d533f17a18e73f89b24fa84e9005bd10` only by the declared
`next-env.d.ts` output. The 4,279-byte peer verification receipt has SHA-256
`e42c9fd414019f2eb237e603a6b523d549d85e89da87c6f77c5dd5980b9a0cb2`.

Strict checks before and after the browser attempt, full owning migrations,
database census and owned-resource cleanup passed. PostgreSQL 17.5 had the
same three baseline databases before and after cleanup. The final
`ui-final-format-check` and `source-diff-check` phases were not reached;
the separate evidence seal verified full source custody. No R3 or R4 named
suite was rerun in this UI-only attempt.

The two inspected missing/connected 390/light PNGs retain the exact earlier
bytes. Both are readable, with the long connected label wrapping within its
card. There are zero completed contexts, zero 200% text checks, zero unexpected
external browser requests and zero browser runtime errors. These two preliminary
images do not qualify the complete matrix or the failing keyboard interaction.
Complete six-context interactions, the 200% text witness and all 18 actual PNGs
with visual inspection remain required. Results from an unreferenced
GET-readiness candidate are not transferred to this source.

#### Focus-wait attempt: error-state capture remains incomplete

The next adopted input `12abe6d280e3a39b5af77d1037c9d53c65939348`
(110,543 bytes, SHA-256
`b8cae9c6191dba092a35197f0c8a5c8e1ea05360d6b67c63152935a40611ae6a`)
uses helper `1703cc95536a7b41160261f02a5a3148d57ab4d7`.
[Run 46271696443, job 141373822519](https://github.com/agent-teams-ai/identity/actions/runs/46271696443/job/141373822519)
completed with failure at 14:21:01 UTC. Again, 38 of 40 fresh phases executed:
37 passed and `actual-ui` failed, this time after 58,541 ms. The capture was
complete, without timeout, overflow or forced termination by the phase runner.

The safe `TimeoutError` points to
`identity-connections-browser.ts:217:6`,
`identity-connections-browser.ts:132:21`,
`identity-connections-journey.ts:529:17` and
`identity-connections-journey.ts:157:5`. The failing operation waits for the
accessible-role heading `Source connections` inside `assertPage`, before the
`signout-error` screenshot. Source order establishes that the preceding focus
checks, synthetic HTTP 503 signout notice, unchanged original cookie and
`assertLogoutUncommitted()` all passed. The journey reopened the signout menu
before calling capture; the successful real logout retry had not started.
The safe record does not identify the heading's actual DOM/accessibility state
or establish the underlying cause of this wait.

[Artifact 15314214183](https://github.com/agent-teams-ai/identity/actions/runs/46271696443/artifacts/15314214183)
is 1,739,204 bytes, SHA-256
`191dc3767231044a01422ddb238f40f1a3511b7981a4f178f52061374d83f7fe`.
Independent review verified its closed 14 files/all 13 output hashes, the full
5,162-plus-six source census, both 5,168-file snapshots and retained 92 cases.
Reviewed tree `290b6f0d361207e6f5f3b220ab5e1146d2f1c23a` became
`d91479bb7131d51a7c593d8b0ac6b037208ca345` only through the declared
Next metadata. The 4,276-byte peer receipt has SHA-256
`4071eafba9dce8257ab95999ae2b51f73bb35b0e073c212cd9df8fd7a3b86827`.

Migrations, effective strict checks and owned cleanup passed; the final two
formatter/source-diff phases were not reached. There are zero completed
contexts, zero 200% text checks and zero external browser/runtime errors.
The connected PNG is byte-identical to its prior inspected frame; the new
176,051-byte missing PNG has SHA-256
`1fdbf8de8a2be8ba5e442fb746bc34362c89163e12578fd270e409166c129c19`
and was inspected as readable without visible clipping. Neither image shows
the open signout menu or completes the required 18-image matrix. This attempt
did not rerun R3 or the unchanged product's 52 PostgreSQL / 40 unit suites.

At that failed attempt, the remaining matrix required six viewport/theme contexts and 18 actual screenshots,
with keyboard/focus, long-label bounds, error recovery, real consent/disconnect
handlers and successful native CSRF signout. The 200% computed root-font-size
witness runs at connected/900/light; the 18 screenshots are the ordinary-scale
viewport/theme/state matrix. Controlled JWTs, seeded grants, decline and HTTP 503
responses remain explicit TEST inputs. They do not qualify external provider
credentials, callback registration or an environment deployment. Every required
interaction, cleanup gate and actual screenshot inspection remains necessary.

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

## Visual follow-up: signout notification in the light theme

The separate visual candidate `1e91da106eb32683d34df7fd596ae14e1723727d`,
run `46273210651` / job `141378552232`, reached all six viewport/theme
contexts and captured all 18 images. Its final browser assertion failed because
six unexpected external requests were observed. The qualified case count remains
zero; six completed progress records do not constitute a full UI pass. Runtime
errors were zero, the 200% text-size witness completed, and the closed artifact
`15315431920` (5,050,331 bytes; SHA-256
`c8ea40a3eb74aac4cf1e195c1e5034fe0bc0db69349812dd63a0c6430bd842bc`)
passed independent source, output, retained-test, migration and cleanup checks.
The actual external URLs were not retained, so their historical identity is not
asserted here. This candidate uses a conditional hidden-background heading lookup
and remains distinct from the selected order-only menu-closure correction.

Inspection of the actual light-theme error screenshots found a product defect:
the notification title inherited the pale rose tone while its body correctly used
the existing theme-aware slate text. The follow-up adds `text-slate-100` to the
title, matching the body's established theme mapping. The light palette maps
that token to `#102033`; notification timing, safe copy, layout, dismiss control
and real signout behavior are unchanged. Dark-theme styling retains the same
text scale and existing palette. Consumer `840212f1` contains this shared-title
correction. The fresh native checks and all 18 actual light/dark images in
run `46277398834` now qualify it; earlier screenshots remain evidence of the defect.

The owning homepage also requests its fixed public Mux poster after the real
logout redirect. The executed TEST fixture intercepts only that exact
image request and fulfills local static bytes, with separate observed/fulfilled
counts. Run `46277398834` records one observed and fulfilled request per context,
six total, with zero unexpected external requests. Other external requests remain
rejected. The historical six unclassified destinations remain unknown; this new
positive witness does not retroactively identify them. No product media setting,
provider route or logout navigation is changed.

## Current-main integration and remaining gates

The latest executed consumer is `2365b0d6`, with main parent
`ef1d8be52b7a52ba9aef342e390a55620b8ab7df`, 5,230 files and 178 migrations.
The source-bound R3 and R4 receipts above qualify this join. The following
paragraphs preserve the earlier `840212f1` integration; their source/lock and
artifact coordinates are historical, not substitutes for current evidence.

The published source baseline joins consumer
`43463c0c1fad3f4435fb5df777f8e27146f65081` with actual main
`661c8dd335893024ef21944442ca2c7f95b7c7cb`, through common base
`cce1d07f35f8f502a7570dc25cd6da9266ec1255`. The reviewed three-way donor,
before the earlier four documentation updates, is tree
`fb0944cb2934969ed0ed0ade8012cafee52b43c7`, with 5,173 files.
Main `661c8dd3` adds only documentation over `6dcf6e1c`; the incoming runtime
changes remain its shared safe-error data, logger, worker/outbox and
conflict-review diagnostics. The incident task entry is preserved exactly
from current main, separately from the R3/R4 record updates.

The root lock is the native three-way merge output
`df33cc52bbde361129f7b5fce2119314903795b9`, SHA-256
`014cdb0b692d8153ebe9816c2ca2f8246ee6d53f8151b6a7e4968109ac9a1b10`.
It preserves the reviewed auth and installation importer changes and main's
logger-to-shared dependency. No dependency graph or integrity value was
hand-edited. Those shared source and lock changes prevent transferring the
exact-`43463c0c` retained proof `14c74682` to the joined source.

The earlier joined source is consumer `840212f1`, tree
`ac89cd4a85a6687e00900303c01525d4c551b227`, including the shared-title correction.
Its full fresh R4/UI qualification completed in run `46277398834`: all 45
phases, 52 PostgreSQL / 40 unit cases, owning migrations, six viewport/theme
contexts, the 200% text witness, 18 inspected PNGs and cleanup passed. The
exact six-file input `c6d559a4` is preserved in this integration. The older
40-phase route and retained proof `14c74682` remain historical evidence only.

Separate owning [R3 run 46279056085](https://github.com/agent-teams-ai/identity/actions/runs/46279056085/job/141396835011)
also passed for exact consumer `840212f1` and producer `5b51856e`, through
Identity caller `1898c00bae42ac034aaa7c9b30851425cfab2926`: all 20 phases,
28 auth cases (25 real PostgreSQL plus three workspace unit), eight closure
application cases, 15 browser cases, strict checks and mandatory cleanup.
Artifact `15316714180` is 463,650 bytes, SHA-256
`192741dbeb5b4a01a4819f7d414dc50b35880178262126bf8f57bd772714d279`;
the closed 12 files/all 11 outputs and complete consumer/producer trees were
verified. The [R3 record](2026-11-29-identity-r3-live-proof.md#joined-main-source-qualification)
retains its exact independent scope: an isolated checked-in Next host, not
central login in production Web. Ordinary checks on the final integration
commit are separately recorded in live PR #1039; this document does not
predeclare them green. Staging, production and provider registration remain
environment-owned pending prerequisites.

## Merged API follow-up: non-expiring authorization grants

[PR #1044](https://github.com/777genius/review-router-ai/pull/1044)
merged on 2026-12-02 at 17:54:45 UTC as
`c137c71376c5c289cece79dc290e1aae409a7c9d`. Its auth SQL helper now
treats a NULL access-token expiry as a non-expiring grant both when capturing
the provider-check snapshot and when rechecking that same grant after the
transaction's row lock. Existing owner, revision, token, revocation, refresh
and expiring-token guards remain in force. This is a later correction to
authorization-webhook reconciliation, separate from the historical OAuth
adapter qualification above.

The runtime consumer is the API GitHub App authorization webhook handler.
Adopt the corrected auth package through the ordinary authorized API rollout
under the [release process](../operations/07-environments-and-release-management.md).
This increment introduces no migration, configuration change or central
Identity activation, and does not require a separate Web/worker rollout.
At rollout verification, retain the existing distinction: provider HTTP 200
with the same GitHub user preserves the current grant and permission cache,
while HTTP 401 revokes that exact grant and clears its cache. The commit contains PostgreSQL,
handler and signed-HTTP regression cases; this 2026-12-06 status checkpoint
records source integration, not a new test execution or staging/production
deployment. Record actual rollout and verification evidence separately.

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
- Connections screen (replaced by the [account page](../../apps/web/app/account/page.tsx) in #1102).
- [Quality gates](../operations/03-quality-gates.md).

## Execution log

| Time (UTC)           | Environment                                                | Version                                           | Observed result                                                                                                                                                                                                                                                                                                                                            | Next action                                                                                                                            |
| -------------------- | ---------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-29           | Historical R4 native preparation                           | `f7ce5f86`                                        | Run `46234674625`, job `141257956048`, artifact `15299408329`: 30 phases and all 50 PostgreSQL / 29 unit cases passed.                                                                                                                                                                                                                                     | Preserve this receipt; qualify the reviewed follow-up independently.                                                                   |
| 2026-11-29           | First UI strict attempts                                   | `db8fc688` / `f65c915a` helpers                   | Runs `46245053148` and `46246892562` failed full tooling strict. The second retained the diagnostic; Accounts fixture prerequisites and public DOM cleanup typing were corrected.                                                                                                                                                                          | Preserve both failures and the independent successful R3 job.                                                                          |
| 2026-11-29           | PostgreSQL readiness boundary                              | `4eaa2f00` helper                                 | Run `46249151404`, job `141303129689`, artifact `15305411888`: 29 setup phases passed, then the first census failed after 45 ms with 835 unretained diagnostic bytes. Tests and browser did not run.                                                                                                                                                       | The exact old error is unknown; retain the reviewed TCP readiness correction and later actual census evidence.                         |
| 2026-11-29           | Historical RR59 source and first browser attempt           | `59ee5bfa` / `1521215b` helper                    | Run `46251107938`, job `141309309805`, artifact `15306571377`: all 52 PG / 40 unit cases, owning migrations, strict and cleanup passed. Browser runtime-error assertion failed before its first capture; zero screenshots.                                                                                                                                 | Retain exact source qualification; finish the independently observed UI matrix.                                                        |
| 2026-11-29           | Controlled consent redirect boundary                       | `59ee5bfa` / `53adcd4e` helper                    | Run `46253891178`, job `141318045548`, artifact `15307851206`: 37 fresh phases passed; browser Cancel wait timed out. One missing/390/light PNG, zero runtime errors, 39 route-observed external attempts. Exact 52 PG / 40 unit results retained, not rerun.                                                                                              | Preserve this failed attempt and qualify the reviewed redirect-boundary correction.                                                    |
| 2026-11-29           | Connected-state viewport assertion                         | `59ee5bfa` / `02a32ae8` helper                    | Run `46256873158`, job `141327363917`, artifact `15309110130`: 37 fresh phases passed; viewport-overflow assertion failed before the connected screenshot. External requests and runtime errors were zero; one missing/390/light PNG. RR59 52 PG / 40 unit proof remained historical and retained.                                                         | Preserve the failed result and qualify the one-paragraph product correction on its own source.                                         |
| 2026-11-29           | Fresh current-source qualification and geometry callback   | `43463c0c` / `2ccf07cc` helper                    | Run `46258379066`, job `141332165036`, artifact `15308449989`: all fresh 52 PG / 40 unit cases passed. 42 phases passed; `actual-ui` failed inside `text.evaluate()` before clipping assertions. Zero external requests/runtime errors, one inspected missing/390/light PNG.                                                                               | Preserve exact current-source qualification and correct the failing browser callback.                                                  |
| 2026-11-29           | Corrected Range callback and later keyboard target         | `43463c0c` / `bfe05ee0` helper                    | Run `46260777718`, job `141339720043`, artifact `15309793616`: 37 fresh phases passed; `tabTo` target wait timed out before its keyboard loop. Zero external requests/runtime errors, two inspected missing/connected images. Exact current434 52 PG / 40 unit proof retained.                                                                             | Preserve this result, identify the keyboard target and qualify the next fixture correction.                                            |
| 2026-11-29           | Compact-manifest preflight                                 | `042` helper / unchanged six UI files             | Run `46263975478`, job `141349677913`: compact JSON digest mismatch before Node/native/browser. No artifact, browser attempt or new screenshots.                                                                                                                                                                                                           | Preserve this setup failure separately; metadata-corrected input `7eef4ee5` retains the exact source.                                  |
| 2026-11-29           | Located stale-tab target                                   | `43463c0c` / `37a53c14` helper                    | Run `46264316645`, job `141350747474`, artifact `15311448362`: 37 fresh phases passed; the second-tab Disconnect target was missing after the first real commit and its assertions. Two unchanged inspected PNGs; zero external/runtime errors; current-source 52 PG / 40 unit proof retained.                                                             | Preserve the exact caller and unknown DOM/navigation cause; qualify the original-request hold.                                         |
| 2026-11-29           | Held original request; unresolved URL/load completion      | `43463c0c` / `1d3a4cb4` helper / input `f3edd242` | Run `46266229420`, job `141356696303`, artifact `15311668761`: 37 fresh phases passed; expected expired-URL/default-load wait timed out after release. The actual original response and cause were not retained. Same two PNGs, zero external/runtime errors, current-source 92 cases retained.                                                            | Preserve the uncertainty and observe the exact original request's response.                                                            |
| 2026-11-29           | Original request produced no Response object               | `43463c0c` / `28af50fe` helper / input `4470bb99` | Run `46268316047`, job `141363232028`, artifact `15313346284`: 37 fresh phases passed; `no-response`/null was observed before the page-load check. Same two PNGs; zero external/runtime errors; unchanged source qualification and cleanup retained.                                                                                                       | Preserve the concrete diagnostic without inventing a network/HMR cause; qualify the readiness prerequisite.                            |
| 2026-11-29           | Original stale POST passed; End-key focus assertion failed | `43463c0c` / `61bfe967` helper / input `2ff77faa` | Run `46270141856`, job `141368993283`, artifact `15313827388`: 37 fresh phases passed; `actual-ui` failed after 26,028 ms at the immediate Sign out focus assertion. Closed 14 files/all 13 outputs and retained 92 source cases verified. Same two inspected PNGs, zero completed contexts; migrations and cleanup passed.                                | Preserve the exact keyboard assertion and diagnose its observed focus mismatch; no full UI PASS.                                       |
| 2026-11-29           | Signout error-state capture incomplete                     | `43463c0c` / `1703cc95` helper / input `12abe6d2` | Run `46271696443`, job `141373822519`, artifact `15314214183`: 37 fresh phases passed; `actual-ui` failed after 58,541 ms while waiting for the page heading with the signout menu open. Prior focus and synthetic failure/cookie/SQL checks passed. Closed 14/all 13, source custody, migrations and cleanup verified; two PNGs, zero completed contexts. | Diagnose the exact capture precondition; preserve the required keyboard, error recovery and successful real logout checks.             |
| 2026-11-29 15:22 UTC | Joined current-main R4/UI qualification                    | `840212f1` / `55df5b6e` helper / input `c6d559a4` | Run `46277398834`, job `141391623600`, artifact `15316259841`: all 45 fresh phases, 52 PostgreSQL / 40 unit cases, six contexts, 18 inspected PNGs, 200% text witness, full migrations and cleanup passed. Six exact homepage poster requests were locally fulfilled; zero unexpected external requests/runtime errors.                                    | Preserve this exact source/artifact receipt and the separate successful R3 result; ordinary final PR gates remain independently owned. |
| Not executed         | staging / production                                       | Not selected                                      | No rollout or provider registration performed by this source task.                                                                                                                                                                                                                                                                                         | Complete final source qualification, then select an authorized release.                                                                |
