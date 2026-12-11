# Web sign-in modes

Each deployment runs exactly one sign-in mode. `authModeFor` in
`@reviewrouter/features-auth/auth-mode` decides it from the deployment's
configuration, and only the composition roots act on it:
`auth-deployment.ts` here and `apps/worker/src/worker-identity-deployment.ts`.

- `identity` (primary, hosted SaaS): any `IDENTITY_*` input from the shared
  Identity operator contract is set. The central adapter (`central-*.ts`) is
  loaded on demand and requires its complete, validated configuration; a
  partial set fails startup. There is no fallback to native.
- `native` (self-hosted): no Identity input is set. The native adapter
  (`native-composition.ts`, `auth-options.ts`, `auth-env.ts`) signs in with the
  deployment's own GitHub App OAuth and optional GitLab OAuth.

Both adapters implement the `WebAuthComposition` port in `composition.ts`.
Shared domain behavior (users, personal workspaces, memberships) lives in
`@reviewrouter/features-auth`. The adapters never import each other; ESLint
enforces this in `eslint.config.mjs`.

## Native adapter: supported for self-hosted

The native adapter is a supported mode for self-hosted deployments. It gets
bug and security fixes, and it is developed further when the change is small.
Larger sign-in capabilities go to the Identity mode first.
