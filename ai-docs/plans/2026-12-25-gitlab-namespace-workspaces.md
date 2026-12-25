# Plan: one workspace per top-level GitLab namespace

Date: 2026-12-25. Checked against main at `f8b25265d`. Status: implemented in PR #1146, not yet deployed.

Replaces the "choose an existing workspace" rule in [GitLab MVP completion](2026-12-15-gitlab-mvp-completion.md) sections 1 and 8, and the matching "select a workspace" step in [GitLab account connections](2026-12-13-gitlab-account-connections.md).

## 1. Owner decisions

1. One workspace per top-level GitLab namespace: a personal account or a root group. Subgroups belong to their root group. It is created automatically.
2. On GitLab.com only the new way: the manual token setup is refused there and no support is kept for projects connected before. It stays only for other GitLab instances (section 4.6). Only the owner's own GitLab account has connections in production; they are moved by hand, or deleted and connected again.
3. GitHub and GitLab share the logic for "ensure source workspace" and "grant owner".
4. Rights work as on GitHub. A Maintainer of one project never becomes owner or admin of the group workspace, but can connect that project once the workspace exists.
5. Everyone with a role in a connected GitLab project gets the same access as with the matching GitHub repository permission.
6. The workspace switcher limit goes from 10 to 40.
7. Unit tests only for the biggest risks.
8. Self-managed GitLab and custom domains in the new flow come later (section 11).
9. Removing a workspace member does not stop that person's GitLab reviews while they remain a Maintainer on GitLab. Accepted.

## 2. What the code does today

| Topic                   | Fact                                                                                                                                                                           | Source                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| GitHub workspace        | Upsert by slug `gh-<type>-<login>`. A known installation keeps its workspace; its name is refreshed.                                                                           | `prisma-github-installation-repository.ts`                        |
| GitHub first owner      | Only the `installation` event with `created`, `unsuspend` or `new_permissions_accepted` makes its sender an owner. `installation_repositories` grants nothing.                 | `handle-github-installation-webhook.ts`, `github-installation.ts` |
| GitHub existing member  | An existing membership is never widened. An ambiguous legacy login row is an error.                                                                                            | `prisma-installation-workspace-owner-grant.ts`                    |
| GitHub non-members      | No membership row. They see only repositories where GitHub gives them write, maintain or admin ("Repo access"). Checked with their own GitHub token and cached for 15 minutes. | `github-user-repository-access.ts`, `dashboard-access-policy.ts`  |
| GitHub reviews          | Do not depend on the workspace role of the person who installed the App.                                                                                                       | -                                                                 |
| GitLab workspace        | The user picks one they administer; the client sends `workspaceId`.                                                                                                            | `gitlab-account-setup.tsx`, `gitlab-account-install-route.ts`     |
| GitLab project identity | Unique in `RepositoryConnection` (provider, external id, source URL) and in `GitLabProjectProvisioning.projectId`.                                                             | `schema.prisma`                                                   |
| GitLab reviews          | Seven application queries and five SQL functions require the person who connected the project to be owner or admin of the workspace.                                           | section 4.4                                                       |
| GitLab dashboard access | Workspace members only. Nobody else sees a GitLab project.                                                                                                                     | `dashboard-repository-access.ts`                                  |
| Workspace limit         | `maxWorkspacesPerUser: 3` is parsed and shown on the fair-use page. No code enforces it.                                                                                       | `entitlement.ts`, `fair-use-page.tsx`                             |

GitHub itself limits who can do the first install. Our standard App profile requests organization permissions (secrets and plan, read), and [GitHub lets repository admins install only apps that request none](https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party). So the first install on an organization needs an organization owner. Repository admins can add their repositories to an existing installation, and get no workspace role for it.

## 3. Rights

### Connecting a project

Maintainer or Owner access to the selected project, checked live on GitLab, is always required.

| Who connects                                                 | GitHub equivalent                             | Result                                                         |
| ------------------------------------------------------------ | --------------------------------------------- | -------------------------------------------------------------- |
| Root group Owner, no workspace yet                           | Organization owner installs the App           | Workspace created, user becomes `owner`                        |
| Owner of their own personal namespace, no workspace yet      | User installs on their own account            | Workspace created, user becomes `owner`                        |
| Anyone else, no workspace yet                                | App is not installed                          | Refused: `gitlab_namespace_owner_required`. Nothing is created |
| Any Maintainer or Owner of the project, the workspace exists | Repository admin adds a repository to the App | Connected. No role is given or changed                         |

### Seeing a project in the dashboard

Workspace members see all projects, as today. Everyone else gets "Repo access" by their GitLab role, including roles inherited from groups and from groups invited to the project:

| GitLab role                                            | GitHub permission | Dashboard                                                            |
| ------------------------------------------------------ | ----------------- | -------------------------------------------------------------------- |
| Owner (50), Maintainer (40)                            | `maintain`        | Sees the project. Same rights as GitHub `maintain` and `admin` today |
| Developer (30)                                         | `write`           | Sees the project. Same rights as GitHub `write`                      |
| Security Manager, Reporter, Planner, Guest and Minimal | `read`            | Nothing, as for GitHub `read` and `triage`                           |

Owner and Maintainer share one value because `dashboard-access-policy.ts` treats `admin` and `maintain` the same.

GitLab projects have no per-repository settings in the dashboard yet, so today Developers and Maintainers both get a read-only view. When settings are added, they use the existing `repo_manager` and `direct_config` checks.

A role in a GitLab group never gives a role in the workspace. Losing the root group Owner role does not remove the ReviewRouter role either. Both match GitHub.

## 4. Design

### 4.1 Shared functions

Two small functions in `packages/features/auth`, next to `personal-workspace.ts`. Both take the caller's transaction and hold no provider rules. No new port or class.

```ts
ensureSourceWorkspace(tx, { knownWorkspaceId?, slug, name })
  : Promise<{ workspaceId: string; created: boolean }>;
ensureWorkspaceOwner(tx, { workspaceId, userId, githubLogin: string | null })
  : Promise<WorkspaceAccessRole>;
```

| Caller                        | `ensureSourceWorkspace`                                 | `ensureWorkspaceOwner`           |
| ----------------------------- | ------------------------------------------------------- | -------------------------------- |
| GitHub installation webhook   | Yes                                                     | Yes, on the same events as today |
| GitLab connection             | Yes, on every connection, which also refreshes the name | Only when `created` is true      |
| Personal workspace at sign-in | No: its key is `personalOwnerUserId`, not a source      | Yes                              |

- `ensureSourceWorkspace` inserts with "on conflict do nothing", so `created` is reliable with parallel requests. It then refreshes the name.
- `ensureWorkspaceOwner` never changes an existing role. The ambiguous-login check runs only for the GitHub webhook, as today. GitLab passes `null` as login.
- GitHub keeps its ports, global scope guard, slugs and user resolution. Its behavior does not change.

### 4.2 GitLab namespace and proof of control

`GET /projects/:id`, which we already call, also returns `namespace` and, for personal projects, `owner`. The response schema is shared with the worker, so both new fields are optional there. Only the connection flow requires them.

- Root namespace: the project's namespace if it has no parent. Otherwise `GET /groups/<first path segment>`, requiring no parent and an equal `full_path`.
- Personal proof: `namespace.kind` is `user` and `owner.id` equals `lease.externalUserId`.
- Group proof: `GET /groups/:rootId/members/all/:userId` returns the same user id with access level 50.

Proof is needed only when the workspace does not exist yet. Missing or unexpected data means refusal, never a guess from names.

Workspace slug: `gl-<numeric root namespace id>`. Name: the root namespace name. The account flow is GitLab.com only, so the slug needs no host.

### 4.3 Connection flow

The server chooses the workspace. `workspaceId` leaves the install request and the setup URL, and the workspace admin check leaves the route.

1. Require a signed-in user with dashboard changes enabled (`assertDashboardSignedInMutationActor`), then take the GitLab lease and check it belongs to the same user.
2. Check Maintainer access to the project on GitLab. Do this before any lookup by project id.
3. Resolve the root namespace and look up the workspace by slug.
   - It does not exist: require proof. In one transaction run `lockCurrentAuthorization`, `ensureSourceWorkspace` and, if created, `ensureWorkspaceOwner`. If another request created it first, continue as "it exists".
   - It exists: use it. It must have `deletionState = active`, checked again under a row lock in the transaction that records the project.
4. Run the current install code. `assertCurrent` checks the lease and the session.

If the project already has a record:

- In this workspace, made by the same user: continue or recheck the setup, as today.
- In this workspace, made by someone else: `gitlab_project_already_connected`.
- In another workspace: `gitlab_project_setup_repair_required`, without naming that workspace. This happens after a project moves to another root group, and is fixed by hand.

Other operations:

- `GET` returns the target for display and writes nothing.
- `check_status` and `check_access` find the workspace through the caller's own provisioning record. This works after GitLab access is lost and reveals nothing about others.

### 4.4 Reviews no longer depend on the connector's workspace role

Today reviews stop unless the person who connected the project is owner or admin of the workspace. That blocks a Maintainer without a workspace role, and GitHub has no such rule.

Remove the condition instead of adding an exception flag. It protects little once any project Maintainer may connect a project. These checks stay: the project is selected and not archived, the installation is active, setup is complete, and the connector's GitLab authorization is valid. The worker still rechecks the connector's Maintainer access on GitLab and suspends the project when it is lost. Deleting a workspace deselects its projects, so their reviews stop too.

Places to change:

| Where         | Checks                                                                                                                                                                                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API           | `gitlab-runtime-config-target.ts`, `prisma-gitlab-protected-publisher-credential.ts`, `prisma-gitlab-protected-review-dispatch.ts`                                                                                                                         |
| Worker        | `gitlab-review-ingress-scope.ts`, `gitlab-review-dispatch-scope.ts`, `gitlab-repository-metadata-synchronization.ts`                                                                                                                                       |
| Web           | `gitlab-protected-publisher-credential.ts` (`replace`)                                                                                                                                                                                                     |
| SQL functions | `rr_gitlab_webhook_scope` (000184, two places), `rr_gitlab_automation_lock` (000185, two places), `rr_gitlab_rotation_candidates` and `rr_gitlab_rotation_change` (000191), `rr_gitlab_publication_credential` (000194, which replaced the 000189 version) |

One new migration recreates the five functions without the `WorkspaceMember` join. Signatures and owners stay the same, and no column is added. Update the pinned function hashes: four in `worker-gitlab-automation-custody.sql`, one in `api-gitlab-webhook-scope.sql`. The grant test `web-gitlab-inventory.test.sh` expects a demoted member to stop reviews and must change.

### 4.5 Dashboard access by GitLab role

**Who the user is.** The signed-in user's own GitLab connection (`GitLabUserAuthorization`), whose GitLab user id was confirmed by GitLab during consent. Never an email or login match. The `read_api` consent is enough. A teammate who has not connected GitLab sees no projects and gets a "Connect GitLab" link, even if they signed in with GitLab, because sign-in gives no access to projects.

**How the role is checked.** With the user's own token:

- `GET /projects?min_access_level=40&simple=true&archived=false`: these are `maintain`.
- The same with `min_access_level=30`: the remaining ones are `write`.

[`min_access_level`](https://docs.gitlab.com/api/projects/) filters by the current user's access. In GitLab's source it uses the computed project authorizations, which include inherited and invited-group access. The `permissions` object in the same response is not used, because it covers only direct and parent group membership. Pages are read by id (`id_after`).

**What is reused.** The permission strings go through `repositoryPermissionAllowsRepoManagement` and `repositoryPermissionAllowsDirectConfig`, and the rows go into the existing `RepositoryPermissionCache` with its 15-minute lifetime. `listDashboardRepositoryAccess` merges the GitLab rows with the GitHub ones, also for a user without a GitHub identity. The existing "Repo access" filtering then applies.

**Schema change.** `RepositoryPermissionCache.githubInstallationId` becomes nullable. A GitLab row has no installation id or App slug, and stores the GitLab authorization revision. A row counts only while the user's authorization is active and has that revision, so disconnecting or switching the GitLab account ends access at once.

**When it is checked.** Pages only read the cache. If there are no fresh rows and the user has a GitLab connection, the page calls one new `POST` route once, which checks GitLab, saves the rows and refreshes the view. The manual "refresh access" button uses the same code and the same rate limit. A failed check saves nothing, so access ends when the old rows expire.

The check must not run while rendering a page. Taking the token may refresh it, and a refresh that fails or is cut off clears the GitLab connection and suspends every project that user connected (`failRefresh`). The route also takes a `NextRequest`, which the existing token code needs.

**Other readers.** `usageRepositoryVisibility` in `personal-account-read-services.ts` reads the same cache but accepts only GitHub installations. Extend its filter.

### 4.6 Manual token setup only outside GitLab.com

It is available only when `REVIEW_ROUTER_GITLAB_API_BASE_URL` is set to a host other than gitlab.com. An unset value means the gateway talks to gitlab.com, so it counts as gitlab.com. One predicate, `isManualGitLabSetupSupported`, gates the wizard page and links, the `discover`, `install` and `codex-command` routes (also refusing a gitlab.com source URL) and the operator provisioning routes under `/api/gitlab/install/v1`.

The unused account-flow installer (`installGitLabAccountProject` and its publisher rotation) is deleted. `checkGitLabAccountProjectAccess` moved to `gitlab-project-access.ts`. Gateway methods that only the deleted installer called are left for a follow-up cleanup.

**Limit, stated plainly:** protected review (API, worker, SQL functions, publication, GitLab clients, OIDC issuer) hardcodes `https://gitlab.com`. Other instances get only the manual CI-variable setup, not protected reviews, and nothing here was tested against a self-managed instance. A self-hosted ReviewRouter using gitlab.com without its own GitLab OAuth app can no longer connect projects.

### 4.7 Edge cases

| Case                                       | Behavior                                                         |
| ------------------------------------------ | ---------------------------------------------------------------- |
| Group renamed                              | Same id and workspace. The name updates on the next connection   |
| Old path reused by another group           | Different id, so a different workspace                           |
| Two people connect at once                 | One workspace, one owner. The second one just connects a project |
| Setup fails after the workspace is created | The workspace and its owner stay, and a retry reuses them        |
| Workspace was deleted                      | Clear error. It is not revived; GitHub has the same limit today  |

### 4.8 Limits and names

- **Switcher:** replace `take: 10` in `dashboard-workspace-summaries.ts` with a named constant of 40. Keep the selected tab in view, because the tab row scrolls with a hidden scrollbar.
- **`maxWorkspacesPerUser`:** nothing enforces it, and automatic workspaces would break a limit of 3. Remove the field and its fair-use row.
- **Same name on GitHub and GitLab:** GitHub links use `?workspace=acme`, which matches a login **or** a name. A GitLab group `acme` would make it match twice, and `selectDashboardWorkspace` would return nothing. Match id, then slug, then GitHub login, then name, in both the query filters and `selectDashboardWorkspace`. GitLab links use the slug.

### 4.9 UI

- Setup page: replace the workspace select with one line, such as "Will be added to **acme** (new workspace)".
- No workspace yet: "An Owner of the acme group needs to connect ReviewRouter first. After that you can connect this project yourself."
- Connecting without a workspace role: say that reviews will use the AI provider of the acme workspace, managed by its admins.
- "Recheck GitLab setup" is shown only to the person who connected the project. Others see a note that only that person can continue the setup (see risk 3).
- Switcher: show the GitLab mark on workspaces that have only GitLab sources.

### 4.10 AI provider in a new workspace

A new workspace starts without its own provider setup, like a new GitHub workspace. Never copy providers, keys or account shares from another workspace: that would silently change who pays and who has access.

After setup, an owner or admin gets a link to the Providers section, where they add a provider or share a personal account with the existing screens. The page must say that reviews need a provider, not only that GitLab is connected. Others are told to ask a workspace admin.

### 4.11 Out of scope

Merging workspaces, invitations, per-repository settings for GitLab, handing a project setup to another Maintainer, self-managed GitLab (section 11).

## 5. Release

1. Before the release, move the owner's connections by hand, or delete them and connect again after it. Deleting only in our database is not enough. On GitLab, also remove the project service account, CI variables, webhook and managed branch, because setup refuses leftovers. Phase 0 writes the exact steps, tries them on a copy, and lists which review history would be lost.
2. Deploy migration `000195` and the two grant files (`api-gitlab-webhook-scope.sql`, `worker-gitlab-automation-custody.sql`), then API and worker, then web. Old API and worker versions work with the new functions, because they still check the role themselves.
3. Rollback: web first. If API and worker also go back, projects connected by people without a workspace role stop being reviewed until the new version returns. Do not run the old release's grant files against the new functions, because their pinned hashes will not match. Before rolling web back, delete the GitLab rows from `RepositoryPermissionCache` (`githubInstallationId IS NULL`): the old client cannot read a null id.

## 6. Delivery

All phases ship together in PR #1146.

## 7. Phase 0 checks

Checked on GitLab.com on 2026-12-25 in a browser session of one account (root Owner), group `rr-e2e-ci-mxu47o74`:

- `owner.id` is returned for a personal project and absent for a group project. Confirmed.
- `GET /groups/<id>/members/all/<user>` returns level 50 for the root Owner. Confirmed.
- `GET /projects?min_access_level=...&order_by=id&sort=asc&id_after=...` pages by id. Confirmed.

Not checked, because it needs a second account or our OAuth app token. Verify in the live E2E:

- A nested Maintainer can read `GET /groups/<root>`. If GitLab refuses, the connection is refused with a clear message; no weaker check replaces it.
- The `api` scope is enough for connecting and `read_api` for the role check.
- `min_access_level` returns inherited and invited-group projects.

## 8. Tests

Only these, because a mistake here gives someone access or breaks reviews for everyone:

1. Connecting: only a root Owner or personal owner creates a workspace and becomes `owner`. A Maintainer gets no role, and a refusal creates nothing.
2. PostgreSQL: two parallel first connections give one workspace and one owner.
3. PostgreSQL: a project connected by someone without a workspace role passes all five SQL functions, from webhook to publication. A suspended project or an inactive authorization is still refused.
4. Dashboard: a Developer sees only their projects, a Reporter sees none, and rows from an old or disconnected GitLab account do not count.

Existing GitHub PostgreSQL tests must pass unchanged after phase 1. Update the existing 11-workspace test to 41.

## 9. Risks

1. **Shared AI budget.** Once the workspace exists, any project Maintainer in the group can connect a project, and its reviews use the workspace provider without admin approval. This matches GitHub. An admin cannot pause a single GitLab project today; they can pause the whole workspace or change access on GitLab.
2. **Removing a member does not stop their projects.** Today it does. After phase 3 reviews continue while that person is still a Maintainer on GitLab, as on GitHub.
3. **A project depends on one person.** Reviews use the GitLab authorization of whoever connected it. If they leave or disconnect GitLab, the project is suspended and another Maintainer cannot take over. This exists today, but matters more once teams use it.
4. **First connection needs a group Owner.** Until then, Maintainers of that group are refused.
5. **No fallback.** Without the manual setup, a project that the account flow cannot set up cannot be connected at all.
6. **Security-sensitive changes.** Phases 3 and 5 change who may trigger the use of stored GitLab credentials and who sees projects. Both need an independent security review.
7. **Access changes take up to 15 minutes** to reach the dashboard, as on GitHub.
8. **Workspace without an owner.** If the only owner leaves, connecting a project does not make anyone else an owner. Support has to fix it by hand.
9. **GitHub slugs use the login, not a numeric id.** If a login is reused by another account, that account can reach the old workspace. This exists today and deserves its own fix.

## 10. Done when

- Every GitLab project is in its root namespace workspace, with rights as in section 3.
- The manual setup is gone, and the owner's projects are connected the new way.
- GitHub installs behave as before and share the workspace and owner functions.
- A user with 40 workspaces sees all of them.
- Live check on GitLab.com passes for: a root group; a nested project connected by its Maintainer up to a published review; a Developer who sees that project and a Reporter who does not; a personal project; and a Maintainer refused before the first connection.

## 11. Future (TODO): self-managed GitLab and custom domains

Not part of this change. It would need, at least:

- A per-instance OAuth application and consent, with the instance stored on the authorization.
- Replacing every hardcoded `https://gitlab.com` (API, worker, SQL functions, publication, gateways, OIDC issuer and keys) with the instance of the project.
- Outbound request rules for user-supplied hosts (SSRF protection, TLS, redirects).
- The host in the workspace slug, so equal namespace ids on two instances stay apart.
- Removing the manual token setup once this covers it.
