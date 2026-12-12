# PR Monitor host integration

The host consumes `@pr-monitor/core`, `@pr-monitor/github` and `@pr-monitor/react`
from `vendor/pr-monitor`. All PR lifecycle interpretation and timeline rendering
stay in those packages. This directory owns authorization, the existing GitHub
App transport, Get Modular composition and delivery invalidation.

## Boundaries

`pr-monitor-reader.root.ts` statically composes the SDK's published
`githubGroup` with a borrowed `GitHubHost` input. Each read uses one selected
repository and the host's installation Octokit. No browser-provided URL, token,
installation ID or method reaches the transport. Source reads are bounded to
one page, two workflow runs and two attempts; partial coverage remains explicit.

Workspace access follows the current review-history read rule: an active
workspace and either its personal owner or a member of a non-personal workspace.
The existing repository guard validates exact workspace/repository identity. A
fresh lookup additionally binds its active installation to the same workspace.
The host rechecks authority and immutable identity after provider reads and
around every delivery cursor read. Read endpoints use private, no-store responses.

## HTTP contract

| Endpoint                                 | Parameters                                              | Result                                     |
| ---------------------------------------- | ------------------------------------------------------- | ------------------------------------------ |
| `GET /api/dashboard/pr-monitor`          | `workspaceId`, `repositoryId`, optional positive `page` | Scoped `ReaderResult<PullRequestPage>`     |
| `GET /api/dashboard/pr-monitor/snapshot` | `workspaceId`, `repositoryId`, positive `number`        | Scoped `ReaderResult<PullRequestSnapshot>` |
| `GET /api/dashboard/pr-monitor/events`   | `workspaceId`, `repositoryId`, `actorId`                | Authorized SSE invalidation hints          |
| `HEAD /api/dashboard/pr-monitor/events`  | `workspaceId`, `repositoryId`, `actorId`                | Fresh session authority, no GitHub reads   |

Successful reads return `{ scope: { actorId, workspaceId, repositoryId }, result }`.
The events caller must supply the actor ID from its current authorized scope;
this is an identity comparison, not a credential. The identity comes exclusively
from the host session and database. The browser
rejects a result whose scope differs from its current private query scope.
JSON readers use HTTP 400, 401, 403 and 503 with fixed error codes. The SSE
handshake communicates an initial 401/403 denial with HTTP 200 and one empty
`denied` event, then closes; EventSource does not expose HTTP denial status.
Validation and infrastructure errors still use HTTP 400/503. SDK provider errors
stay inside `ReaderResult`; they are distinct from a lost host authorization.

The server-rendered bootstrap supplies the first 100 selected active repositories
plus an explicitly requested authorized repository if it falls beyond that bound,
and the first list page. It refreshes the entire returned chooser after provider
reads so changed installation bindings cannot leave stale repository metadata.
React Query owns subsequent list, page and snapshot reads. The installation
transport retains only active provider retry deadlines by immutable installation
and repository IDs within its host instance, before creating or using a GitHub
client. New readers, including an authenticated dashboard reload, honor those
deadlines. Expired entries are removed; no credentials, PR observations or
authorization results are shared. This is process-local admission metadata,
not a distributed cooldown across independently restarted or replicated hosts.

## Realtime behavior

The existing API webhook processor binds the raw-body signature to its trusted
GitHub App configuration before calling the optional verified-event port.
`apps/api/src/features/pr-monitor` accepts only family-shaped check, status,
workflow and review bodies, then persists normalized installation/repository
identity through the same verified claim and fenced database transaction as the
existing production handlers. A failed write uses that owner's failure and retry
protocol; an observation retry also requires the exact normalized contract version
and scope. Existing business-event admission and replay rules remain unchanged.
There is no monitor-owned table, broker, event bus or payload relay to the browser.

Each SSE connection reads the latest processed, signed delivery for its exact
installation and immutable repository every two seconds. `invalidate` contains
only a bounded revision string. `denied` removes private browser state;
`unavailable` permits normal reconnect. Connections end after approximately
55 seconds, and reconnect starts with a fresh reconciliation hint. The browser
also reconciles every 30 seconds, respects API retry deadlines and pauses while
hidden. A visible browser also checks fresh local session and repository authority
through a bodyless HEAD request every ten seconds (with a five-second request
deadline), independently of GitHub cooldown. An open SSE request retains its
original cookies; a fresh 401 or 403 closes it and clears private data. This
design uses database polling to feed an SSE stream; it does not
claim immediate webhook-bus delivery.

The UI treats stream messages as hints and obtains all private state through the
authorized HTTP readers. It never interprets provider payloads or derives merge
permission from green checks alone.

## Verification

Run the feature's API/server/client Vitest suites together with the existing
webhook and dashboard-loading regression suites. The database suite runs real
Prisma access and cursor queries against disposable PGlite PostgreSQL using the
maintained migration closure, including deletion-trigger prerequisites. The
browser harness at `scripts/pr-monitor-e2e/browser.ts`
uses the real UI, SDK composition, signature verifier and SSE over loopback HTTP.
Its receipt explicitly records the injected host ports and does not claim a
production App, hosted Next.js or deployment qualification. The native webhook
PostgreSQL suite separately exercises the production observation processor,
failed-write retry, duplicate custody and rejection of foreign App or changed body
identity, legacy receipt conversion and relabeled lifecycle bodies.

`scripts/pr-monitor-e2e/host-browser.ts` separately starts the actual Next
dashboard and routes with real signed session cookies, a fresh maintained test
database, the existing guarded GitHub App transport, and the real Prisma delivery
owner through `createDefaultGitHubWebhookDependencies`. It asserts the committed
fence, App identity and transaction as well as raw-body HMAC verification. CI gives
this fixture its own immutable
PostgreSQL 17 service and exact empty test database; a loopback provider fixture
validates App JWTs and installation tokens. This qualifies the host boundary
without a production App, deployment, external repository or user credentials.

Production rollout first satisfies the existing
[webhook fence deployment prerequisites](../../../../../../../ai-docs/deployments/2026-11-27-webhook-effect-fence.md),
including schema, grants and the controlled writer drain. The additive migration
`000172_pr_monitor_revision_index` indexes installation/status/revision on the
existing delivery table and does not authorize replay of retained receipts.

The existing Foundation source-dependency gate governs the complete new API
feature, the Web server policy in `monitor/`, the Web client policy and the
reused private query scope helper. This includes authorization, provider transport, HTTP parsing and
SSE policy in `http-handlers.ts`; runtime and test dependencies are
distinct. Get Modular stays in the outer feature composition.

The bounded v1 Foundation profile resolves only governed JS/TS sources. Following
the existing account-metadata adoption, `pr-monitor-host.ts` only wires the
existing session, Prisma, repository and Octokit callbacks into typed feature
ports. Thin Next route exports and the dashboard wrapper perform this framework
wiring outside the source-dependency profile; canonical Web native TypeScript 7,
host architecture/lint, host integration tests and real Next browser tests cover
them. No authorization or provider policy is placed in those wiring files. The Web host adapter, curated surfaces, dashboard section and private-cache
binding stay in the strict Feature Slices graph rather than pulling the entire
existing Web application into the bounded Foundation v1 directory scope.
The host database and real Octokit tests sit next to the host wiring; the view
regression still exercises the real private-cache binding. The underlying
monitor policy and disposable database fixture remain under Foundation. Existing architecture gates and baseline ownership remain
intact; this profile does not claim all-workspace boundary conformance.
