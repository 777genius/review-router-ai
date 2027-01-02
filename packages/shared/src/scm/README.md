# SCM provider contract

Every SCM provider is described by one `ScmProviderPort` descriptor
(`provider-port.ts`). Cross-provider code reads provider facts through the port
and its capabilities (`scmProviderCapabilities`) instead of comparing provider
strings.

## Where things live

- `provider-port.ts` — the `ScmProviderPort` contract, capability type and
  structural `isScmProviderPort` guard.
- `provider-guards.ts` — capability lookup (`scmProviderCapability`) and the
  display label helper used by feature code.
- `packages/features/github-installations` exports `githubProviderPort`.
- `packages/features/gitlab-integration` exports `gitlabProviderPort`.
- `apps/{web,api,worker}/src/.../scm-provider-registry.ts` expose
  `getScmProviderPort` / `listScmProviderPorts` over those descriptors.

## Adding a provider

1. Implement a new descriptor inside the provider's feature package. It must
   provide `provider`, `label`, `capabilities`, `repository`, `installation`,
   `review`, `publishing` and `links` (including `links.blobUrl`).
2. Extend `scmProviderCapabilities` only with capabilities that callers
   genuinely branch on.
3. Register the descriptor in the app registries.
4. Add a contract test using `isScmProviderPort` and golden tests for the new
   provider's labels and links.

`scripts/check-scm-provider-boundaries.mjs` (part of `architecture:check`)
fails on provider string comparisons outside the shared contract, the
registries and a small allowlist of persistence adapters.
