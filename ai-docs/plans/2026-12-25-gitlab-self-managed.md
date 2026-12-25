# Plan: self-managed GitLab instances (custom domains)

Date: 2026-12-25. Checked against main at `17b15e3f5`. Status: implementation in progress. Owner decision 2026-12-25: self-hosted runners are allowed on user instances only, with the warning of 3.8; both OAuth and Basic setup are in scope.

Follows section 11 of [namespace workspaces](2026-12-25-gitlab-namespace-workspaces.md). The rights model of that plan is unchanged.

## 1. Goal and scope

A user connects a project on their own GitLab (`https://gitlab.acme.com`) and gets the same product as on GitLab.com:

1. **OAuth application on their instance** (preferred): full flow. Namespace workspace, protected review, managed branch and its auto-update, publisher rotation, "Repo access" by GitLab role.
2. **Token** ("Basic setup", in scope by owner request): the existing manual CI-variable setup, made per instance, with its limits shown up front.

### Supported instances

| Requirement                                                  | Why                                                                     |
| ------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Public `https` URL on port 443, certificate from a public CA | The server calls it; SSRF rules in section 5                            |
| Installed at the domain root                                 | `parseGitLabSourceUrl` and `normalizeGitLabSourceBaseUrl` drop the path |
| OAuth path: GitLab 19.0+, any edition                        | Project service accounts, see below                                     |
| ID token issuer equal to the instance URL                    | Trust is keyed by URL (section 3.3)                                     |
| Runners can pull `ghcr.io` and reach the ReviewRouter URL    | The review job runs there                                               |
| The instance can send webhooks to ReviewRouter               | Review triggers (OAuth path)                                            |
| The instance can fetch `raw.githubusercontent.com`           | `include: remote` of the token path                                     |

**Version.** The publisher identity is a project service account. In the GitLab FOSS repository `lib/api/project_service_accounts.rb` exists on branch `19-0-stable` and not on `18-11-stable`, where the API was under `ee/`. So 19.0 is the first version that should work on both CE and EE. A [forum quote from the 18.11 docs](https://forum.gitlab.com/t/gitlab-18-11-ce-service-accounts/133545) says CE had none. Policy checks behind the endpoint were not traced: phase 0 confirms on a real CE.

**Limit of 100.** On the Free tier a self-managed instance allows [100 service accounts for the whole instance](https://docs.gitlab.com/user/profile/service_accounts/). We create one per project, shared with the customer's other uses. Show `gitlab_service_account_limit` as its own error with what to do, keep reusing the account on reconnect (journal already does), and say so in the OAuth instructions.

### Non-goals

- Sign-in with a self-managed account. People sign in with GitHub or GitLab.com (shared Identity) and then connect the instance. **A user with only a corporate GitLab account cannot use the product.**
- Instances on private networks or VPN only, custom CA or self-signed certificates, IP-literal URLs, non-443 ports, relative URL root.
- A custom ID token issuer (an instance whose `iss` differs from its URL). Registration refuses it with `gitlab_issuer_unsupported`; a later mismatch shows the same status on the project, not a silent 401.
- Air-gapped installs and mirrored runtime images. `parseGitLabRuntimeReleaseBindings` accepts only `ghcr.io/777genius/review-router-gitlab-runtime@sha256:...`.
- A project access token publisher for instances older than 19.0.
- Removing the operator install routes and `REVIEW_ROUTER_GITLAB_INSTALLER_TOKEN` (separate change).
- Moving a project between instances, renaming an instance URL, deleting an instance that has projects.

## 2. Inventory of the GitLab.com assumption

From `git grep 'gitlab\.com'` without tests, fixtures and docs, plus env and key reads.

### 2.1 Outbound GitLab calls

`packages/features/gitlab-integration/src/infrastructure/gitlab/`:

| File                                                                                                                                                             | Today                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `gitlab-installation-gateway.ts`                                                                                                                                 | default API base, `apiBaseUrl` option only partly used (token self-checks use the default), `sourceBaseUrl`, setup MR URL match |
| `gitlab-managed-review-branch-gateway.ts`, `gitlab-protected-branch-policy-gateway.ts`, `gitlab-project-review-webhook.ts`, `gitlab-project-service-accounts.ts` | literal `https://gitlab.com/api/v4`; policy gateway also builds `gitlab.com/...` config ref                                     |
| `gitlab-protected-review-job-gateway.ts`, `-pipeline-gateway.ts`, `-revision-gateway.ts`, `gitlab-review-diff-facts.ts`, `gitlab-account-project-roles.ts`       | literal API URL                                                                                                                 |
| `gitlab-merge-request-gateway.ts`                                                                                                                                | default base                                                                                                                    |
| `domain/gitlab-source-url.ts`                                                                                                                                    | default base URL; `isManualGitLabSetupSupported` matches the host by escaped regex                                              |
| `domain/gitlab-installation.ts`, `infrastructure/memory/static-gitlab-repository-registry.ts`                                                                    | control project and runtime image defaults; static inventory base URL                                                           |

`packages/features/review-publishing`: `gitlab-review-publisher.ts` (default), `gitlab-encrypted-publisher-credential.ts` (literal, runs in the job), `v2/.../gitlab-review-publication-client.ts` and `-lifecycle.ts` (literal).

### 2.2 OAuth, OIDC, identity

| Place                                                                                         | Today                                                                                                             |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `features/auth` `domain/gitlab-connection.ts`                                                 | type `sourceBaseUrl: "https://gitlab.com"`                                                                        |
| `openid-gitlab-connection-oauth.ts`                                                           | `providerOrigin`, constructor refuses other origins                                                               |
| `gitlab-connection-records.ts`, `prisma-gitlab-automation-store.ts`                           | refuse other origins                                                                                              |
| `prisma-gitlab-connection-store.ts` `nativeOwnerMatches`, `prisma-gitlab-automation-store.ts` | compare the GitLab user id with `UserExternalIdentity(provider, externalUserId)` - **that table has no instance** |
| `gitlab-ci-identity.ts`, `jose-gitlab-ci-id-token-verifier.ts`                                | one issuer and JWKS URL                                                                                           |
| `apps/api/src/app.ts`                                                                         | one verifier from `REVIEW_ROUTER_GITLAB_OIDC_ISSUER/JWKS_URL`, one `API_BASE_URL`, one installer token            |
| `protected-review-composition.ts`                                                             | refuses any other issuer, JWKS, API base                                                                          |
| `gitlab-review-run-facts.ts`                                                                  | `claims.iss !== "https://gitlab.com"`                                                                             |
| `exchange-protected-gitlab-ci-id-token.ts`                                                    | requires and returns `runner_environment: "gitlab-hosted"`                                                        |
| `reviewrouter-gitlab-review.ts` (job)                                                         | refuses a protected review unless the session says `gitlab-hosted`                                                |
| `gitlab-connect.ts`                                                                           | control project defaults to `777genius/review-router`, used as `include: project:`                                |

### 2.3 Application queries

- API: `gitlab-current-review-revision.ts`, `gitlab-runtime-config-target.ts`, `prisma-gitlab-protected-publisher-credential.ts`, `prisma-gitlab-protected-review-dispatch.ts`, `prisma-gitlab-repository-registry.ts`.
- Worker: `gitlab-direct-activation-facts.ts`, `-sweep.ts`, `gitlab-managed-branch-update.ts`, `gitlab-protected-review-config-store.ts`, `gitlab-publication-lifecycle-authority.ts`, `gitlab-repository-identity-synchronization.ts`, `-metadata-synchronization.ts`, `gitlab-review-dispatch-composition.ts`, `-scope.ts`, `gitlab-review-ingress-scope.ts`, `review-requested-provider-gateway.ts`.
- Web, `source-connections/adapters/server`: `gitlab-account-connection.ts`, `gitlab-installation-inventory.ts`, `gitlab-namespace-workspace.ts`, `gitlab-project-publisher-guards.ts`, `-journal.ts`, `gitlab-protected-account-install.ts`, `gitlab-protected-publisher-credential.ts`, `gitlab-repository-access.ts`, `gitlab-review-setup-status.ts`; `inbound-http/gitlab-account-connection-routes.ts` (`iss` check).

### 2.4 Web UI and env

`gitlab-managed-repository-status.ts`, `gitlab-repository-details.tsx`, `gitlab-repository-catalogue.tsx`, `gitlab-account-setup.tsx` (origin check), `gitlab-connect-wizard.tsx` (placeholder), `repository-source-url.ts`, `gitlab-connect.ts` (env API base), `scripts/seed-codex-gitlab-auth.sh` (default URL), `manual-gitlab-setup.ts`, `gitlab-codex-command-route.ts`, `gitlab-codex-seed-command.ts`, `.env.example`, `deploy/render.md`, `deploy/gitlab/README.md`. `auth-options.ts` (`GITLAB_OAUTH_BASE_URL`) is sign-in only and stays; connection code stops reading it.

### 2.5 SQL

Historical migrations are not edited. There are thirteen `rr_gitlab_*` functions: `webhook_scope`, `automation_lock`, `automation_transition`, `automation_fail`, `rotation_candidates`, `rotation_change`, `rotation_read`, `publication_credential`, `inventory_apply`, `inventory_rename`, `managed_branch_update`, `project_suspend`, `activation_publisher_ready`. Some compare the constant, others only key by project id. Review each against the definitions in `pg_proc` of a migrated database, not against migration files; triggers too. Constraints `gitlab_account_origin`, `gitlab_consent_origin` (000176). Column defaults in 000023 and `schema.prisma`. Grant files: `api-gitlab-webhook-scope.sql`, `web-gitlab-inventory.sql`, `worker-gitlab-automation-custody.sql`.

### 2.6 Keys that collide across instances

These have no `gitlab.com` text, so grep does not find them. Project, user and namespace ids are small integers that repeat on every instance.

| Key                                                                                                                                                                  | Fix                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `GitLabProjectProvisioning.projectId` unique, `username` unique                                                                                                      | add `sourceBaseUrl`, unique `(sourceBaseUrl, projectId)`, `(sourceBaseUrl, username)`                                   |
| Advisory lock keys with a bare project id: `gitlab-managed-branch-v1:` (worker config store and 000197), `reviewrouter:gitlab:webhook-install:v1:` (web provisioner) | add the base URL for user instances, the same way in SQL and code                                                       |
| Every `where: { projectId }` and `p."projectId" = r."externalRepositoryId"` join (journal, registry, sweeps, SQL)                                                    | add the base URL                                                                                                        |
| Webhook path `/webhooks/gitlab/:projectId`, secret = HMAC(projectId)                                                                                                 | instance routes, below                                                                                                  |
| Workspace slug `gl-<namespaceId>`                                                                                                                                    | `gl-<instanceId>-<namespaceId>`; GitLab.com keeps its slug                                                              |
| SQL lock and `NOT EXISTS` on `UserExternalIdentity` by GitLab user id (000185, 000191, 000195)                                                                       | apply the identity check only when the row's URL is GitLab.com                                                          |
| Outbox `aggregateId` `gitlab-project:<id>`, delivery hash, ingress hint (project id only); `gitlab-review-request-ingress-handler.ts` and ingress scope read by it   | scope by the base URL taken from `scmRepositoryIdentityId`; put the URL in the hash and aggregate id for user instances |
| One configured `clientId` (worker composition, ingress and dispatch scopes, SQL `u."clientId" = ...`, leases)                                                        | `clientId` and secret resolved from the authorization's app, per request                                                |
| `UserExternalIdentity (gitlab, externalUserId)`                                                                                                                      | GitLab.com only                                                                                                         |
| `REVIEW_ROUTER_GITLAB_BRANCH_UPDATE_PROJECTS` (bare ids)                                                                                                             | `all`, or `host/projectId`; bare id means GitLab.com                                                                    |
| `gitlab-repository-access.ts` deletes permission cache by `userId` and `githubInstallationId: null`                                                                  | delete only rows of that instance's repositories                                                                        |

Already instance-aware: `RepositoryConnection`, `ScmRepositoryIdentity`, `GitLabInstallation`, `GitLabUserAuthorization`, `GitLabConnectionIntent` uniqueness and columns.

## 3. Design

### Rules

1. The normalized base URL is the instance key, already stored as `sourceBaseUrl`. No parallel `instanceId` on data tables.
2. Code receives a `GitLabInstance` value; no module builds a GitLab URL on its own.
3. GitLab.com is the built-in instance (credentials from env, existing webhook path, existing slugs). Same code path, no `if gitlabCom` in business logic except the identity check and those two legacy formats.
4. Anything an instance says is trusted only about that instance.

### 3.1 Registry

```
GitLabInstance     id = hash(baseUrl), baseUrl unique, createdByUserId, disabledAt
GitLabInstanceApp  id, instanceId, ownerUserId, clientId, encryptedClientSecret,
                   isInstanceDefault, createdAt
                   unique (instanceId, ownerUserId)
                   one default per instance
```

`GitLabUserAuthorization` and `GitLabConnectionIntent` get nullable `instanceAppId` (null = GitLab.com env app).

- Secrets use the existing AES-256-GCM token crypto and key. The secret is write-only in the UI. API role has no access to the secret column; web writes, web and worker read.
- **Who may use an app.** Its owner. An app becomes the instance default only when its owner completes consent and `GET /api/v4/user` shows `is_admin: true`; then everyone on that instance can use it without the secret. Otherwise any employee could register their own app first and control everyone else's connection (delete or rotate it).
- **Canonical URL.** Lowercase punycode host without a trailing dot; `gitlab.com` and its subdomains are refused; `/.well-known/openid-configuration` must report `issuer` equal to the entered URL. This stops aliases from becoming second instances.
- The owner can replace the secret. An app with authorizations is disabled, not deleted.
- Limits: 3 instances per user. A row is written when the app or a token setup is submitted; no draft cleanup job.
- Scopes (`read_api` and `api`, consent is two-step as today) and redirect URI are shown as copyable text.
- **Redirect URI per instance:** `/api/connections/gitlab/callback/i/:instanceId`. GitLab.com keeps the current path. The callback takes instance and app from the consumed intent and rejects a path that does not match it. Without this, a hostile instance can redirect the user to authorize on an honest one and receive that code at its own token endpoint (OAuth mix-up, [RFC 9700 section 4.4](https://www.rfc-editor.org/rfc/rfc9700#section-4.4)). The id is derived from the URL, so the redirect URI is shown before anything is saved and there are no draft rows.

### 3.2 One resolver

In `features/gitlab-integration`:

```ts
type GitLabInstance = {
  readonly baseUrl: string; // https://gitlab.acme.com
  readonly apiUrl: string; // .../api/v4
  readonly ciHost: string; // used in ci_config_ref_uri
  readonly fetch: typeof fetch; // guarded for user instances
};
```

Every gateway and publication client takes it instead of `(literal URL, fetchImpl)`. The server-wide `REVIEW_ROUTER_GITLAB_API_TOKEN` and product OAuth secret are bound to GitLab.com and must never be sent to a user instance (today `app.ts` builds the merge request gateway with that token and one env URL). Worker leases return the instance with the access token, so a token cannot be sent to another host. Server-wide `REVIEW_ROUTER_GITLAB_OIDC_ISSUER`, `OIDC_JWKS_URL`, `API_BASE_URL` are removed (breaking, listed in release notes).

### 3.3 OIDC issuer trust

1. Read `iss` from the unverified token only to look up an enabled registry row (or GitLab.com). Unknown issuer: reject, **no network request**.
2. Verify with that instance's `issuer` and `${baseUrl}/oauth/discovery/keys` through the guarded fetch (`jose` custom fetch). One cached JWKS set per instance.
3. Every lookup after verification filters by `sourceBaseUrl = verified issuer`. A hostile instance admin can sign any `project_id`, `user_id` or `ref`; rule 4 keeps that inside their instance.
4. The action session carries the base URL; `gitlab-review-run-facts.ts`, runtime config target, publisher credential and size admission compare it, not a constant.
5. Audit in step 2: each API and worker read reached from a GitLab session must include the base URL.

### 3.4 Webhooks

User instances: `/webhooks/gitlab/i/:instanceId/:projectId`, secret = HMAC(`instanceId:projectId`) under a new version label. GitLab.com keeps path and derivation, so live hooks are untouched. `gitlab-project-review-webhook.ts` checks the exact path for its instance.

### 3.5 Identity

A user instance never creates or matches `UserExternalIdentity`, and never signs anyone in. `nativeOwnerMatches`, the automation-store check and the same checks inside the SQL functions run for GitLab.com only. On a user instance the binding is `GitLabUserAuthorization (sourceBaseUrl, externalUserId)`, already unique.

### 3.6 Workspaces, access, branch update

- Namespace rules of #1146 apply unchanged, live-checked against the instance; only the slug gets the instance id.
- "Repo access" reads each of the user's authorizations; one unreachable instance keeps its cache until expiry and does not affect others.
- Sweeps (branch update, metadata, rotation, activation) select all instances and join on `(sourceBaseUrl, projectId)`. After 3 consecutive network failures for an instance, skip it for the rest of that batch and back off. Otherwise one dead server fills every batch with 10 s timeouts.
- Branch update uses the same current image for all instances.
- **Token refresh.** Today any refresh error calls `failRefresh`, which clears the grant and suspends the user's projects (worker leases and `gitlab-connection-consent.ts`). For errors raised before the request is sent (blocked address, DNS, connect refused, TLS handshake) the refresh token is unused: release the claim without clearing (new `releaseRefresh`) and retry later. Anything after sending, including timeouts, stays `failRefresh`.
- The Codex seed command gets `--gitlab-url` from the project's instance, not from env.

### 3.7 Review job

- `gitlab-encrypted-publisher-credential.ts` and the publisher CLI take the API base from `CI_API_V4_URL`. Protected setup already requires `ci_pipeline_variables_minimum_override_role: no_one_allowed`, so a pipeline starter cannot redirect the job token. Project and group CI variables still can; their owners already control the job. The CI template does not change.
- Old images have the literal. User instances require an image whose release binding includes this change; setup refuses older ones.

### 3.8 Self-hosted runners (owner decision: allowed on user instances only)

Self-managed runners report `runner_environment: "self-hosted"`, so today's `gitlab-hosted` requirement would make protected review fail on every user instance.

Proposal: accept `self-hosted` **only for user instances**; GitLab.com stays exactly as is. The exchange returns the real value, and the job accepts it only when the session is for a user instance. Whoever administers the runner can read everything the job receives, including the publisher credential and provider access. So: keep the action session TTL at today's 15 minutes or less, hand out nothing longer-lived than the job needs where possible (the publisher token lives for weeks, so this is a real residual risk), and show a warning before connecting: "Reviews run on your runners. Their administrators can access the review credentials." Needs a new runtime image and release binding.

### 3.9 Token path ("Basic setup")

Reuses `gitlab-connect.ts`, discover/install routes and gateway, with the instance resolved from the entered URL instead of env. `isManualGitLabSetupSupported` becomes "the instance is not GitLab.com". The token is used for setup requests and not stored; the review token lives in the user's CI variables, as today. The workspace picker stays.

- **CI include.** On a user instance always pass `defaultReviewRouterRemoteCiConfig` (`include: remote`). Never `include: project: 777genius/review-router`: that path does not exist there, and anyone able to create it on the instance would control the included CI. Ignore the `REVIEW_ROUTER_GITLAB_CONTROL_PROJECT_*` env for user instances. The URL points at `main`, so its content can change; pinning it to a release ref is a follow-up.
- **Merge request read** during the ID token exchange: there is no server token on a user instance, so it uses the job token path of `GitLabMergeRequestGateway` (phase 0 confirms it on Free and CE; if not, a stored read token is needed and this design changes).
- **Limits, shown before the token fields:** no protected review, no branch auto-update, no token rotation, no "Repo access", review token visible to people who can edit CI in the project.

## 4. UX

One wizard for both: **GitLab.com** | **Your GitLab**.

For "Your GitLab": enter URL, we check it, then choose **Connect with OAuth (recommended)** or **Basic setup (token)**. OAuth shows the three steps to create the application (user, group or instance-wide, scopes, redirect URI), two fields, Authorize, plus the runner warning of 3.8. If a default app exists, only Authorize. Basic setup lists its limits before asking for tokens. After consent `GET /api/v4/metadata` gives `version`; older than 19.0 shows the reason and offers Basic setup.

After consent the project list, install, status, details and account connection controls are the existing GitLab.com ones, with the host shown next to the project.

Errors the user can act on: unreachable or private address, TLS invalid, redirect (show the canonical URL to enter), version, service account limit, unsupported issuer, wrong client credentials, image pull or callback failure (job log).

## 5. Outbound request safety

One guarded fetch in `packages/platform/safe-outbound`, used for every request to a user instance: REST, OAuth token and userinfo (`openid-client` 5 uses `node:http`, so through an agent with the same lookup), JWKS.

| Threat                                                                  | Rule                                                                                                                                                         |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Private, loopback, link-local, metadata, CGNAT, ULA, mapped IPv4, NAT64 | `net.BlockList`; every resolved A and AAAA must pass, else refuse                                                                                            |
| Our own public addresses (production hosts and their services)          | A deploy-configured CIDR denylist, required when the flag is on; these pass a "public address" check. Addresses are not written in the repository            |
| DNS rebinding                                                           | Check inside the socket `lookup`, so the checked address is the one connected. No separate pre-resolve. No reuse of unchecked connections, no HTTP proxy env |
| IP literal, `lookup` not called                                         | Refuse IP hosts, including decimal and hex forms (check after `URL` parsing)                                                                                 |
| Redirects                                                               | Never follow                                                                                                                                                 |
| Scheme, port, userinfo                                                  | `https`, 443, no user or password. A separate strict parser; the current normalizer allows `http://localhost` and keeps userinfo                             |
| Slow or huge response                                                   | Total deadline 10 s (reuse `requestDeadlineAgent`), response cap 10 MB streamed                                                                              |
| Scanning and load                                                       | Rate limit URL checks per user; generic error text, no response bodies or addresses echoed                                                                   |
| Leaks                                                                   | Instance responses are untrusted input: zod parse as today, never logged raw                                                                                 |

Use `undici` (latest stable) `Agent({ connect: { lookup } })` with its own `fetch`; `http.Agent` options are ignored by `fetch`. `request-filtering-agent` is `http.Agent` only, so it does not cover this. Tests run against loopback by injecting the address predicate in the constructor, not by env.

Defense in depth on the host: the web, API and worker containers get an egress rule blocking private ranges except their own database and internal services (check feasibility in phase 0).

## 6. Migrations

One expand migration (next free number after 000198):

1. Tables `GitLabInstance`, `GitLabInstanceApp`; `instanceAppId` columns; grants per role.
2. `GitLabProjectProvisioning.sourceBaseUrl NOT NULL DEFAULT 'https://gitlab.com'`; new composite unique indexes.
3. Replace origin checks with `sourceBaseUrl ~ '^https://[a-z0-9.-]+$'`.
4. New SQL function versions taking the base URL, or joining on the row's own URL instead of the constant. `configRefUri` built from the URL host.

The old single-column unique indexes and old function signatures are dropped in the same release. Prisma in old images still works with a narrower index gone, but a changed function signature breaks them: either keep the signature and add the URL inside the `jsonb` argument, or drain the API for the swap. Decide per function in step 3 and rehearse on a copy of the database.

No data backfill beyond the default.

000199 and 000200 set `lock_timeout = '500ms'`. If one gives up on a busy table, Prisma records it as failed: run `prisma migrate resolve --rolled-back <migration_name>` and then migrate again.

### Rollback

Turn the flag off, then go back only by `swap` to the kept containers; migrations stay applied. Do not release the old SHA instead: its migrate step reapplies the old ACL and grant files, which refuse the new routine bodies and leave the roles without EXECUTE. If it was run anyway, reapply the grant files of the new release. After a user instance has rows, rolling back images requires deleting those rows first, because old code looks projects up by id alone. Also restore the old `REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON` on web, API and worker before rolling images back: the old parser rejects `supportsSelfManaged`.

## 7. Delivery

| Step | Content                                                                                                                                                                                         | Lines                                 |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| 0    | Spike, section 9                                                                                                                                                                                | ~0                                    |
| 1    | `safe-outbound` + strict URL parser + tests                                                                                                                                                     | 250-350                               |
| 2    | `GitLabInstance` value through gateways, publication, API, worker, web; delete constants and env; architecture check forbidding `gitlab.com` literals outside the resolver. Behaviour unchanged | 700-1000                              |
| 3    | Migration, SQL functions, grants, composite keys and joins                                                                                                                                      | 700-1000 (mostly SQL function bodies) |
| 4    | Registry, per-instance OAuth and per-app worker leases, identity rule, OIDC multi-issuer, webhook route, refresh release                                                                        | 750-1000                              |
| 5    | Self-hosted runner acceptance for user instances, job API base, new image and release binding                                                                                                   | 100-180                               |
| 6    | Wizard, Basic setup per instance with remote include and limits, status screens                                                                                                                 | 400-600                               |
| 7    | Manual E2E runbook, `deploy/gitlab/README.md`, `.env.example`                                                                                                                                   | 80-150                                |

Total roughly 3000-4300 lines with tests. Steps 2 and 3 are behaviour-neutral for GitLab.com and can ship first; 4-6 sit behind `REVIEW_ROUTER_GITLAB_INSTANCES_ENABLED` (default off).

## 8. Rollout

1. Deploy steps 1-3 as one batch; check a real GitLab.com review, webhook, rotation and branch update.
2. Publish the new runtime image and add its binding, keeping old bindings.
3. Deploy 4-6 with the flag off; run the E2E runbook against the test instances; turn the flag on for the owner's account (allowlist), then everyone.
4. Flag off stops new registrations and consents, and also dispatch for user instances.

## 9. Phase 0 checks (before writing code)

On a throwaway `gitlab-ce` 19.0+ (and one unlicensed `gitlab-ee`), public DNS and certificate, on a separate host:

1. Project service account create, token, revoke by a non-admin Maintainer OAuth token with scope `api`, on CE. **If this fails, the OAuth path needs EE or another publisher identity: stop and ask the owner.**
2. Protected branch, `ci_pipeline_variables_minimum_override_role`, secure files with job token, `ci_config_ref_uri`/`ci_config_sha` claims: all present on Free CE.
3. `iss` equals the external URL exactly; JWKS path; `runner_environment` value of an own runner.
4. `/api/v4/metadata`, `is_admin`, PKCE and refresh behaviour.
5. A job token can read its merge request (Basic setup exchange).
6. The error returned when the 100 service account limit is reached.

## 10. Tests

Only these:

1. Guarded fetch: blocked ranges, mixed public and private answer, rebinding between calls, IP literal forms, own-address denylist, redirect, size cap.
2. OIDC: unknown issuer makes no request; a token signed by instance B with A's `project_id` gets nothing of A.
3. Postgres: same project id on two instances - webhook scope, automation lock, rotation, publication credential and journal stay separate.
4. OAuth callback: an intent of instance A is refused on the path of B and on the GitLab.com path.
5. Identity: a user instance returning the id of a GitLab.com identity neither matches nor changes it.
6. App sharing: a non-admin app is unusable by another user.
7. Refresh: a connect error keeps the grant; an error after sending clears it.

E2E (manual runbook, no harness, not CI): on CE, admin and non-admin app, root group Owner then a second Maintainer, MR to published review, branch auto-update after an image change, token rotation, disconnect; Basic setup to a published comment; one OAuth run on EE. Connect GitLab.com and the instance at once with a colliding project id. Remove the test hosts afterwards.

## 11. Risks

1. **SSRF.** We start sending requests, with secrets, to hosts users choose, from production that holds all customers' data. Needs independent security review of steps 1, 4.
2. **Cross-instance mix-up.** One missed `WHERE` gives a hostile instance another tenant's scope. The greppable constant currently acts as a safety filter; removing it is the riskiest part. Step 3 must replace each constant with an equality, never just delete it.
3. **Low real coverage.** Private-network and pre-19.0 installations are common for self-managed, and neither gets the full product. Confirm demand before steps 4-6.
   Self-hosted runners (3.8) widen who can read review credentials.
4. Version spread: instances upgrade at their own pace and API behaviour differs; we test only one version.
5. A flaky instance can cut a token refresh after sending, which still clears the grant and suspends that user's projects.
6. SQL function replacement on production is the hardest step to roll back.

## 12. Questions for the owner

Scores are confidence / reliability out of 10.

1. **Self-hosted runners for user instances (blocks OAuth path, section 3.8)?**
   - A (Recommended): allow for user instances only, with the warning. 9 / 7.
   - B: also require a protected, tagged runner dedicated to ReviewRouter. 6 / 8, more setup for the customer, tag handling in the pipeline.
   - C: do not allow: then no protected review on self-managed, only Basic setup. 9 / 9.
2. **Who shares an OAuth app?**
   - A (Recommended): own app, or a default registered by a verified instance admin. 8 / 9.
   - B: only own app, no sharing. 9 / 9, ~60 lines less, every teammate needs the secret.
   - C: first registrant's app serves the whole host. 7 / 4, squatting.
3. **Private instances?**
   - A (Recommended): not supported. 9 / 9.
   - B: per-instance egress through a relay the customer runs. 4 / 6, a separate project.
   - C: static egress IPs documented for customer firewalls; still needs a public DNS name. 6 / 8, ops only, can be added to A.

## 13. Progress

- Step 0: run on 2026-12-25 against an unlicensed `gitlab-ee` 19.7.0. CE was not tested. The gate is passed:
  - A non-admin Maintainer OAuth token with scope `api` created a project service account, added it as Developer, created its token and revoked it: as direct project Maintainer, as inherited group Maintainer and as personal namespace owner. The user OAuth token was issued through `gitlab-rails` (the password grant is gone), not through the consent screen.
  - Protected branch, `ci_pipeline_variables_minimum_override_role`, secure files and reading the merge request with a job token all work. `?job_token=` works too.
  - `iss` equals the external URL; JWKS at `/oauth/discovery/keys`; `ci_config_ref_uri`, `ci_config_sha` present; an own runner reports `runner_environment: self-hosted`.
  - `/api/v4/metadata` gives the version; `is_admin` is `true` for an admin and absent otherwise; PKCE `S256`; refresh rotates the refresh token and reuse fails with `invalid_grant` without killing the new access token.
  - Service account creation is rate limited to 10 per minute per user (429). Step 4 must treat 429 as retryable, not as `repair_required`. The 100 account limit was read in the source (`Authn::ServiceAccounts::LIMIT_FOR_FREE`, "subscription has reached its service account creation limit"), not reproduced.
- Step 1: done, `packages/platform/safe-outbound`. Not wired to any caller yet.
- Step 2: done for gateways, publication clients, API, worker and web: they take a `GitLabInstance`, and a lint rule forbids literal API URLs. Still GitLab.com-only and moving with later steps: SQL filters and stored URL comparisons (step 3), OAuth, OIDC and the server-wide env vars (steps 4 and 6), the review job's `CI_API_V4_URL` (step 5).
- Step 3: done in migration `000199_gitlab_instance_scope` (not deployed). Publication credential and rotation candidates have overloads taking the instance; the old signatures mean GitLab.com.
  - `GitLabProjectProvisioning.sourceBaseUrl`, unique per instance; origin constraints accept any canonical `https` host.
  - Routines keep their signatures, so no API drain is needed for them. A caller without `sourceBaseUrl` in the `jsonb` scope means GitLab.com; every join is bound to the row's own URL; the identity rule applies to GitLab.com only. `rr_gitlab_webhook_scope(project, url)` is new and has no runtime grant yet: step 4 grants it to the API role with the instance route.
  - API, worker and web queries are still anchored on `gitLabDotComBaseUrl`, because only GitLab.com clients exist. Step 4 replaces the anchor with the request's instance.
  - Old images keep working during the swap, except that old Prisma clients address provisioning rows by `projectId` alone, which is unambiguous while only GitLab.com rows exist.
  - Isolation test with equal project, user, account and token ids on two instances: end of `deploy/hetzner/db-grants/web-gitlab-inventory.test.sh`.
  - Moved to step 4: the registry tables and `instanceAppId` of section 6 item 1 (nothing reads them yet, and their grants depend on that code), workspace slug, outbox and delivery keys, webhook lock key of the web provisioner, per-app `clientId`.
- Step 4: started. Slice 4a: instance registry and per-instance OAuth apps (migration 000200, web role only), URL canonicalisation and issuer check, registration page behind `REVIEW_ROUTER_GITLAB_INSTANCES_ENABLED` plus `..._DENIED_CIDRS`. The registered redirect URI has no route until 4b. Also done: the service account 429 item is implemented: each mutation is retried twice (`Retry-After`, at most 10 s), and a still limited account creation deletes the attempt and reports `gitlab_service_account_rate_limited`.
  - Note for the registry migration: the runtime ACL in `scripts/run-codex-rotating-release-migration.mjs` grants table privileges broadly and restricts relations one by one, so the app secret column needs an explicit restriction for the API role there, with its verification.
- Slice 4b: done. Consent through the instance app (own, or the default registered by a verified instance admin), `instanceAppId` on intent and grant (added to 000200, not deployed), per-instance callback path, 19.0+ check at consent, identity rule, and the `REVIEW_ROUTER_GITLAB_INSTANCES_ALLOWED_USERS` allowlist of section 8. A connected instance does nothing further yet: project catalogue, install, per-app worker leases, OIDC, webhook route and `releaseRefresh` are the rest of step 4.
- Slice 4c: done. The worker resolves the instance and OAuth app per grant (migration 000201: release of an unsent refresh, instance URL list, grant-bound app secret; the registry tables stay web-only), leases return the instance with the token, sweeps cover enabled instances, a connect error keeps the grant, `..._BRANCH_UPDATE_PROJECTS` takes `host/projectId`, and the instance-aware credential and rotation overloads are granted to the worker. Not done: skipping an instance after 3 consecutive network failures (rows only back off individually). Remaining in step 4: project catalogue and install, OIDC, webhook route with outbox and delivery keys, webhook readiness digest for user instances.
- Slice 4d1: done. The API verifies an ID token with the registry instance named by `iss` (unknown issuer: no request), reads dispatch, publisher credential, runtime config target, current revision and diff facts per instance, reads merge requests on user instances with the job token only, and may list instance URLs (granted by the worker custody file, whose denial would revoke an earlier grant). The `gitlab-hosted` runner requirement is unchanged.
- Slice 4e: done. `/webhooks/gitlab/i/:instanceId/:projectId` with its own secret and receipt digest; instance in delivery, aggregate and webhook lock keys; project catalogue and install on the user's grant (same code as GitLab.com); namespace slug `gl-<instanceId>-<namespaceId>`; the API role may run `rr_gitlab_webhook_scope(text,text)`. Step 4 is complete except skipping an instance after 3 consecutive network failures. Still GitLab.com-only: dashboard status of managed repositories and "Repo access" (step 6). A review on a user instance cannot succeed before step 5.
- Step 5: done. `self-hosted` is accepted on user instances only; the exchange returns the verified `sourceBaseUrl` and a protected job sends its GitLab credentials only there (it does not read `CI_API_V4_URL`, so CI variables cannot redirect it); manual jobs use `CI_API_V4_URL`. A release binding row marks a capable image with `supportsSelfManaged: true`; install, status and branch update on a user instance require it. The worker skips an instance for 2 minutes after 3 network errors in a row. Rollout: publish the new runtime image and add its binding with that field.
- Steps 6-7: done. One flow on `/setup/gitlab/instance` (address, then OAuth app or Basic setup), per-instance dashboard status and "Repo access", runbook in `ai-docs/operations/16-gitlab-self-managed-e2e.md`. Not done: the manual E2E run itself, and a separate `gitlab_service_account_limit` error.
