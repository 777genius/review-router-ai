# Dashboard onboarding checklist — detailed plan

**Status:** proposal for approval. No new implementation until the decisions here are approved.
**Date:** 2027-01-02.
**Existing draft:** PR #1193 contains an early experiment. Treat it as disposable: the
final version will reuse only the useful pieces (feature-slice layout, dialog
query hints) and replace the step/status model.

## 1. Goal and non-goals

### Goal

A new workspace member can see the shortest path from a connected source to a
first automated review, understand what is already done, what is next, and act
from the checklist. The checklist is a navigation and progress aid, not a second
settings screen.

The onboarding block sits above the sticky workspace header on dashboard pages.
The header and left navigation stay pinned while scrolling; the onboarding block
scrolls away. It can be dismissed and the dismissal is stored locally.

### Non-goals (explicit scope boundary)

- No new database schema, migration, or feature flag.
- No SSE/WebSocket/outbox realtime infrastructure in this iteration.
- No changes to provider routing/selection, GitHub App permissions, GitLab
  installation, or review execution semantics.
- No client-side calculation of readiness; the server owns all statuses.
- No automatic deployment to Hetzner without an explicit confirmation.

### Product principles

1. **One source of truth.** Every state shown in the checklist comes from one
   server snapshot built on the same readiness functions as the dashboard.
2. **No false negatives from read failures.** A failed read is `unknown`, not
   `not completed`.
3. **Non-linear reality.** Setup steps can be completed in different orders;
   the UI shows a recommended path but does not lie about actual readiness.
4. **Small first scope, reliable edges.** It is better to add a few more tests
   and safe states than to ship a checklist that stalls on an edge case.
5. **Existing workspaces stay quiet.** A workspace that already has a completed/partial review is
   not nagged with a checklist.

## 2. Actual user flows and task model

### 2.1 Verified product paths

The checklist must cover both SCM and provider paths:

| Path | What the user does | What proves completion |
|---|---|---|
| GitHub App | Connect source/install App → repositories sync | at least one visible selected repository |
| GitLab | Connect GitLab/installation → repositories sync | at least one visible selected repository |
| Gateway provider | Accounts (`Add account`) → Providers (`Add provider`) → assign to workspace or repository | effective provider + account readiness |
| GitHub Actions secrets | Set up provider credentials/workflow from the repository row | repository `ProviderSetupState` + effective config/workflow |
| Hosted pool | Hosted workspace pool account + workflow | hosted pool session readiness where enabled |
| Repository setup | Setup PR → merge → workflow installed → provider ready | same readiness resolver as the repository row |
| First review | Open/create PR or MR | a review reached a terminal successful state for the workspace, or a tracked test PR reached one |

Important: provider setup can happen **before** workflow installation
(`providerSetupBeforeWorkflow` in `repository-setup-progress-panel.tsx`), and
different providers have different step orders. Do not model the checklist as a
strict sequence of steps.

### 2.2 Task list (recommended 4 tasks)

1. **Repositories** — at least one visible selected repository.
2. **Review provider** — at least one repository has a usable provider under an
   effective configuration (`gateway` or `repository_secrets` / hosted pool).
3. **Repository ready** — at least one repository passes the same readiness
   criteria used by the repository table (workflow + provider + health).
4. **First review** — the workspace has at least one completed/partial review
   (published result, not merely a queued/requested intent), or the tracked
   test PR reached a terminal completed/partial state.

Each task has:

```ts
type OnboardingTaskId =
  | "repositories"
  | "provider"
  | "repository"
  | "first_review";

type OnboardingTaskStatus =
  | "complete"
  | "current"
  | "upcoming"
  | "blocked"    // prerequisites complete but an error needs attention
  | "unknown";   // a required read failed; previous snapshot is kept
```

Rules:

- `current` is the first non-complete task, unless order is irrelevant because a
  later task is genuinely complete. In all cases the server returns the
  authoritative status and dependencies; the client never computes them.
- The server returns **provider options**, not one guessed `providerPath`:
  `gateway`, `repository_secrets`, and `hosted_pool` each with their own
  ready/requirements state. If several are possible, show the ready one first
  and keep the others available in details. This avoids a wrong single guess and
  lets the user pick either path where both apply.
- Completion of task 4 is **not** coupled to our test PR. A user who opened a
  normal PR/MR and got a completed/partial review completes onboarding too. A
  requested or queued review alone is not completion; that would mark the
  checklist done before any review was actually produced. The tracked test PR is
  only an extra detail in the slide.
- Workspace-level vs repository-level: readiness is evaluated across the
  repositories visible to the viewer. A hidden repository (permission scope)
  must not be leaked in the status; use the same filtered repository set as the
  dashboard.
- Already-onboarded gate: if the workspace has a completed/partial review (not
  merely an intent or queued execution), do not show the checklist by default.
  Dismissal keeps it hidden.

### 2.3 Role-aware actions

The snapshot includes explicit capabilities for the current viewer:

```ts
type OnboardingCapabilities = {
  canManageAccounts: boolean;
  canManageProviders: boolean;
  canCreateTestPullRequest: boolean;
  canOpenRepository: boolean;
};
```

When a capability is false, show the reason ("A workspace owner or admin needs
to add an account") and no dead button. Do not rely only on role names; reuse
the existing provider-management policy.

## 3. Server architecture: one snapshot, no duplicated truth

### 3.1 Snapshot contract

`GET /api/dashboard/onboarding/status?workspaceId=...`

Response shape (conceptual):

```ts
type OnboardingSnapshot = {
  workspaceId: string;
  generatedAt: number;
  hidden: boolean; // workspace already has a completed review or is not eligible
  tasks: OnboardingTask[];
  progress: { completed: number; total: number };
  providerOptions: Array<{
    repositoryId: string;
    kind: "gateway" | "repository_secrets" | "hosted_pool";
    ready: boolean;
    summary: string;
  }>;
  readyRepositories: Array<{ id: string; fullName: string; provider: "github" | "gitlab" }>;
  trackedTestPullRequest: {
    number: number;
    url: string;
    repositoryId: string;
    repositoryFullName: string;
    reviewStatus: "none" | "waiting" | "queued" | "running" | "completed" | "partial" | "failed";
    reviewUrl?: string;
  } | null;
  capabilities: OnboardingCapabilities;
  errors: Array<{ scope: string; code: string }>; // safe codes only
};
```

Every task contains `id`, `status`, `title`, `summary`, `detail`,
`actionKind`, `actionLabel`. The server owns labels for states that depend on
facts (e.g. "1 repository ready", "Provider is not assigned to a repository").
Client-only copy may live in the component for static detail text.

### 3.2 Reuse existing readiness, do not reimplement it

Extract a shared server read helper (or exported function) for repository
readiness that is used by:

- `dashboard-workspace` repository section;
- onboarding snapshot.

The readiness input includes:

- repositories restricted by the viewer's access;
- health reports;
- `ProviderSetupState`;
- effective review configuration;
- hosted pool readiness;
- gateway account readiness;
- runtime compatibility.

Do not count rows such as `workspaceProviderProfile.count` or
`repository.setupStatus === "configured"` as a substitute for readiness. They
can be used only as a cheap pre-filter; the final status must come from
`resolveEffectiveProviderReadiness` (or its future replacement).

The onboarding loader itself should be lightweight:

- select minimal fields;
- reuse existing reads where they are already cheap and safe;
- avoid loading the whole providers page or full audit history;
- never call paid provider APIs.

### 3.3 Provider options (not one guessed path)

For each repository, evaluate all possible provider paths from the effective
configuration and setup evidence:

- Gateway if any effective provider uses `codex_account_gateway` and its
  account/binding is ready.
- Repository secrets / CI if provider setup evidence has a user-CI-secret or
  rotating/secret path and the provider is allowed for that workflow.
- Hosted pool if the hosted workspace pool session is active.

Return each path with its own `ready` flag and summary. If a path cannot be
decided because a required read failed, mark only that path as `unknown`; do not
collapse everything into one `providerPath`. The step summary is ready when any
path is ready; the UI prefers the ready path and keeps the other valid options
in details. This removes a false guess when both paths exist or when detection
is ambiguous.

The task itself still comes from the same readiness resolver, not from these
display options. Options explain the UI choice; readiness decides completion.

### 3.4 First-review evidence

Use review evidence that exists for both GitHub and GitLab:

- `ReviewRequestedIntent` rows by workspace/repository/PR number;
- `ReviewExecutionV2` state;
- existing review history adapters where available.

The status mapping is explicit: `waiting`, `queued`, `running`, `completed`,
`partial`, `failed`, `superseded`. Task 4 completes only for `completed` or
`partial`; `failed` shows an actionable "Review did not complete" state and
allows creating a new test PR or opening the repository/Actions page.

Do not assume `ReviewHistoryPullRequest` exists for GitLab; use the shared
execution/intent evidence, and avoid treating a missing history row as failure.

### 3.5 Authentication and authorization

- Require a signed-in viewer and workspace membership (same session checks as
  the dashboard).
- Filter every read by the same repository scope as the page (including
  personal workspaces, organization workspaces, local admin override).
- Never expose counts, names, URLs of repositories the viewer cannot see.
- Read routes must be `Cache-Control: private, no-store`.
- Return safe error codes; do not return raw provider errors or secrets.
- The write route (test PR) must be POST with a same-origin check
  (`Origin`/`Sec-Fetch-Site`), JSON content type, and explicit authorization;
  cookies alone are not enough for a new route handler.
- Empty workspace state: with zero repositories, task 1 is current and tasks
  2–4 are upcoming/disabled; the primary action is "Connect repositories", not
  a provider dialog.

## 4. Test pull request flow

### 4.1 Repository selection

The server returns `readyRepositories`: connected repositories whose setup is
complete except for review verification.

"Review-ready" is a derived eligibility, not a second readiness definition:
start from the same repository readiness result used by the table, then add the
action-specific gates (selected, not archived, not paused, viewer can write,
tenant/provider supported, no blocking setup issue). It must not require the
repository row's state to be exactly `ready` (an `unverified` row after setup
can qualify). Show the computed reason in the picker when a repository is
excluded. Keep the composition in one function so adding a provider cannot make
the checklist and the action picker disagree.

Additional filters:

- exclude repositories with reviews paused or archived; if the workspace is
  paused, show the pause state and a link to resume instead of creating a PR;
- GitLab repositories use only the Gateway path; do not offer GitHub Actions
  secrets for them;
- hide or disable a repository when the right of the *actual writing
  credential* to create a PR/MR cannot be proven; show the fallback link
  instead. For GitHub that is the App installation and its permissions; for
  GitLab that is the viewer's OAuth grant and project role. Do not apply a
  blanket "viewer must have write" rule to GitHub App-authored PRs.

Selection rules:

- one ready repository → preselect it automatically;
- multiple → show a shared select/search field (`SearchSelectField`);
- none → task 4 is not actionable, with a clear instruction to finish the
  repository setup; do not allow creating a PR in an unconfigured repository.

Show the selected repository name and the fact that a real PR/MR will be
created. Require an explicit confirmation before the write. The confirmation
must mention that other CI workflows may also run on the new branch/PR.

### 4.2 Endpoint

`POST /api/dashboard/onboarding/test-pull-request`

Request: `{ workspaceId, repositoryId, idempotencyKey }`.

Preconditions on the server (never trust the client):

- reuse the existing SCM write adapters (GitHub App Octokit factory and GitLab
  project/OAuth adapters) instead of a second raw provider client;
- verify same-origin request semantics and content type;
- the credential that will perform the write can create the PR/MR: GitHub App
  installation/permissions or GitLab viewer OAuth/project access (not a blanket
  viewer write check, and not only workspace membership);
- repository belongs to the workspace and is still review-ready;
- GitHub: active App installation and sufficient permissions; empty repository
  and missing default branch are rejected with actionable codes;
- GitLab: active user OAuth grant with `api` scope, project access, and a usable
  default branch;
- rate limit through `DashboardRateLimitPolicy` (new operation, e.g. 3 per
  repository/hour and 10 per workspace/day).

### 4.3 Idempotency and cleanup

- Generate one idempotency key when the confirmation is opened, reuse it for
  retries of that attempt, and generate a new key only for a new attempt (see
  14.2). No automatic retry after a 4xx/rate-limit response.
- Derive a deterministic branch name and file path from
  `workspaceId + repositoryId + idempotencyKey` (hashed, safe characters).
  This is how the server deduplicates without a new table: the same key always
  points to the same branch and marker file.
- Repeating the request with the same key returns the existing PR/MR if it was
  created; if a branch exists but the PR does not, resume/repair instead of
  creating a duplicate branch. Under two concurrent requests, the loser of the
  branch-creation race must re-read the branch/PR and return or resume it
  instead of surfacing a generic conflict.
- If a later step fails after branch creation, best-effort delete the branch and
  report the safe error. A failed cleanup is logged and a clear "branch may
  remain" message is shown; never silently hide it.
- New attempts use a new key and create a new PR/MR, as requested; never mutate
  or close earlier test PRs automatically.
- No secrets or tokens in the PR file; the marker file uses a stable prefix so
  a user can find/delete test PRs later.

### 4.4 Error states and recovery

Every error has a direct recovery path:

| Error | UI action |
|---|---|
| `repository_not_ready` | disable the button; link to repository setup |
| `repository_write_forbidden` | show "Open pull request page" fallback link; return this only when the actual writer credential lacks permission |
| `repository_empty` / no default branch | link to repository; explanatory text |
| `rate_limited` | show retry-after; no auto-loop |
| `provider_connection_missing` | link to Connections/Accounts |
| `pull_request_failed` | show "Try again" and fallback link; allow new attempt |

The fallback "Open a pull request" link is always available when automatic
creation cannot be proven possible. Do not leave the user stuck on step 4.

Waiting-for-review timeout: if a test PR exists but no review activity appears
after a defined period (for example 60–120 seconds), show a non-blocking hint
with a link to the repository health/workflow and connection pages. Do not mark
the step failed just because a webhook has not arrived yet; keep polling/refresh
available and allow a new test PR.

## 5. Real-time and client synchronization

### 5.1 Chosen approach: snapshot + invalidation + adaptive polling

Do not add SSE in this scope. The single source of truth is the server snapshot;
the client only displays it and invalidates the query.

- Query key: `["dashboard-onboarding", workspaceId, trackedRepositoryId,
  trackedPullRequestNumber]`.
- `staleTime: 0`, `refetchOnMount: "always"`, `refetchOnWindowFocus: true`.
- Invalidate the exact key after every relevant mutation (provider add/remove,
  account connect, repository setup action, test PR creation, review refresh)
  and after server-action success in the existing forms.
- Adaptive polling:
  - 1.5 s while the checklist is visible and the viewer has interacted recently;
  - 5 s after 30 s of no interaction;
  - 20 s after 2 minutes; pause on `document.hidden`;
  - stop when all tasks are complete, when hidden/dismissed, or after the
    workspace has a completed/partial review.
- Keep the last successful snapshot (`placeholderData`/previous data) while
  refetching; show a small "Updating..." state, never clear the checklist.
- On a failed refresh, keep previous data and show a non-blocking retry notice.
  A failed read never turns a completed step into incomplete.
- Initial paint: the block must not cause a large layout shift. The sticky
  workspace header is rendered by a client shell that derives the selected
  workspace from search params, while Next.js layouts do not receive
  `searchParams`; therefore a server snapshot in the layout is not available
  without a larger shell refactor. Use a stable, reserved-height loading state
  on the client instead (or pass an initial snapshot only if we later make the
  selected workspace available server-side). Do not render "0 of 4" before the
  first answer, especially for an already-complete workspace.

### 5.4 Review evidence fallback

The "first review" evidence must handle both SCMs and old data:

- prefer `ReviewRequestedIntent` / `ReviewExecutionV2` (works for GitHub and
  GitLab);
- use review-history rows where available as an additional source;
- if these sources are unreadable, return `unknown`, not "not started".

Never make a historical review row the only criterion, because GitLab history
coverage is not guaranteed.

### 5.2 Why not SSE now

SSE is deferred because:

- there is no single write path for all relevant facts (webhooks, worker,
  actions, gateway); an event bus would need changes in many owners;
- local actions are already immediate via invalidation;
- external events change slowly and a 1.5–2 s poll is indistinguishable from
  push for onboarding;
- long-lived streams add proxy, heartbeat, reconnect, auth-expiry, and
  multi-instance complexity disproportionate to one checklist.

If a shared realtime channel is introduced later, it should use invalidation-only
events (`workspaceId` only), Postgres `LISTEN/NOTIFY` or the existing outbox,
and the same snapshot endpoint. No business state in events.

### 5.3 Client state rules

- Server state: React Query only; no mirroring into Zustand.
- UI state: active slide, details open, dismissed: local state/localStorage.
- Dismissal key is scoped to the workspace (and ideally viewer); not global.
- Do not let polling move the user's selected slide. Center the current step
  only on first render and when the server's current task changes while the
  user is on the previous current slide; never on background refetch.
- Opening dialogs by URL (`dialog=add-account`, `dialog=add-provider`) remains
  one-shot and is cleared after consumption.

## 6. UI: stepper above the slider

### 6.1 Structure

```
Getting started                              2 / 4 complete   [x]
Get your first review running
Explain one or two sentences about the path

● Repositories ── ● Provider ── ○ Repository ── ○ First review   (stepper)
   done            done          current         upcoming

┌────────────┐  ┌────────────┐  ┌────────────┐
│ previous   │  │  current   │  │  next      │   (Embla carousel)
│            │  │  details   │  │            │
└────────────┘  └────────────┘  └────────────┘
```

- The stepper is the quick overview of all tasks and their statuses; it is
  clickable and scrolls the carousel to that slide.
- The slider shows details and the primary action of one task at a time; it is
  the detail view, not a separate progress indicator.
- Do not render dots/pagination in addition to the stepper.
- Stepper states: done (check), current (accent), upcoming (muted), blocked
  (warning), unknown (neutral with retry hint). Do not rely on color alone.
- The stepper is a semantic `<ol>` of buttons with `aria-current="step"` and
  `aria-controls`; arrow keys and tab focus work.
- Selected slide and current-by-status are separate concepts. The Next badge
  and checkmarks always come from server status; the highlighted slide follows
  the user's manual navigation. Never confuse the two.
- On desktop show at least 3 cards (previous, current, next) when space allows;
  on mobile one card plus a peek of the next. The stepper scrolls horizontally
  on narrow screens rather than wrapping into multiple rows.
- Details are expandable per card; expanding should not jump the carousel
  viewport. Cap the card height or reserve consistent min-height; long names
  wrap or truncate with a title tooltip.
- Provide keyboard controls, visible focus, `prefers-reduced-motion`, and a
  polite live region only for completion/failure changes (not every poll).
- Off-screen carousel slides must not be keyboard-focusable; manage
  `inert`/tabindex for non-visible slides and keep focus on the stepper after a
  step jump. After dismissing, move focus to the nearest sensible control (not
  `body`). Test light/dark themes and 200% text zoom.
- Do not rely on hover for arrows/details; mobile has no hover.
- The carousel must not trap focus or intercept vertical page scroll; test
  touch swipe alongside scrolling on a 390px viewport.

### 6.2 Library choice

Use **Embla Carousel** (`embla-carousel-react`) as an accepted experiment:
MIT, small, React 19 compatible, headless, supports drag and center alignment.
We still own the wrapper: arrows, stepper sync, ARIA, keyboard, and styling.

- Configure center alignment, no loop, no autoplay, responsive slide widths in
  CSS (Embla has no built-in breakpoints).
- Set the initial slide to the current task via `startIndex`; avoid scroll
  animation on first paint.
- Test jsdom compatibility; add ResizeObserver polyfill in the test helper if
  needed. If Embla proves awkward in tests/mobile, fall back to CSS scroll-snap
  plus small JS centering; the data contract does not change.
- If the slider is not clearly better than a compact stepper after real testing
  with long repository names, prefer the simpler stepper/accordion.

### 6.3 Stepper implementation

Do not add Stepperize for this: it is a headless wizard library with
`next/prev` and branching flows, while our state is server-driven. A ~100-line
semantic stepper component with no extra dependency is simpler and fully
controlled.

If a ready primitive is required later, Stepperize (`@stepperize/react`,
MIT, React 18/19, actively maintained) is the main headless candidate, but it
should not replace our domain model.

## 7. Scope, phases, and acceptance criteria

### Phase 0 — decisions and cleanup

- Approve this plan and the 4-task model.
- Treat PR #1193 as a draft: remove/replace the simplified step logic, keep
  useful pieces only if they survive review. Do not merge the current draft.
- Confirm no migration is needed (dismissal/test PR tracking in localStorage).

### Phase 1 — server snapshot

- Implement domain/application types and one server snapshot loader.
- Reuse/extract readiness logic; add provider path detection and review
  evidence.
- Add `GET /api/dashboard/onboarding/status` with authorization and safe errors.
- Unit/application tests for statuses, non-linear order, unknown, already
  reviewed workspace, roles, GitLab/GitHub evidence.

### Phase 2 — test PR creation

- Add repository picker data (ready review repositories).
- Implement idempotent GitHub/GitLab creation with cleanup, rate limit, role
  checks, and structured errors.
- Route + tests for permission, idempotency, invalid repo, rate limit, failure
  cleanup, fallback.

### Phase 3 — UI

- Add stepper, Embla wrapper, slide cards, confirmation dialog, details,
  dismissal, hidden/already-onboarded states.
- Sync stepper ↔ carousel; keyboard and screen-reader tests; mobile layout.
- Replace the draft onboarding component in the dashboard shell.

### Phase 4 — synchronization and hardening

- Adaptive polling + invalidation after actions + focus/mount refetch.
- Preserve last snapshot on error; show retry states.
- Add analytics hooks if approved; docs/changelog; verify all error paths.

### Phase 5 — verification and optional preview deploy

- Local unit/component tests, lint, typecheck, architecture check.
- Build image for the branch only after explicit approval; deploy to the
  Hetzner test stand without disturbing existing containers; capture desktop
  and mobile screenshots; run GitHub/GitLab scenarios on disposable test repos.
- Never modify the stand or GitLab stand without showing the deploy plan first.

### Acceptance criteria

- A user in any supported workspace sees accurate status for all 4 tasks and
  can reach the next action in one click.
- No step can be falsely marked complete because of a read failure or a wrong
  provider path; readiness matches the repository row on the same page.
- Creating a test PR is idempotent, rate-limited, permission-checked, cleans up
  partial branches, and always offers a manual fallback.
- Creating a new test PR resets only the tracked test-PR status; it never
  invalidates previously completed onboarding facts.
- Closing the checklist hides it for that workspace/user and never affects
  other users; reloads preserve the dismissed state.
- Polling stops when the checklist is complete/hidden; errors keep the last
  good snapshot and offer retry.
- Keyboard, mobile 390px, light/dark, reduced motion and long repo names pass
  visual review.

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Step statuses contradict the repository page | Use the same readiness resolver and repository visibility scope; one server snapshot |
| Heavy polling load | Lightweight read model, adaptive interval, pause hidden, stop on complete |
| Provider path detection is wrong | Return `unknown` when evidence is ambiguous; show both paths; test both SCMs and all provider kinds |
| Test PR creation fails halfway | Deterministic idempotency keys, branch cleanup, structured errors, manual fallback link |
| Abuse / fork branches | Rate limit, explicit confirmation, permission check, no secrets in file |
| Embla a11y/interaction regressions | Own accessible wrapper, keyboard tests, reduced motion, CSS scroll-snap fallback |
| Existing users get noisy checklist | Hide when a completed/partial review exists; per-workspace dismissal |
| Draft PR #1193 merges by accident | Mark it draft/close or rewrite branch; plan defines final replacement, do not merge current implementation |
| Multi-instance/edge routing | Not in scope: no SSE; all reads/actions are request-scoped and stateless |

## 9. Estimate

- Production code (domain, server snapshot, test PR API, UI, hooks): roughly
  1,300–1,700 lines.
- Tests: roughly 500–800 lines.
- Architecture/config changes: ~50 lines.
- Total: ~2,000–2,600 added lines for the final version; the current draft is
  ~2,000 added lines and will be largely replaced.

## 10. Decisions still needed

1. Confirm 4 tasks and naming ("Review provider" composite task).
2. Confirm auto-create test PR with repo picker + confirmation, plus manual
   fallback; completion by a terminal completed/partial review in workspace.
3. Confirm localStorage for dismissal/test-PR tracking (no server migration).
4. Confirm Embla as first implementation, with fallback to CSS scroll-snap if
   real testing shows problems.
5. Confirm no SSE in this scope; adaptive polling + invalidation only.

## 11. Second critical pass — remaining details

- **Selection must be permission- and pause-aware.** Ready repository does not
  mean the viewer can open a PR there; the server must also check write rights,
  archived state, and review pause. Otherwise the primary CTA fails in a way
  the user cannot fix.
- **Off-screen slides and focus.** Embla keeps all slides in the DOM; without
  `inert`/tabindex management, keyboard users tab into invisible slides. This
  is a concrete accessibility defect to cover with tests.
- **Evidence union.** `ReviewRequestedIntent`/`ReviewExecutionV2` are the
  primary cross-SCM evidence; history rows are optional fallback. Never use a
  GitHub-only history table to decide GitLab onboarding.
- **Large workspace cost.** The status poll must not become a full-page
  readiness computation for thousands of repositories; bound and reuse reads.
- **Local-only persistence.** Dismissal and tracked test PR are browser-local.
  This is acceptable for onboarding; state clearly that another browser or
  device may not show the same local test-PR link, while task completion still
  follows server evidence.
- **Provider options are display data.** Only the readiness resolver decides
  task 2 completion; do not let `providerOptions` become a second state machine.

## 11. Critical review pass (self-review)

A second adversarial pass found these corrections, now folded into the plan:

1. **Single `providerPath` was fragile** → replaced by `providerOptions` with
   per-path readiness; task completion still comes from the readiness resolver.
2. **Raw API client for test PRs would duplicate adapters** → reuse existing
   GitHub App / GitLab adapters and add only the onboarding policy (selection,
   idempotency, limits).
3. **New write route needs CSRF/origin checks** → added to the authorization
   requirements.
4. **Client-only initial status can flash "0 of 4"** → reserve stable loading
   height or pass the first server snapshot.
5. **Review evidence could be missing on GitLab** → explicit multi-source
   evidence and `unknown` instead of false negative.
6. **Empty workspace and reviewer roles** need explicit disabled states; added
   to acceptance criteria and UI rules.
7. **Over-engineering guard**: analytics, SSE, extra migrations and visual
   effects are out of the first delivery; only the reliability items
   (idempotency, cleanup, roles, error states) are kept in scope.


## 12. Architectural review: SOLID, Clean Architecture, DRY

### 12.1 Dependency graph and the cycle risk

`dashboard-shell` must render the onboarding UI, so `dashboard-shell -> onboarding`.
The first draft also had `onboarding -> provider-setup` for readiness; that
created a cycle because `provider-setup -> hosted-account-pool -> dashboard-shell`.
The final design must not repeat that.

Split the feature:

- `features/onboarding` — client-safe domain/application/interface:
  pure task rules, view-model builder, React component, React Query hooks,
  outbound HTTP adapter. It must not import `provider-setup`, `account-gateway`,
  `repository/server`, Prisma, Next server APIs or any other feature's server
  surface.
- `composition/dashboard-onboarding` — server wiring: reads the facts through
  existing feature surfaces (`dashboard-workspace`, provider/repository
  readiness, account gateway, review evidence, workspace access) and calls the
  pure builder from `features/onboarding/application`. It exposes the snapshot
  loader and the test-PR use-case wiring.
- `app/api/dashboard/onboarding/*` — thin route handlers: parse/validate,
  authorize, call composition, map safe errors.
- Server adapters for the test-PR use case (GitHub/GitLab writers, rate limit,
  permission check) live in the composition/adapter layer, not in the client
  feature and not in the component.

This keeps the declared feature graph acyclic (`dashboard-shell -> onboarding`
only; composition is allowed to depend downward) and still gives onboarding a
real feature slice with `public.ts` / `ui.ts`.

A fallback, if composition-owned read models are considered too indirect:
put the server snapshot owner in `dashboard-workspace` (which already depends
on provider setup and repository readiness). Do not move it back into
`onboarding` without removing the cycle.

### 12.2 Layers and responsibilities

| Layer | Owns | Must not own |
|---|---|---|
| `domain` | task ids, statuses, completion predicates, review-state mapping | React, Prisma, fetch, Next, localStorage |
| `application` | snapshot builder, provider-option mapping, test-PR use case with ports, view-model DTOs | framework calls, SQL, API clients, React state |
| `adapters` (server/composition) | Prisma reads, readiness composition, GitHub/GitLab adapters, rate limit, permission checks | JSX, view decisions, client state |
| `adapters` (inbound HTTP) | request parsing, validation, auth hand-off, HTTP status mapping | business readiness rules, provider API logic |
| `adapters` (outbound HTTP) | typed browser fetches, abort signals, response validation | UI state, business rules |
| `interface` | stepper, Embla wrapper, slide cards, React Query query keys/hooks, localStorage UI state | Prisma, server imports, readiness calculations |

Note the DDD/Clean Architecture deviation already accepted in ADR-036:
the web feature's `application` can hold use cases while `packages/features`
stay unchanged. Do not create a new package for a single consumer.

### 12.3 SOLID mapping

- **Single responsibility:** one builder for the snapshot, one rule set for
  task completion, one Embla wrapper, one stepper, one test-PR use case, one
  provider-path option mapper; components render view models and issue actions.
- **Open/closed:** SCM-specific test-PR creation is a descriptor/adapter
  (`GitHubTestPullRequestWriter`, `GitLabTestPullRequestWriter`) behind one
  port. Adding an SCM does not require branching inside the component or
  duplicating the status model. Provider paths are data (`providerOptions`),
  not a switch scattered through UI.
- **Liskov substitution:** fakes in tests implement the same ports and return
  the same error codes/state shapes as real adapters; route tests use them.
- **Interface segregation:** split `OnboardingSnapshotPort` (read) from
  `OnboardingTestPullRequestPort` (write), and rate-limit/permission checks
  from SCM writers. Do not create one god gateway.
- **Dependency inversion:** application use cases accept dependencies as
  parameters (reads, permission decision, rate limiter, SCM writer, clock),
  with Prisma/Octokit/GitLab implementations supplied by composition. Domain
  and application remain framework-free; components receive view models and
  do not call Prisma or import server modules.

### 12.4 DRY and single source of truth

- Repository readiness: one shared server composition/read-model used by both
  the repository table and the onboarding snapshot. If the existing readiness
  code cannot be called without moving it, extract the shared function into
  the lower feature that owns readiness; do not copy the predicates.
- Provider paths: one `describeProviderOptions` application function used by
  onboarding; existing provider dialog uses its own policy, but both consume
  the same readiness facts. No hard-coded provider-auth-mode checks in JSX.
- Review status: one `mapReviewEvidence` function shared by snapshot and
  test-PR detail; no separate client mapping from status strings.
- Copy: labels for server-known states (ready count, provider path, errors)
  come from the server snapshot; static explanatory text lives in the
  component. Do not keep duplicate state strings in both places.
- Task completion: only the domain predicates decide it. The stepper, slider,
  header and API response all consume the same computed `tasks`.

### 12.5 Verification of the architecture

- `pnpm architecture:web` must pass with the new feature and composition
  entries; add feature-map owners for every production file and update the
  profile use-edges if a new edge is introduced.
- `domain`/`application` tests run without React, Prisma, Next or network.
- Composition/adapter tests use fakes for ports; route tests cover invalid
  input, unauthorized access, cross-workspace IDs, rate limits and error codes.
- Component tests cover the stepper/carousel state sync, disabled/unknown
  states, keyboard access and dismissal; visual/E2E checks remain on the stand.
- Keep files under the web line limit; split stepper, slide, wrapper and hooks
  by responsibility instead of growing one file.


## 13. Third critical pass: ownership, invalidation, and MVP boundaries

### 13.1 Feature-map ownership of server composition

The architecture checker builds the feature graph from `feature-map.json`
ownership, not from directory names. If files under
`composition/dashboard-onboarding` were owned by `onboarding`, their imports of
`provider-setup` would recreate the cycle `dashboard-shell -> onboarding ->
provider-setup -> hosted-account-pool -> dashboard-shell` even though the code
is in `composition`.

Therefore:

- assign the composition server files (snapshot loader, test-PR wiring) to
  `dashboard-workspace` ownership in `feature-map.json` (or another feature
  that is not reachable from `dashboard-shell`);
- assign the thin API routes to the same owner;
- keep `features/onboarding` client-safe with no server-readiness imports;
- when mapping, assert the observed graph in `pnpm architecture:web` has no
  cycle and no upward order edge.

If an owner cannot be chosen without a cycle, prefer moving the shared
readiness summary down into the feature that owns repositories/providers
rather than assigning server code to `onboarding`.

### 13.2 Invalidation without feature coupling

The onboarding query is mounted in the shell while actions happen in
provider-setup, account-gateway and repository features. To invalidate it
without importing onboarding from every feature:

- define the query key as a small typed module/constant in a shared place
  (for example `dashboard-mutations` or an onboarding `public.ts` key helper);
- after a successful dashboard action, invalidate
  `["dashboard-onboarding", workspaceId]` through the existing mutation
  completion point (`DashboardActionForm`/server-action wrapper) or a tiny
  shared helper owned by `dashboard-mutations`;
- do not duplicate this invalidation in every dialog, and do not make
  onboarding import provider-setup to observe it.

If a single shared invalidation point cannot be reached for some action, that
action still triggers the adaptive polling fallback; correctness must not
depend on invalidation wiring.

### 13.3 Initial selected slide and user intent

- On first load, the carousel opens on the server's current task, not on the
  first slide.
- Clicking a stepper item scrolls to that slide and updates the selected UI
  state; it does not change server completion.
- When the server's current task changes, auto-scroll only when the user is
  still looking at the previous current task (or has not interacted). Never
  move the carousel while the user is viewing another task's details.
- On reload with a dismissed checklist, render nothing; no flashing skeleton.

### 13.4 Keep abstractions proportional

- Ports are required for test-PR creation (GitHub/GitLab writers, permission
  decision, rate limiter) because tests need fakes and there are two SCM
  implementations.
- The snapshot loader does not need a class per query: a composed function
  with dependency parameters is enough. Do not create a generic onboarding
  framework or a new package for one consumer.
- One view-model builder serves server and client types; one review-evidence
  mapper serves snapshot and test-PR detail.
- Split only files that have a clear responsibility: stepper, carousel wrapper,
  slide card, query hooks, snapshot loader, test-PR use case, SCM writers.

### 13.5 MVP cut (must-have vs later)

Must-have for first delivery:

- four-task server snapshot with real readiness reuse and review evidence;
- review-ready repository picker + confirmed, idempotent, rate-limited test PR
  with cleanup and fallback;
- stepper + Embla slider + accessible controls and mobile layout;
- adaptive polling + local invalidation + retained snapshot on error;
- role reasons, empty state, already-reviewed hidden state, per-workspace
  dismissal, tests and architecture checks.

Later (explicitly not in this delivery):

- SSE/outbox realtime infrastructure;
- cross-device dismissal/test-PR tracking;
- analytics pipelines and experiments;
- automatic cleanup of old test PRs beyond the current branch;
- new databases/migrations.

### 13.6 Final reliability checklist

- Read failure never changes a completed task to incomplete; it shows
  `unknown` and keeps the previous snapshot visible with a retry.
- A double click or retry returns the same PR/MR for the same idempotency key;
  a new attempt creates a new branch and does not touch earlier PRs.
- Failed branch creation/PR creation leaves no silent orphan; cleanup is
  attempted and reported safely if it fails.
- A review count from another repository cannot leak into a restricted viewer's
  snapshot; all reads use the same visibility filter.
- Polling stops on completion/hidden tab and never leaks memory or timers.
- Keyboard, screen-reader and reduced-motion paths are tested, not only visual
  snapshots; off-screen slides cannot receive focus.
- Every new production file has an owner in `feature-map.json`; no cycle or
  dependency-direction regression in `pnpm architecture:web`.


## 14. Fourth critical pass: extraction, click semantics, and change isolation

### 14.1 Readiness is currently computed inside a React component

In the current dashboard, `resolveDashboardRepositoryReadiness(...)` is called
inside `WorkspaceCard` in `dashboard-workspace-page.tsx`. Importing that component
from a server loader would violate Clean Architecture and mixing it in is not an
option. Before the onboarding snapshot is implemented:

1. Extract only the pure readiness derivation from the component into a
   framework-free function/module owned by `dashboard-workspace` (application or
   server adapter), taking already-read facts as input.
2. Have both `WorkspaceCard` and the onboarding composition call that function.
3. Add characterization tests for the old rendering/status results before
   extracting, so the refactor is behavior-preserving.
4. Do not move UI/provider-dialog logic with it; the helper must stay independent
   of React and Next.

This is the concrete way to satisfy DRY and one source of truth. Without this
step, the plan would either duplicate readiness or import a UI module into the
server composition, both unacceptable.

### 14.2 Idempotency key semantics on the client

- Generate one key when the user opens the confirmation for a repository.
- Keep the same key for retries of that attempt; disable the button while the
  request is in flight; ignore repeated clicks.
- Only after a completed/failed attempt (with the user starting a new attempt)
  generate a new key. Never generate a new key per click.
- Do not retry automatically on 4xx/409/rate-limit; show the error and let the
  user decide.

### 14.3 Keep unrelated cleanup out of this PR

The early draft combined an unrelated fix to `scm-provider-registry` /
`account-settings` feature-map coverage with onboarding. The final change
should be split: either revert that unrelated fix or submit it separately. The
onboarding PR must stay reviewable and must not carry unrelated architecture
changes.

### 14.4 Previewing on a workspace that already has reviews

A workspace with any existing review will hide the checklist by design. To
preview/test on the Hetzner stand without weakening the product rule:

- use a fresh disposable workspace/repository for the visual check, or
- allow an explicit, non-default QA query hint (for example
  `?onboarding=preview`) only for local/test environments if the team wants
  to inspect the block on existing test data; never let it bypass authorization
  or change real completion statuses.

Do not make the "already reviewed" rule depend on client state.

### 14.5 Client initial fetch tradeoff

The dashboard shell is a client component and selects the workspace from search
params. A truly server-rendered initial snapshot would require moving that
selection to the server (layout cannot read `searchParams` directly) or rendering
the onboarding block in a server page and handing it to the shell. That refactor
is out of scope for the first delivery. Accepted tradeoff:

- client fetches the snapshot after mount with a stable placeholder that
  reserves height and does not assert progress;
- no "0 of 4" false state before data arrives;
- the workspace header remains the server/URL source for workspace selection.

### 14.6 Final implementation checklist

- Readiness derivation is shared and tested without React.
- Every completion rule is owned by the domain layer; no readiness logic in
  components, hooks or API route handlers.
- One invalidation helper, one review-status mapper, one provider-options
  mapper.
- Test PR click semantics are idempotent by construction; retries and double
  clicks cannot duplicate PRs.
- Unrelated changes are separated.
- Preview instructions and the already-reviewed hide rule are documented.


## 15. Strict SOLID / Clean Architecture / DRY implementation contract

### 15.1 Concrete module layout

The implementation should make the dependency direction obvious without
creating a package for one web consumer:

```text
apps/web/src/features/onboarding/
  domain/
    onboarding-task.ts          task ids, statuses, completion predicates
    review-status.ts            pure status mapping
  application/
    onboarding-snapshot.ts      snapshot/model builder from supplied facts
    provider-options.ts         path description from facts
    test-pull-request.ts        use-case orchestration + ports/types
  adapters/client/
    onboarding-http.ts          typed fetch/response validation
  interface/
    components/                 stepper, slides, Embla wrapper
    hooks/                      query keys, polling, localStorage
  public.ts / ui.ts

apps/web/src/composition/dashboard-onboarding/
  load-snapshot.ts              gathers workspace access, readiness/review facts
  create-test-pull-request.ts   permission, rate-limit, SCM writer wiring
  github-test-pr-writer.ts
  gitlab-test-pr-writer.ts
  existing shared readiness adapter (extracted from WorkspaceCard)
```

- `domain` and `application` import no React, Next, Prisma, fetch or server
  modules.
- Client UI imports only `ui.ts`/`public.ts`; composition is never imported by
  the client feature.
- The server snapshot builder receives already-loaded facts; all I/O stays in
  composition adapters.
- Provider paths remain data in the snapshot; no provider-name switch in UI.
- The onboarding feature does not depend on `dashboard-workspace` or
  `provider-setup`; only composition depends down on them. This is what keeps
  the cycle out and satisfies dependency inversion.

### 15.2 Decisions audited against the requirements

| Decision | Verdict | Why / guardrail |
|---|---|---|
| Four tasks, no strict sequence | Keep | Provider setup can precede workflow installation; tasks describe outcomes, not a wizard. |
| Server-owned snapshot | Keep | One source of truth; client only renders and invalidates. |
| Reuse `resolveEffectiveProviderReadiness` | Keep | Extract the pure derivation from the React card and call it from both surfaces; never copy predicates. |
| Provider paths are data | Keep | Prevents a wrong guess when multiple paths exist; provider readiness still decides completion. |
| Hidden after a terminal review | Keep | Existing workspaces stay quiet after completed/partial review; QA preview uses a fresh workspace or explicit test-only hint. |
| Test PR gated by ready repositories | Keep | Avoids unconfigured dead ends; server revalidates the selection. |
| localStorage dismissal and tracked PR | Keep as UX only | Not a source of truth; scope keys by workspace and keep server validation on every use. |
| Client fetch with stable placeholder | Accept tradeoff | The sticky shell selects workspace on the client; a server first paint would require a shell refactor. |
| Polling + invalidation, no SSE | Keep | Existing writes are not reliably event-bus visible; adaptive polling is simpler and reliable. |
| Module-level abstractions | Keep proportional | Ports only at SCM/read boundaries; no interface per function. |

### 15.3 Remaining contract details to implement

- `providerOptions` is per repository (`repositoryId` included), because two
  repositories can have different usable paths.
- Every task ends with a typed action descriptor, not an arbitrary action
  string; the client can only navigate to a known route or invoke the
  test-PR mutation.
- Full-snapshot read failure returns an error and keeps the last client
  snapshot; partial read failure is represented as `unknown` with a safe error
  code, never as false completion.
- Dismissed state and tracked PR keys include the workspace (and viewer scope
  where available) so one account's state does not leak into another on a
  shared browser.
- No unrelated architecture fix or feature-map cleanup is included in this
  change.

## 16. Fifth critical pass: terminal review evidence and one readiness projection

### 16.1 "Review exists" must mean a terminal review, not a request

The plan previously allowed `ReviewRequestedIntent` alone to satisfy the
onboarding step. That is wrong: an intent can exist while an execution is
queued, failed or never started, which would make the UI claim "first review
done" before anything was published. The final rules are:

- Task 4, the already-onboarded gate and the tracked test-PR state complete only
  on a terminal `completed` or `partial` result.
- `waiting`, `queued`, `running` keep the test-PR state in progress.
- `failed` is actionable, not complete.
- An intent or queued execution may be shown as *in progress* in details, but
  never as the source of a completed task.
- If the workspace only has failed reviews, keep the checklist visible with a
  clear "Review did not complete" action rather than hiding it as onboarded.

### 16.2 Provider options and test-PR eligibility must be projections

- `providerOptions` must be produced from the same provider-path evaluation
  that drives task 2/3 readiness; it must not add a second set of readiness
  predicates. The option mapper may format labels and reasons, but the ready
  flags come from the shared evaluation.
- Test-PR eligibility must start from the shared repository readiness state and
  compose only the additional action gates (permissions, archived/paused state,
  write capability). Do not reimplement "is the repository configured" in the
  picker or server precondition.
- The server still revalidates eligibility when the write arrives, using the
  same composition function.

### 16.3 Readiness extraction must include input normalization

The current `WorkspaceCard` does more than call
`resolveDashboardRepositoryReadiness`: it normalizes provisioning/setup status,
setup-recovery issues, effective configs, hosted-pool repositories, gateway
accounts/readiness, runtime releases and provider-secret check status. Extract
the whole pure derivation (raw facts -> normalized readiness input -> readiness
result), not only the final function call. Both the table and onboarding must
use this one function. Moving only the final call would leave two input
pipelines that can drift.

Acceptance for the extraction: characterization tests on the existing card's
readiness states, then tests that the onboarding snapshot produces identical
repository readiness for the same facts. Keep selected-repository and other UI
state out of the extracted function.

## 17. Sixth critical pass: synchronization after external actions and client-owned pointers

### 17.1 Existing actions must refresh onboarding without cross-feature coupling

Opening the existing provider/account dialog from a slide creates a real
synchronization gap: those features have their own React Query caches and must
not import the onboarding feature just to invalidate it. Rely on the onboarding
query's own refresh triggers:

- refetch on window focus and tab visibility becoming visible;
- adaptive polling while checklist is visible and incomplete;
- refetch when the user returns from an action link/dialog;
- keep the last snapshot during a refresh; show a subtle updating state only if
  the age exceeds the normal polling interval.

If a later change introduces a shared workspace-level evolution event, it can
invalidate by query-key prefix, but the first implementation must not add a
cross-feature dependency for this. Acceptance: complete provider setup in the
existing dialog, return to the dashboard, and the checklist reflects it without
a reload (or after at most one polling interval).

### 17.2 localStorage is only a pointer, never display data

- Persist only the selected workspace and the tracked test-PR identifier
  (repository ID + PR number), not URLs, repository names or review statuses.
- Render all PR names, URLs and statuses from the server snapshot after it
  validates that the repository belongs to the workspace and is visible to the
  viewer.
- If the pointer points to a PR that no longer exists or is inaccessible,
  discard the pointer and show no test-PR detail, allowing a new test PR.
- Clear workspace pointers on sign-out or when the user/workspace scope changes;
  at minimum include the viewer/workspace scope in the key.

### 17.3 Server is the only authority for status transitions

The client cannot POST a status change or mark a task complete. It can create a
test PR and ask for the next snapshot; only the server's terminal review
evidence and shared readiness projection can complete tasks 2–4. This keeps the
checklist monotonic against stale clients and makes two open tabs converge on
the same state.

## 18. Seventh critical pass: the writer is not always the viewer

### 18.1 Capability must follow the credential that performs the write

The checklist's `canCreateTestPullRequest` capability and the picker's
eligibility must not be based on a generic "viewer can write" assumption:

- **GitHub App** PR creation is performed by the installation token. The
  relevant checks are the App installation status, repository selection and
  permission to write contents/pull requests. The viewer's personal GitHub
  repository role is not the authority.
- **GitLab** MR creation is performed with the viewer's OAuth token. The
  relevant checks are an active grant with sufficient scope and the viewer's
  project permissions.
- Workspace membership still authorizes the action in ReviewRouter; the
  provider-specific check answers whether the chosen writer can execute it.

Map the capability to the concrete writer in composition. The route must
recompute it at POST time, and the picker must hide or disable a repository with
a specific reason if the writer cannot act. This prevents false negatives for
GitHub App users and false positives for GitLab users without project rights.

### 18.2 Repo scope for all reads must be identical

The snapshot loader, readiness table, test-PR picker and "already reviewed"
gate must receive the same visible repository set from the same scope service.
Do not re-filter repositories separately inside the onboarding builder; doing
so can hide or expose a different set than the dashboard. The builder receives
the already-scoped set and never expands it.

### 18.3 Final plan status

All product decisions and architectural boundaries are now enumerated in
sections 2–18. The implementation may start only after this plan is approved;
the next step is to replace the prototype implementation with the layered
version above, preserving the existing diff until then.

## 19. Eighth critical pass: exact HTTP contract and unknown states

### 19.1 One canonical route contract

Use the existing prototype route names consistently:

- `GET /api/dashboard/onboarding/status?workspaceId=...`
- `POST /api/dashboard/onboarding/test-pull-request`

Every read-only request is authenticated and scoped; the status route is
`Cache-Control: private, no-store`. Invalid/missing input is 400; a workspace
the viewer cannot access is 404 or 403 according to the existing authorization
convention (never reveal resource existence across workspaces). A fully failed
snapshot read returns an error response and the client keeps the previous
snapshot. A successfully built snapshot with one failed optional read returns
200 with `unknown` for that scope and safe error codes.

The POST is a command, not a status write. It returns only the created/existing
test PR reference and safe error code; the client then refetches status. It
must not return internal provider error payloads.

### 19.2 Unknown review-state normalization

`reviewStatus` must be mapped from the actual `ReviewExecutionV2` enum in one
place, with an explicit fallback for values this UI version does not know. An
unknown database status must map to `unknown` (or the closest non-terminal
state) and must never accidentally match completion, hidden, or a success
label. Do not use string-prefix matching or `includes("complete")`. Add a unit
test for the fallback and for all terminal/non-terminal statuses.

### 19.3 All write preconditions run again at POST time

The snapshot's ready flags and capabilities are UI hints. The POST handler must
recompute workspace access, writer capability, repository eligibility, rate
limit and provider preconditions against fresh state before side effects. A
stale picker or crafted request cannot bypass the rules. This is a contract
test, not just a manual check.
