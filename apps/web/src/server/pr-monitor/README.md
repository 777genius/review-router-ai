# PR Monitor host integration

The host consumes `@pr-monitor/core`, `@pr-monitor/github` and `@pr-monitor/react`
from `vendor/pr-monitor`. All PR lifecycle interpretation and timeline rendering
stay in those packages. This directory owns authorization, the existing GitHub
App transport, Get Modular composition and delivery invalidation.

## Boundaries

`composition/pr-monitor-reader.root.ts` statically composes the SDK's published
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

| Endpoint | Parameters | Result |
| --- | --- | --- |
| `GET /api/dashboard/pr-monitor` | `workspaceId`, `repositoryId`, optional positive `page` | Scoped `ReaderResult<PullRequestPage>` |
| `GET /api/dashboard/pr-monitor/snapshot` | `workspaceId`, `repositoryId`, positive `number` | Scoped `ReaderResult<PullRequestSnapshot>` |
| `GET /api/dashboard/pr-monitor/events` | `workspaceId`, `repositoryId` | Authorized SSE invalidation hints |

Successful reads return `{ scope: { actorId, workspaceId, repositoryId }, result }`.
The identity comes exclusively from the host session and database. The browser
rejects a result whose scope differs from its current private query scope.
HTTP 400, 401, 403 and 503 expose fixed error codes. SDK provider errors stay
inside `ReaderResult`; they are distinct from a lost host authorization.

The server-rendered bootstrap supplies up to 100 selected active repositories and
the first list page. React Query owns subsequent list, page and snapshot reads.

## Realtime behavior

The existing API webhook route verifies the raw-body signature before calling the
optional verified-event port. `apps/api/src/features/pr-monitor` recognizes only
the additional check, status, workflow and review events and persists normalized
installation/repository identity using the existing delivery owner. There is no
new table, broker, in-memory event bus or payload relay to the browser.

Each SSE connection reads the latest processed, signed delivery for its exact
installation and immutable repository every two seconds. `invalidate` contains
only a bounded revision string. `denied` removes private browser state;
`unavailable` permits normal reconnect. Connections end after approximately
55 seconds, and reconnect starts with a fresh reconciliation hint. The browser
also reconciles every 30 seconds, respects API retry deadlines and pauses while
hidden. This design uses database polling to feed an SSE stream; it does not
claim immediate webhook-bus delivery.

The UI treats stream messages as hints and obtains all private state through the
authorized HTTP readers. It never interprets provider payloads or derives merge
permission from green checks alone.

## Verification

Run the feature's API/server/client Vitest suites together with the existing
webhook and dashboard-loading regression suites. The database suite runs real
Prisma access and cursor queries against disposable PGlite PostgreSQL using four
maintained migrations. The browser harness at `scripts/pr-monitor-e2e/browser.mjs`
uses the real UI, SDK composition, signature verifier and SSE over loopback HTTP.
Its receipt explicitly records the injected host ports and does not claim a
production App, hosted Next.js or deployment qualification.

The existing Foundation source-dependency gate governs the entire new API,
server, client and route roots. Runtime and test dependencies are distinct; Get
Modular imports stay in the outer composition. Existing architecture gates and
baseline ownership remain intact.
