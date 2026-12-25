# Plan: one workspace per top-level GitLab namespace

Date: 2026-12-25. Baseline: `43bd37c88` (main). Status: proposal, nothing implemented.

Replaces the "choose an existing workspace" rule in [GitLab MVP completion](2026-12-15-gitlab-mvp-completion.md) sections 1 and 8, and the matching "select a workspace" step in [GitLab account connections](2026-12-13-gitlab-account-connections.md).

## 1. Owner decisions

1. One workspace per top-level GitLab namespace: a personal account or a root group. Subgroups belong to their root group.
2. It is created automatically, for new connections only. Connected projects stay in their current workspace.
3. GitHub and GitLab share the logic for "ensure source workspace" and "grant owner".
4. Rights work as on GitHub. A Maintainer of one project never becomes owner or admin of the group workspace.
5. The workspace switcher limit goes from 10 to 40.

## 2. What the code does today

| Topic                   | Fact                                                                                                                                                           | Source                                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| GitHub workspace        | Upsert by slug `gh-<type>-<login>`. A known installation keeps its workspace; its name is refreshed.                                                           | `prisma-github-installation-repository.ts`                                                             |
| GitHub first owner      | Only the `installation` event with `created`, `unsuspend` or `new_permissions_accepted` makes its sender an owner. `installation_repositories` grants nothing. | `handle-github-installation-webhook.ts`, `github-installation.ts`                                      |
| GitHub existing member  | An existing membership is never widened. An ambiguous legacy login row is an error.                                                                            | `prisma-installation-workspace-owner-grant.ts`                                                         |
| GitHub non-members      | No membership row. They see only their repositories ("Repo access"), checked live on GitHub.                                                                   | `dashboard-mutations.ts`, `dashboard-workspace-summaries.ts`                                           |
| GitLab workspace        | The user picks one they administer; the client sends `workspaceId`.                                                                                            | `gitlab-account-setup.tsx`, `gitlab-account-install-route.ts`                                          |
| GitLab installation     | One `GitLabInstallation` row per project; `namespacePath` is the full project path. `namespaceId` exists but nothing writes it.                                | `gitlab-installation-inventory.ts`                                                                     |
| GitLab project identity | Unique in `RepositoryConnection` (provider, external id, source URL) and in `GitLabProjectProvisioning.projectId`.                                             | `schema.prisma`                                                                                        |
| GitLab reviews          | Ingress, dispatch, runtime config and publishing all require the installing user to be owner or admin of the workspace.                                        | `gitlab-review-ingress-scope.ts`, `gitlab-review-dispatch-scope.ts`, `gitlab-runtime-config-target.ts` |
| Workspace limit         | `maxWorkspacesPerUser: 3` is parsed and shown on the fair-use page. No code enforces it.                                                                       | `entitlement.ts`, `fair-use-page.tsx`                                                                  |

GitHub itself limits who can do the first install. Our standard App profile requests organization permissions (secrets and plan, read), and [GitHub lets repository admins install only apps that request none](https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party). So the first install on an organization needs an organization owner. Repository admins can add their repositories to an existing installation, and get no workspace role for it.

## 3. Rights

"Workspace" means the namespace workspace; "Owner" is GitLab access level 50 on the root group, direct or inherited through an invited group.

| Who connects a new project                                 | GitHub equivalent                                               | Result                                  |
| ---------------------------------------------------------- | --------------------------------------------------------------- | --------------------------------------- |
| Root group Owner, first connection                         | Organization owner installs the App                             | Workspace created, user becomes `owner` |
| Another root group Owner, no membership yet                | Another organization owner sends an active `installation` event | Becomes `owner`                         |
| Owner of their own personal namespace                      | User installs on their own account                              | Workspace created, user becomes `owner` |
| Existing workspace `owner` or `admin`, any root group role | Workspace admin                                                 | Allowed, role unchanged                 |
| Existing workspace `member`, even if a root group Owner    | Existing membership is never widened                            | Refused, role unchanged                 |
| Project or subgroup Maintainer/Owner, no workspace role    | Repository admin                                                | Refused, no membership, no workspace    |
| Collaborator in someone else's personal project            | Collaborator on a user repository                               | Refused                                 |

Maintainer access to the selected project is still required in every row.

**Known difference from GitHub.** A GitHub repository admin can add a repository to an existing installation and manage just that repository. GitLab has no such per-repository access in ReviewRouter, and GitLab reviews need an owner or admin as the installing user. Granting `member` instead would be wrong: it opens the whole workspace, including other projects. Until per-repository GitLab access exists (separate plan), these users are refused with a clear message.

As on GitHub today, losing the Owner role on GitLab later does not remove the ReviewRouter role.

## 4. Design

### 4.1 Shared part

Add one port and one Prisma implementation in `packages/features/auth`, next to `personal-workspace.ts`. Both GitHub installations and the web app already depend on this package.

```ts
interface SourceWorkspaceEnrollmentPort {
  ensureWorkspace(source: {
    knownWorkspaceId?: string;
    slug: string;
    name: string;
  }): Promise<{ workspaceId: string }>;
  grantOwner(grant: {
    workspaceId: string;
    userId: string;
    githubLogin: string | null;
  }): Promise<{ role: WorkspaceAccessRole }>;
}
```

- The implementation takes the caller's transaction and never opens its own.
- `grantOwner` returns the existing role unchanged, or creates `owner`. The ambiguous-login check applies only when `githubLogin` is set. GitLab passes `null`: its membership key is `userId`.
- GitHub keeps its two ports, global scope guard, installation row, and sender-to-`User` resolution. Only the workspace upsert and the membership block move out. GitHub behavior and slugs do not change.
- Each provider decides for itself who may call `grantOwner`. The shared code holds no provider rules.

### 4.2 GitLab namespace

`resolveSelectedAccountProject` also returns the project's immediate namespace (`id`, `kind`, `full_path`, `parent_id`). A new gateway method resolves the root:

- `parent_id` is null: this namespace is the root.
- Otherwise: `GET /groups/<first path segment>`; require `parent_id: null` and an equal `full_path`.
- 403 or 404 means "Owner required". Any other error means "unavailable". Never guess the root from the path alone.

Proof of control, always with the current grant:

- Group: `GET /groups/:rootId/members/all/:userId`, matching user id, level 50, and `active` if a state is returned.
- Personal: `GET /namespaces?owned_only=true` contains the exact namespace id with kind `user`. The namespace id is not the user id, so they must not be compared.

Workspace slug: `gl-<numeric root namespace id>`. Name: the namespace name, refreshed on each new connection. The account flow is GitLab.com only, so the slug needs no host.

### 4.3 Choosing the workspace

The server chooses; `workspaceId` leaves the request body and the setup URL.

1. Look up the project id in `RepositoryConnection` and `GitLabProjectProvisioning`. If found, use that workspace and require owner or admin there. If the two disagree, return `gitlab_project_setup_repair_required`.
2. Otherwise resolve the project and its root namespace.
3. If the namespace workspace exists and the user is owner or admin, use it.
4. Otherwise require proof of control. In one transaction: `lockCurrentAuthorization`, `ensureWorkspace`, `grantOwner`. Refuse if the resulting role is `member`.
5. Run the current install code with the chosen `workspaceId`. Its repeated `assertCurrent` admin check stays.

`GET /api/connections/gitlab/install` runs steps 1 to 3 plus the proof and returns the target for display. It writes nothing. `check_access` and `check_status` use step 1 only, so losing GitLab access can still pause reviews.

New error: `gitlab_namespace_owner_required`.

### 4.4 Edge cases

| Case                                       | Behavior                                                                                                                                  |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Reconnect or repair of an existing project | Step 1: same workspace, even if it is not the namespace workspace.                                                                        |
| Unfinished setup from before the release   | Found through provisioning, continues where it started.                                                                                   |
| Project moved to another GitLab group      | Stays where it is.                                                                                                                        |
| Group renamed                              | Same id, same slug, same workspace. Name updates on the next connection.                                                                  |
| Old path reused by another group           | Different id, so a different workspace.                                                                                                   |
| Two people or tabs connect at once         | The unique slug gives one workspace. The upsert locks its row, so the second transaction sees the first membership. No new advisory lock. |
| Setup fails after the workspace is created | The empty workspace stays and a retry reuses it. The switcher hides empty workspaces when the user has others.                            |
| Workspace was deleted                      | The row and slug remain, and the database refuses new members. Return a clear error; do not revive it. GitHub has the same limit today.   |

### 4.5 Limits

- **Switcher:** replace `take: 10` in `dashboard-workspace-summaries.ts` with a named constant of 40. Direct links already work beyond the limit. Keep the selected tab in view, because the tab row scrolls with a hidden scrollbar.
- **`maxWorkspacesPerUser`:** do not start enforcing it. Automatic workspaces would break a limit of 3, and GitHub ignores it too. Remove the unused field and its fair-use row. Old stored JSON keeps working because the parser reads known keys only.

### 4.6 Same name on GitHub and GitLab

A GitHub organization `acme` and a GitLab group `acme` become two workspaces with the same name. GitHub links use `?workspace=acme`. Today that key matches a login **or** a name, so both would match and `selectDashboardWorkspace` would return nothing. The post-install GitHub redirect would break.

Fix: match id, then slug, then GitHub login, then name, in both the query filters and `selectDashboardWorkspace`. GitLab links always use the slug.

### 4.7 UI

- GitLab setup page: replace the workspace select with one line: "Will be added to **acme** (new workspace)", or "Already connected in **X**".
- Refusal: "Only an Owner of the acme group can connect its projects. Ask them to connect this one." Do not suggest being added as a workspace admin: the product has no screen for adding members.
- Switcher: show the GitLab mark on workspaces that have only GitLab sources.
- Correct the texts that ask the user to choose a workspace.

### 4.8 AI provider in a new workspace

A new workspace starts without its own provider setup, exactly like a new GitHub workspace. Never copy providers, keys or account shares from another workspace: that would silently change who pays and who has access.

After setup, the page links to the Providers section of the returned workspace, where the user adds a provider or shares a personal account using the existing screens. It must say that reviews need a provider, not only that GitLab is connected. If other projects of the group sit in an older workspace, their provider does not apply here.

### 4.9 Out of scope

- The manual token setup (`/setup/gitlab` without a project) keeps its chosen workspace. A pasted token does not prove which signed-in user controls the group.
- Moving existing projects, merging workspaces, self-managed GitLab, invitations, per-repository GitLab access.

## 5. Migration and rollback

No schema change, backfill or new database grant. `Workspace.slug` is already unique, and the web role already writes `Workspace` and `WorkspaceMember` for personal workspaces. `GitLabInstallation.namespaceId` stays unused so there is a single source of identity.

Rollback is a normal image rollback. Created workspaces are ordinary ones with an owner, and their projects keep working. A setup tab opened before the release needs a reload.

## 6. Phases

| Phase | Content                                                                         | Lines    |
| ----- | ------------------------------------------------------------------------------- | -------- |
| 0     | Check the GitLab responses in section 7 with real accounts                      | 0        |
| 1     | Shared port, GitHub moved onto it, no behavior change                           | ~120-180 |
| 2     | Name matching fix, switcher 40, remove the unused limit                         | ~100-160 |
| 3     | GitLab root namespace, proof, workspace choice, routes, setup UI, provider link | ~500-700 |
| 4     | Live check and docs                                                             | ~40-80   |

Total: ~760-1120 changed lines, about a third of them tests. Phases 1 and 2 can ship on their own. Phase 2 must ship no later than phase 3. Release them together, not as separate small rollouts.

## 7. Phase 0 checks

Not confirmed by the documentation, so test before phase 3 with a root Owner, a Maintainer of one nested project, and a personal project:

1. What the nested Maintainer gets from `GET /groups/<root>` and from the member lookup.
2. That `owned_only=true` returns the user's own personal namespace and not someone else's.
3. That the current OAuth scope (`api`) is enough for all calls.

If personal ownership cannot be proven this way, stop and choose another proof. Do not fall back to comparing names.

## 8. Tests

Only the risky parts:

1. Rights table from section 3, including: Maintainer creates no workspace and no membership; `member` is not widened.
2. PostgreSQL: two simultaneous first connections give one workspace and correct memberships.
3. PostgreSQL: an existing project and an unfinished setup keep their workspace.
4. Rename keeps the workspace; a reused path with another id does not.
5. GitHub and GitLab workspaces with the same name both open from their links.
6. The existing GitHub owner-grant and webhook tests pass unchanged after phase 1.

Update the existing 11-workspace test to 41, and run the dashboard read-scaling test with 40 workspaces.

## 9. Risks

1. **Project Maintainers lose a working path.** Today they can connect a project to their own workspace. After this change a root group Owner has to connect it, for every project, because the product has no way to add workspace members. This follows from the "rights like GitHub" decision, and it may block users in large companies. The manual token setup remains.
2. **Groups can be split.** Old projects stay in one workspace and new ones go to another, with separate providers and settings. The setup page must show the target before the user confirms.
3. **GitHub slugs use the login, not a numeric id.** If a login is reused by another account, that account can reach the old workspace. This exists today and is not changed here; it deserves its own fix.

## 10. Done when

- New GitLab projects land in their root namespace workspace, with roles as in section 3.
- Existing projects did not move.
- GitHub installs behave as before and share the workspace and owner code.
- A user with 40 workspaces sees all of them.
- Live check on GitLab.com passes for a root group, a nested project, a personal project and a refused Maintainer.
