# ADR-036: Web feature slices, curated surfaces and their enforcement

Status: accepted, 2026-12-03. Scope: `apps/web` only. Plan:
[web feature-slices refactor](../plans/2026-12-03-web-feature-slices-refactor.md).
The owner decided on 2026-12-03 to refactor the whole web application in one
pull request without behavior changes.

## Context

`apps/web` does not follow [35](../architecture/35-dashboard-frontend-architecture.md),
[37](../architecture/37-frontend-clean-architecture.md) or the Feature Module
Standard v1.1 (FMS, `agent-teams-ai/.github`): 143 production files sit flat in
`app/dashboard`, 129 in `src/server`, and 36 imports lead from `"use client"`
files into `src/server`. [83](../architecture/83-file-size-governance.md) capped
file growth but deferred moving the code.

## Decision

1. **Layout.** `apps/web` is one FMS production module. Production code lives in
   `src/features/<feature>/` with the layers `domain`, `application`,
   `adapters/{server,actions,inbound-http,outbound-http}` and
   `interface/{components,hooks,state}` (only non-empty ones), in module
   composition `src/composition/`, in the platform primitives of item 6, or in
   `app/`, which holds only Next.js convention files (routes, layouts,
   metadata files, `globals.css`, fonts, static files and route contract
   tests). `apps/web/vendor` is third-party code outside the rules. Tests stay
   next to the code they exercise.
2. **Curated surfaces.** A feature exposes at most three curated files with
   named re-exports only: `public.ts` (client-safe types and pure functions),
   `ui.ts` (client-safe components) and `server.ts` (server loaders, read
   models, server components), plus its `"use server"` modules in
   `adapters/actions/`. `export *` and own logic in a surface are rejected.
   This explicitly replaces the barrel ban of 83 §6 for these files: a surface
   is the FMS curated entrypoint of a feature, not a re-export layer over a
   whole layer.
3. **Dependency matrix and the FMS deviation.** FMS has no `interface` role;
   `interface` maps to `adapters`. FMS lines 693-695 require adapters to reach
   sibling features through their own application core and composition. Here
   `interface` and `adapters/{server,actions,inbound-http}` import `public.ts`,
   `server.ts` and `adapters/actions/*` of other features (interface also
   `ui.ts`; a `"use client"` file never `server.ts`), `adapters/outbound-http`
   imports `public.ts`, and `domain` imports `public.ts` types only, each over
   an edge declared in the profile. Strict FMS would put ports on 414
   cross-feature file edges with one consumer each. The checker filters exactly
   these kernel `layer-direction` findings; every other one fails. Inside a
   feature, adapters do not import interface, interface reaches its own server
   adapters only through `server.ts`, and only interface and surfaces use the
   feature's own surfaces. The full matrix is plan §4.3.
4. **Replacement of 83 for `apps/web`.** 83 §2 C (drop splitting), §5 (drop for
   three files), §9 (moving `app/dashboard` into `src/features` out of scope)
   and the deferral of the full `ProviderChoiceStep` rework (79 §10) no longer
   apply to `apps/web`. The `max-lines` ceiling and the split pattern of 83 §6
   stay; its barrel ban is replaced by item 2.
5. **`src/server`.** Adapters, composition and read models move into
   `adapters/server` of their feature. Use cases and authorization that 83 and
   37 assign to `packages/features/*` stay in the web feature's `application/`
   as a recorded DDD gap; `packages/features/*` do not change. Owner: repository
   maintainers. Trigger: a second consumer of the same use case.
6. **Platform primitives.** `src/platform/database` (Prisma client),
   `src/platform/http-guards` (bounded request bodies) and
   `src/platform/read-timing` (analytics read timing) are module-level
   primitives under FMS universal feature ownership: each has several feature
   consumers and no product policy. They import no feature, composition or app
   code, and no client bundle reaches them. The private query scope is a
   client hook, so it lives in `workspace-access` (`interface/hooks`, published
   by its `ui.ts`) as the client half of private-read access. Trigger: a
   primitive gains product policy or keeps a single feature consumer.
7. **No `server-only` package.** It throws outside the `react-server`
   condition and would break the vitest and tsx runners that import server
   modules (112 tests in `src/server`, 61 in `app`, scripts and spikes). The
   checker follows the runtime imports of every `"use client"` file, cut at
   `"use server"` modules, and rejects reaching `adapters/server`,
   `adapters/inbound-http`, `server.ts` or `src/platform`; `next build` remains
   the second guard. Trigger: the runners resolve `react-server`, or a leak
   passes both guards.
8. **Sub-features only in `account-gateway`.** `limits`, `lifecycle` and
   `native` are FMS sub-features of `account-gateway`; every other feature is
   flat. Personal accounts are part of the parent: other features use them
   directly and they compose the whole subtree, so they are not a sub-feature.
9. **get-modular.** Web features use FMS dependency mechanism 1 (static import
   and a typed factory). No new get-modular modules are introduced in
   `apps/web`. Modules that already have a profile (`review-history`,
   `account-metadata`, `review-skills`) keep it; when a host adapter moves, the
   governed paths in that profile change in the same commit. Trigger: a real
   need for runtime provider selection.

## Enforcement

The [profile](../../apps/web/architecture/consumer-module-profile.json) pins FMS
v1.1 by digest and `@agent-teams/feature-module-standard` 0.4.8 (root
devDependency), declares features, sub-features, platform primitives, the
use-edge graph, the deviations with owner and review trigger, and the blocking
commands. `pnpm architecture:web` (part of `pnpm architecture:check`) runs
`scripts/web-feature-slices/check.ts`: the FMS kernel `checkFeatureModule` over
the repository oxc graph (type-only references count in the feature cycle
graph, not in load-time cycles) plus the Next.js extension above.

The profile sets the mode. `transition` (used while files moved) checks the
profile against `feature-map.json`, map coverage of every production file and
the `"use server"` invariants (async-only exports, no inline server actions,
exported names equal `use-server-exports.json`). `ratchet` (after phase 2) adds
all boundary rules against `web-boundaries.baseline.json`, keyed by rule,
source and target feature, which only shrinks. The production profile now
uses `strict`: every boundary error fails without reading a baseline file.
The baseline path remains in the profile for `ratchet` mode, which requires an
existing baseline. The baseline file is intentionally absent while production mode is
`strict`; before switching to `ratchet`, generate and review a baseline from the
current tree rather than adding an empty placeholder.

## Follow-ups and candidates

- `scripts/review-skills-tooling` still pins FMS 0.3.2 and Foundation 3.1.0 in
  its own install. Two FMS versions in one repository is a zoo; aligning it with
  the root pin is a separate step with its own verification.
- The Next.js extension (client closure, `"use server"` invariants, Next-only
  `app/`, client/server curated surfaces) is a candidate for one shared library
  next to the FMS kernel. It stays local until a second Next.js consumer adopts
  FMS.

## Consequences

New web code has one obvious place and one checked direction. Every new
production file needs an owner in `feature-map.json`, and a new feature edge is
a reviewed profile change. Cross-feature UI edges stay direct, which keeps the
code small but ties features through their surfaces; the declared graph keeps
those ties visible and acyclic.
