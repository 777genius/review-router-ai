# SCM provider extensibility refactor plan

Date: 2027-01-02
Scope: make `github` and `gitlab` go through one provider contract so a third
SCM provider (Bitbucket Cloud, Gitea, …) is added as a new package instead of
editing every feature.

This plan is intentionally mechanical and incremental. It does not change
product behaviour, database schema or API contracts.

## Why

After #1186 the managed SCM review flow lives in both providers, but the two
implementations grew side by side:

- `packages/shared/src/scm/index.ts` has a closed union
  `scmProviders = ["github", "gitlab"]` and `ciProviders`.
- `packages/features/github-installations` and
  `packages/features/gitlab-integration` are parallel feature packages.
- 54 non-test source files contain 137 `provider === "github" | "gitlab"`
  switches (api 30, worker 10, web 54, features 26, shared 2).
- 266 GitLab-named modules and 192 GitHub-named modules exist; several
  publication/authorization flows are duplicated for both providers.

Measured on merged main `ec4bbfd08313735bd39b3c7ca2ad504f4d607539`.

## Scope

In scope:

1. A shared provider contract (`ScmProviderPort` + capability flags + registry).
2. Repoint provider branching in api / worker / web / features to the contract.
3. De-duplicate the review publication + summary mapping paths where GitHub and
   GitLab diverge only in wording or target identifier.
4. Tests that lock behaviour while the refactor happens.

Out of scope:

- New provider implementation (only a fake third provider in tests).
- Database schema changes or new migrations.
- Changing API/response shapes, permissions or review semantics.
- UI redesign (tabs/labels stay as shipped in #1186).

## Target model

Keep the physical layout per provider (packages + tables). Add one contract
that all cross-provider callers consume:

```ts
// packages/shared/src/scm/provider-port.ts
export type ScmCapability = "managedReview" | "mergeRequestNotes" | "ci" | "webhooks" | "oauthApp";

export interface ScmProviderPort {
  readonly provider: ScmProvider;
  readonly capabilities: Readonly<Record<ScmCapability, boolean>>;
  readonly repository: ScmRepositoryPort;
  readonly installations: ScmInstallationPort;
  readonly review: ScmReviewPort;
  readonly publishing: ScmPublishingPort;
  readonly links: {
    repository(repo: ScmRepositoryIdentity): string;
    mergeRequest(branch: string): string;
  };
}
```

Rules:

- Caller code may branch on `capabilities.kind`, never on `provider === "..."`.
- Every provider has exactly one descriptor object in its own package that
  implements `ScmProviderPort`.
- `scmProviders` stays a typed union for now; it is extended only when a new
  provider package registers itself.

## Phases and workstreams

### Phase 0 — golden safety net (1–2 days)

Do this first, alone.

1. Add fixture-level snapshot tests for the two providers:
   - repository connection mapping
   - managed review permission/decision mapping
   - publication result → summary row
   - provider display labels / links
2. Keep them on existing public functions so they fail if behaviour changes.
3. Record baseline file counts in this doc (done above).

Deliverable: green suite on `main`, no production code touched.

### Phase 1 — shared contract + registry (2–3 days)

1. New `packages/shared/src/scm/provider-port.ts` with the port above plus a
   `scmProviderCapabilities` map (value per provider, structural typing, no
   imports from features).
2. New `packages/features/scm-provider-registry` (or keep in shared if small)
   exposing `getScmProviderPort(provider)` and `listScmProviderPorts()`.
3. Implement the GitHub and GitLab adapters by wrapping existing ports:
   - GitHub adapter lives in `packages/features/github-installations`.
   - GitLab adapter lives in `packages/features/gitlab-integration`.
   - Adapters only translate already-existing functions, no new behaviour.
4. Test: register a fake third provider and run the registry contract suite
   against it.

### Phase 2 — web provider branching (2–3 days)

Replace conditionals in web composition/UI with capability lookups:

- `apps/web/src/composition/dashboard-workspace/repository-table.tsx` (10)
- `repository-table-rows.ts`, `dashboard-workspace-page.tsx` (3+3)
- `apps/web/src/features/repository/interface/components/repository-live-search.tsx` (3)
- `apps/web/src/features/repository/adapters/server/dashboard-repository-guards.ts` (3)
- `apps/web/src/features/provider-setup/**` (2+2+2)
- `apps/web/src/features/auth/application/auth-options.ts` (4)
- `packages/features/auth/src/infrastructure/prisma/prisma-user-repository.ts` (5)

The tab list and source facts already iterate over data; keep that. Only the
per-provider conditionals become `port.capabilities` or `providerLabels[port.provider]`.

### Phase 3 — api/worker provider branching (3–5 days)

- `apps/api/src/review-action-v2-production-composition.ts` (5)
- `apps/api/src/review-action-v2-investigation-composition.ts` (5)
- `apps/api/src/review-related-target-*.ts` (2+2+2+2+…)
- `apps/worker/src/review-requested-provider-gateway.ts` (3)
- `apps/api/src/review-run-gateway-authority.ts` (2)

Pattern: pass the resolved `ScmProviderPort` into composition; remove `switch (provider)`
from leaf code. Keep existing feature modules as the implementations.

### Phase 4 — publication/summary DRY (3–5 days)

Shared pieces only where actual duplication exists:

- `packages/features/review-publishing/src/domain/review-publication-summary.ts` (4)
- `packages/features/review-publishing/src/interface/cli/reviewrouter-publish-review.ts` (2)
- `packages/features/review-statistics/src/infrastructure/prisma-statistics-reader.ts` (2)

Extract one "publication result mapper" that takes a `ScmPublishingPort` result
and emits the common summary; keep provider-specific note text in the adapter.

### Phase 5 — cleanup (1–2 days)

- Delete provider branches that are now unreachable.
- Add a lint/architecture rule: no `provider === "github" | "gitlab"` outside
  provider adapter packages and tests (allow-list the descriptor files).
- Update `packages/shared/src/scm` docs.

## Parallelisation

Safe parallel lanes once Phase 1 is merged:

| Lane | Owns | Depends on |
| --- | --- | --- |
| A | web composition/UI (Phase 2) | Phase 1 |
| B | api + worker (Phase 3) | Phase 1 |
| C | publishing/statistics DRY (Phase 4) | Phase 1, but DTO names fixed in Phase 0 |
| D | architecture lint rule + docs (Phase 5) | Phase 2/3 merged |

Phase 0 and Phase 1 are serial. Lanes A–C touch disjoint file sets and can run
at the same time; each PR must only touch its lane files.

## Verification playbook (no CI waiting)

After every phase:

1. `pnpm typecheck` (or package-level typecheck).
2. `pnpm architecture:check` (enforces the boundary rules introduced in Phase 5).
3. Targeted vitest for changed packages.
4. On the existing self-managed GitLab stand plus the GitHub test stack, run the
   R01 matrix (first review, incremental diff note, reuse discussion, fix pass)
   and the GitHub two-ingress smoke.
5. Run `deploy/hetzner/release.sh all <sha>` in plan mode only, or deploy after
   the last phase when needed.

No new CI-only verification is required for the refactor; the existing suites
are the acceptance gate.

## Risks and rollback

- Silent provider behaviour change — mitigated by Phase 0 snapshots.
- Circular imports between shared and feature packages — mitigate by keeping
  `provider-port.ts` free of feature imports; adapters implement it.
- Fifteenth "capability" flag creep — start with 5 flags; add when a caller
  really needs it.
- Rollback per phase: each phase is a standalone PR; revert that PR only.

## Definition of done

- No `provider === "github" | "gitlab"` outside provider adapter packages and
  tests (architecture check enforces).
- A fake third provider passes the registry contract suite without touching
  existing modules.
- Both existing providers have identical behaviour verified by Phase 0
  snapshots and the live prefixes above.
- Added LOC expected: ~1.5–2.5k production, ~1–1.5k tests across ~54 files, no
  schema changes.
