# Plan: self-managed GitLab instances (custom domains)

Date: 2026-12-25. Checked against main at `17b15e3f5`. Status: proposed, no code changes.

Follows section 11 of [namespace workspaces](2026-12-25-gitlab-namespace-workspaces.md). The rights model of that plan is unchanged.

## 1. Goal and scope

A user connects a project on their own GitLab (`https://gitlab.acme.com`) and gets the same product as on GitLab.com:

1. **OAuth application on their instance** (preferred): full flow. Namespace workspace, protected review, managed branch and its auto-update, publisher rotation, "Repo access" by GitLab role.
2. **Token**: the existing manual CI-variable setup, made per instance.

### Supported instances

| Requirement                                                               | Why                                                                     |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Public `https` URL on port 443, certificate from a public CA              | The server calls it; SSRF rules in section 5                            |
| Installed at the domain root                                              | `parseGitLabSourceUrl` and `normalizeGitLabSourceBaseUrl` drop the path |
| OAuth path: GitLab 18.11+, Enterprise Edition package (no license needed) | See below                                                               |
| Runners can pull `ghcr.io` and reach the ReviewRouter URL                 | The review job runs there                                               |
| The instance can send webhooks to ReviewRouter                            | Review triggers                                                         |

**The CE limit.** The publisher identity is a project service account. Its API became [generally available in 18.11](https://docs.gitlab.com/api/service_accounts/) on "Free, Premium, and Ultimate". A [forum answer quoting the docs](https://forum.gitlab.com/t/gitlab-18-11-ce-service-accounts/133545) says: "For GitLab Self-Managed Community Edition (CE), you cannot create service accounts." In the GitLab repository the API file is under `ee/` (`ee/lib/api/project_service_accounts.rb`, branch `18-11-stable-ee`). So on the `gitlab-ce` package the OAuth path cannot work today; only the token path can. Whether an unlicensed `gitlab-ee` really allows it is phase 0.

### Non-goals

- Sign-in with a self-managed account. People sign in with GitHub or GitLab.com (shared Identity) and then connect the instance. **A user with only a corporate GitLab account cannot use the product.**
- Instances on private networks or VPN only, custom CA or self-signed certificates, IP-literal URLs, non-443 ports, relative URL root.
- Air-gapped installs and mirrored runtime images. `parseGitLabRuntimeReleaseBindings` accepts only `ghcr.io/777genius/review-router-gitlab-runtime@sha256:...`.
- A project access token publisher for CE (question 1).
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

### 2.3 Application queries

- API: `gitlab-current-review-revision.ts`, `gitlab-runtime-config-target.ts`, `prisma-gitlab-protected-publisher-credential.ts`, `prisma-gitlab-protected-review-dispatch.ts`, `prisma-gitlab-repository-registry.ts`.
- Worker: `gitlab-direct-activation-facts.ts`, `-sweep.ts`, `gitlab-managed-branch-update.ts`, `gitlab-protected-review-config-store.ts`, `gitlab-publication-lifecycle-authority.ts`, `gitlab-repository-identity-synchronization.ts`, `-metadata-synchronization.ts`, `gitlab-review-dispatch-composition.ts`, `-scope.ts`, `gitlab-review-ingress-scope.ts`, `review-requested-provider-gateway.ts`.
- Web, `source-connections/adapters/server`: `gitlab-account-connection.ts`, `gitlab-installation-inventory.ts`, `gitlab-namespace-workspace.ts`, `gitlab-project-publisher-guards.ts`, `-journal.ts`, `gitlab-protected-account-install.ts`, `gitlab-protected-publisher-credential.ts`, `gitlab-repository-access.ts`, `gitlab-review-setup-status.ts`; `inbound-http/gitlab-account-connection-routes.ts` (`iss` check).

### 2.4 Web UI and env

`gitlab-managed-repository-status.ts`, `gitlab-repository-details.tsx`, `gitlab-repository-catalogue.tsx`, `gitlab-account-setup.tsx` (origin check), `gitlab-connect-wizard.tsx` (placeholder), `repository-source-url.ts`, `gitlab-connect.ts` (env API base), `manual-gitlab-setup.ts`, `gitlab-codex-command-route.ts`, `gitlab-codex-seed-command.ts`, `.env.example`, `deploy/render.md`, `deploy/gitlab/README.md`. `auth-options.ts` (`GITLAB_OAUTH_BASE_URL`) is sign-in only and stays; connection code stops reading it.

### 2.5 SQL

Historical migrations are not edited. There are thirteen `rr_gitlab_*` functions: `webhook_scope`, `automation_lock`, `automation_transition`, `automation_fail`, `rotation_candidates`, `rotation_change`, `rotation_read`, `publication_credential`, `inventory_apply`, `inventory_rename`, `managed_branch_update`, `project_suspend`, `activation_publisher_ready`. Some compare the constant, others only key by project id. Review each against the definitions in `pg_proc` of a migrated database, not against migration files; triggers too. Constraints `gitlab_account_origin`, `gitlab_consent_origin` (000176). Column defaults in 000023 and `schema.prisma`. Grant files: `api-gitlab-webhook-scope.sql`, `web-gitlab-inventory.sql`, `worker-gitlab-automation-custody.sql`.

### 2.6 Keys that collide across instances

These have no `gitlab.com` text, so grep does not find them. Project, user and namespace ids are small integers that repeat on every instance.

| Key                                                                                                                                                                | Fix                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| `GitLabProjectProvisioning.projectId` unique, `username` unique                                                                                                    | add `sourceBaseUrl`, unique `(sourceBaseUrl, projectId)`, `(sourceBaseUrl, username)`                                   |
| Every `where: { projectId }` and `p."projectId" = r."externalRepositoryId"` join (journal, registry, sweeps, SQL)                                                  | add the base URL                                                                                                        |
| Webhook path `/webhooks/gitlab/:projectId`, secret = HMAC(projectId)                                                                                               | instance routes, below                                                                                                  |
| Workspace slug `gl-<namespaceId>`                                                                                                                                  | `gl-<instanceId>-<namespaceId>`; GitLab.com keeps its slug                                                              |
| Outbox `aggregateId` `gitlab-project:<id>`, delivery hash, ingress hint (project id only); `gitlab-review-request-ingress-handler.ts` and ingress scope read by it | scope by the base URL taken from `scmRepositoryIdentityId`; put the URL in the hash and aggregate id for user instances |
| One configured `clientId` (worker composition, ingress and dispatch scopes, SQL `u."clientId" = ...`, leases)                                                      | `clientId` and secret resolved from the authorization's app, per request                                                |
| `UserExternalIdentity (gitlab, externalUserId)`                                                                                                                    | GitLab.com only                                                                                                         |
| `REVIEW_ROUTER_GITLAB_BRANCH_UPDATE_PROJECTS` (bare ids)                                                                                                           | `all`, or `host/projectId`; bare id means GitLab.com                                                                    |
| `gitlab-repository-access.ts` deletes permission cache by `userId` and `githubInstallationId: null`                                                                | delete only rows of that instance's repositories                                                                        |

Already instance-aware: `RepositoryConnection`, `ScmRepositoryIdentity`, `GitLabInstallation`, `GitLabUserAuthorization`, `GitLabConnectionIntent` uniqueness and columns.

## 3. Design

### Rules

1. The normalized base URL is the instance key, already stored as `sourceBaseUrl`. No parallel `instanceId` on data tables.
2. Code receives a `GitLabInstance` value; no module builds a GitLab URL on its own.
3. GitLab.com is the built-in instance (credentials from env, existing webhook path, existing slugs). Same code path, no `if gitlabCom` in business logic except the identity check and those two legacy formats.
4. Anything an instance says is trusted only about that instance.

### 3.1 Registry

```
GitLabInstance     id (short random), baseUrl unique, createdByUserId, disabledAt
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
- Limits: 3 instances per user. An instance with no connected project and no successful consent after 24 hours is removed.
- Scopes (`read_api` and `api`, consent is two-step as today) and redirect URI are shown as copyable text.
- **Redirect URI per instance:** `/api/connections/gitlab/callback/i/:instanceId`. GitLab.com keeps the current path. The callback takes instance and app from the consumed intent and rejects a path that does not match it. Without this, a hostile instance can redirect the user to authorize on an honest one and receive that code at its own token endpoint (OAuth mix-up, [RFC 9700 section 4.4](https://www.rfc-editor.org/rfc/rfc9700#section-4.4)). The instance id is created when the URL is accepted, before the app fields are filled in.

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

A user instance never creates or matches `UserExternalIdentity`, and never signs anyone in. `nativeOwnerMatches` and the automation-store check run for GitLab.com only. On a user instance the binding is `GitLabUserAuthorization (sourceBaseUrl, externalUserId)`, already unique.

### 3.6 Workspaces, access, branch update

- Namespace rules of #1146 apply unchanged, live-checked against the instance; only the slug gets the instance id.
- "Repo access" reads each of the user's authorizations; one unreachable instance keeps its cache until expiry and does not affect others.
- Sweeps (branch update, metadata, rotation, activation) select all instances and join on `(sourceBaseUrl, projectId)`. After 3 consecutive network failures for an instance, skip it for the rest of that batch and back off. Otherwise one dead server fills every batch with 10 s timeouts.
- Branch update uses the same current image for all instances.
- The Codex seed command gets `--gitlab-url` from the project's instance, not from env.

### 3.7 Review job

- `gitlab-encrypted-publisher-credential.ts` and the publisher CLI take the API base from `CI_API_V4_URL`. Protected setup already requires `ci_pipeline_variables_minimum_override_role: no_one_allowed`, so a pipeline starter cannot redirect the job token. Project and group CI variables still can; their owners already control the job. The CI template does not change.
- Old images have the literal. User instances require an image whose release binding includes this change; setup refuses older ones.

### 3.8 Token path

Reuses `gitlab-connect.ts`, discover/install routes and gateway as they are, with the instance resolved from the entered URL instead of env. `isManualGitLabSetupSupported` becomes "the instance is not GitLab.com". The token is used for the setup requests and not stored; the review token lives in the user's CI variables, as today. The ID token exchange has to read the merge request: on a user instance there is no server token, so it uses the job token path of `GitLabMergeRequestGateway` (phase 0 confirms it works on Free and CE; if not, the token path needs a stored read token and this design changes).

To keep one workspace rule, the token path also uses `ensureSourceWorkspace`/`ensureWorkspaceOwner` with the namespace slug: no workspace yet requires the token's user to be root group Owner (`GET /members/all`). The workspace picker goes away.

Honest difference shown in the UI: no protected review, no branch auto-update, no rotation, no "Repo access". Works on CE.

`REVIEW_ROUTER_GITLAB_INSTALLER_TOKEN` and `/api/gitlab/install/v1` operator routes are deleted if phase 0 finds no user of them.

## 4. UX

One wizard for both: **GitLab.com** | **Your GitLab**.

For "Your GitLab": enter URL, we check it, then choose **Connect with OAuth (recommended)** or **Use a token**. OAuth shows the three steps to create the application (user, group or instance-wide, scope, redirect URI), two fields, Authorize. If a default app exists, only Authorize. After consent `GET /api/v4/metadata` gives `version` and `enterprise`; CE or older than 18.11 shows the reason and offers the token path.

After consent the project list, install, status, details and account connection controls are the existing GitLab.com ones, with the host shown next to the project.

Errors the user can act on: unreachable or private address, TLS invalid, redirect (show the canonical URL to enter), version or edition, wrong client credentials, image pull or callback failure (job log).

## 5. Outbound request safety

One guarded fetch in `packages/platform/safe-outbound`, used for every request to a user instance: REST, OAuth token and userinfo (`openid-client` 5 uses `node:http`, so through an agent with the same lookup), JWKS.

| Threat                                                                  | Rule                                                                                                                                                         |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Private, loopback, link-local, metadata, CGNAT, ULA, mapped IPv4, NAT64 | `net.BlockList`; every resolved A and AAAA must pass, else refuse                                                                                            |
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

No data backfill beyond the default. Rollback: turn the flag off, stop. After a user instance has rows, rolling back images requires deleting those rows first, because old code looks projects up by id alone.

## 7. Delivery

| Step | Content                                                                                                                                                                                         | Lines                                 |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| 0    | Spike, section 9                                                                                                                                                                                | ~0                                    |
| 1    | `safe-outbound` + strict URL parser + tests                                                                                                                                                     | 250-350                               |
| 2    | `GitLabInstance` value through gateways, publication, API, worker, web; delete constants and env; architecture check forbidding `gitlab.com` literals outside the resolver. Behaviour unchanged | 700-1000                              |
| 3    | Migration, SQL functions, grants, composite keys and joins                                                                                                                                      | 700-1000 (mostly SQL function bodies) |
| 4    | Registry, per-instance OAuth and per-app worker leases, identity rule, OIDC multi-issuer, webhook route                                                                                         | 700-950                               |
| 5    | Job API base, new image and release binding                                                                                                                                                     | 50-80                                 |
| 6    | Wizard, token path per instance and namespace workspace, status screens                                                                                                                         | 500-700                               |
| 7    | E2E harness, `deploy/gitlab/README.md`, `.env.example`                                                                                                                                          | 200-300                               |

Total roughly 3100-4400 lines with tests. Steps 2 and 3 are behaviour-neutral for GitLab.com and can ship first; 4-6 sit behind `REVIEW_ROUTER_GITLAB_INSTANCES_ENABLED` (default off).

## 8. Rollout

1. Deploy steps 1-3 as one batch; check a real GitLab.com review, webhook, rotation and branch update.
2. Publish the new runtime image and add its binding, keeping old bindings.
3. Deploy 4-6 with the flag off; run E2E against the test instances; turn the flag on for the owner's account (allowlist), then everyone.
4. Flag off stops new registrations and consents, and also dispatch for user instances.

## 9. Phase 0 checks (before writing code)

On a throwaway `gitlab-ee` (unlicensed) 18.11+ and a `gitlab-ce`, public DNS and certificate, on a separate host:

1. Project service account create, token, revoke by a non-admin Maintainer OAuth token with scope `api` on unlicensed EE. **If this fails, the OAuth path needs a license or question 1 option B.**
2. Protected branch, `ci_pipeline_variables_minimum_override_role`, secure files with job token, `ci_config_ref_uri`/`ci_config_sha` claims: all present on Free.
3. `iss` equals the external URL exactly; JWKS path.
4. `/api/v4/metadata`, `is_admin`, PKCE and refresh behaviour.
5. Whether anything in production uses the operator install routes.
6. A job token can read its merge request (token path exchange).

## 10. Tests

Only these:

1. Guarded fetch: blocked ranges, mixed public and private answer, rebinding between calls, IP literal forms, redirect, size cap.
2. OIDC: unknown issuer makes no request; a token signed by instance B with A's `project_id` gets nothing of A.
3. Postgres: same project id on two instances - webhook scope, automation lock, rotation, publication credential and journal stay separate.
4. OAuth callback: an intent of instance A is refused on the path of B and on the GitLab.com path.
5. Identity: a user instance returning the id of a GitLab.com identity neither matches nor changes it.
6. App sharing: a non-admin app is unusable by another user.

E2E (manual script, not CI): on EE, admin and non-admin app, root group Owner then a second Maintainer, MR to published review, branch auto-update after an image change, token rotation, disconnect; on CE, the token path to a published comment and the clear refusal of OAuth. Connect GitLab.com and the instance at once with a colliding project id. Remove the test hosts afterwards.

## 11. Risks

1. **SSRF.** We start sending requests, with secrets, to hosts users choose, from production that holds all customers' data. Needs independent security review of steps 1, 4.
2. **Cross-instance mix-up.** One missed `WHERE` gives a hostile instance another tenant's scope. The greppable constant currently acts as a safety filter; removing it is the riskiest part. Step 3 must replace each constant with an equality, never just delete it.
3. **Low real coverage.** Private-network and CE installations are common for self-managed, and neither gets the full product. Confirm demand before steps 4-6.
4. Version spread: instances upgrade at their own pace and API behaviour differs; we test only one version.
5. A flaky instance can cut a token refresh, which clears the grant and suspends that user's projects (`failRefresh`).
6. SQL function replacement on production is the hardest step to roll back.

## 12. Questions for the owner

Scores are confidence / reliability out of 10.

1. **CE installations?**
   - A (Recommended): OAuth on EE package 18.11+, CE gets the token path. 8 / 8, no extra lines.
   - B: project access token publisher for CE (available [with any license](https://docs.gitlab.com/user/project/settings/project_access_tokens/)). 6 / 7, +500-800 lines and a second publisher lifecycle. Do it when a real CE user asks.
   - C: wait for GitLab to bring service accounts to CE (staff mentioned work in progress). 4 / 6.
2. **Who shares an OAuth app?**
   - A (Recommended): own app, or a default registered by a verified instance admin. 8 / 9.
   - B: only own app, no sharing. 9 / 9, ~60 lines less, every teammate needs the secret.
   - C: first registrant's app serves the whole host. 7 / 4, squatting.
3. **Keep the token path?**
   - A (Recommended): keep it, per instance, as the CE and restricted-admin option. 8 / 7.
   - B: drop it once OAuth works (less code, CE unsupported). 6 / 8.
   - C: store the token and run the full flow with it. 5 / 5, long-lived user token in our database.
4. **Private instances?**
   - A (Recommended): not supported. 9 / 9.
   - B: per-instance allowlisted egress through a relay the customer runs. 4 / 6, a separate project.
   - C: static egress IPs documented for customer firewalls; still needs a public DNS name. 6 / 8, ops only, can be added to A.
