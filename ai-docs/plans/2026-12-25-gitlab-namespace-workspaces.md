# Plan: one workspace per top-level GitLab namespace

Date: 2026-12-25. Baseline: `43bd37c88` (main). Status: proposal, nothing implemented.

Replaces the "choose an existing workspace" rule in [GitLab MVP completion](2026-12-15-gitlab-mvp-completion.md) sections 1 and 8, and the matching "select a workspace" step in [GitLab account connections](2026-12-13-gitlab-account-connections.md).

## 1. Owner decisions

1. One workspace per top-level GitLab namespace: a personal account or a root group. Subgroups belong to their root group.
2. It is created automatically, for new connections only. Connected projects stay in their current workspace.
3. GitHub and GitLab share the logic for "ensure source workspace" and "grant owner".
4. Rights work as on GitHub. A Maintainer of one project never becomes owner or admin of the group workspace, but can connect that project once the workspace exists.
5. The workspace switcher limit goes from 10 to 40.

## 2. What the code does today

| Topic                   | Fact                                                                                                                                                           | Source                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| GitHub workspace        | Upsert by slug `gh-<type>-<login>`. A known installation keeps its workspace; its name is refreshed.                                                           | `prisma-github-installation-repository.ts`                        |
| GitHub first owner      | Only the `installation` event with `created`, `unsuspend` or `new_permissions_accepted` makes its sender an owner. `installation_repositories` grants nothing. | `handle-github-installation-webhook.ts`, `github-installation.ts` |
| GitHub existing member  | An existing membership is never widened. An ambiguous legacy login row is an error.                                                                            | `prisma-installation-workspace-owner-grant.ts`                    |
| GitHub non-members      | No membership row. They see only their repositories ("Repo access"), checked live on GitHub.                                                                   | `dashboard-mutations.ts`, `dashboard-workspace-summaries.ts`      |
| GitLab workspace        | The user picks one they administer; the client sends `workspaceId`.                                                                                            | `gitlab-account-setup.tsx`, `gitlab-account-install-route.ts`     |
| GitLab installation     | One `GitLabInstallation` row per project; `namespacePath` is the full project path. `namespaceId` exists but nothing writes it.                                | `gitlab-installation-inventory.ts`                                |
| GitLab project identity | Unique in `RepositoryConnection` (provider, external id, source URL) and in `GitLabProjectProvisioning.projectId`.                                             | `schema.prisma`                                                   |
| GitLab reviews          | Seven application queries and five SQL functions require the installing user to be owner or admin of the workspace (section 4.4).                              | section 4.4                                                       |
| GitLab project settings | The dashboard has no per-repository settings or pause for GitLab projects, only "Recheck GitLab setup".                                                        | `gitlab-repository-details.tsx`, `review-pause-actions.ts`        |
| Workspace limit         | `maxWorkspacesPerUser: 3` is parsed and shown on the fair-use page. No code enforces it.                                                                       | `entitlement.ts`, `fair-use-page.tsx`                             |

GitHub itself limits who can do the first install. Our standard App profile requests organization permissions (secrets and plan, read), and [GitHub lets repository admins install only apps that request none](https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party). So the first install on an organization needs an organization owner. Repository admins can add their repositories to an existing installation, and get no workspace role for it.

## 3. Rights

"Workspace" means the namespace workspace. Maintainer access to the selected project, checked live on GitLab, is required in every row.

| Who connects a new project                                             | GitHub equivalent                                               | Result                                                                    |
| ---------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Root group Owner, no workspace yet                                     | Organization owner installs the App                             | Workspace created, user becomes `owner`                                   |
| Owner of their own personal namespace, no workspace yet                | User installs on their own account                              | Workspace created, user becomes `owner`                                   |
| Anyone else, no workspace yet                                          | App is not installed                                            | Refused: `gitlab_namespace_owner_required`. Nothing is created            |
| Workspace `owner` or `admin`                                           | Workspace admin                                                 | Connected, role unchanged                                                 |
| Project Maintainer or Owner without a workspace role, workspace exists | Repository admin adds a repository to the existing installation | Connected with **project access**: no membership row                      |
| Workspace `member`, or another root group Owner, workspace exists      | Same                                                            | Connected with project access. Role unchanged, never refused for the role |

Connecting a project grants `owner` only in the transaction that creates the workspace. On GitHub, adding a repository to an existing installation also grants nothing.

**Project access** means that the connector can see this one project in the dashboard ("Repo access"), recheck its setup, and have its reviews run. They cannot see other projects, providers, keys, members or workspace settings.

GitLab access is still rechecked by the worker. If the connector loses Maintainer access, the existing suspension stops reviews for that project.

Two limits compared to GitHub, both accepted for a small first version:

- Only the person who connected the project gets project access. Other Maintainers of it do not see it.
- Losing the root group Owner role on GitLab does not remove the ReviewRouter role. This is the same on GitHub today.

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

The server chooses the workspace. `workspaceId` leaves the install request and the setup URL.

1. Require a signed-in user with dashboard changes enabled (`assertDashboardSignedInMutationActor`), then take the GitLab lease and check it belongs to the same user.
2. Check Maintainer access to the project on GitLab. Do this before any lookup by project id.
3. Look up the project in `RepositoryConnection` and `GitLabProjectProvisioning`.
   - Found: keep that workspace. Allow its owner or admin, or the user who already has project access to this project. In a namespace workspace, a connector who lost their role can continue with project access.
   - Found, but the user has no such right: return `gitlab_project_already_connected`, without the workspace name or id.
   - The two records disagree: return `gitlab_project_setup_repair_required`.
4. Not found: resolve the root namespace and look up the workspace by slug.
   - It exists: use it, with the workspace role or project access from section 3.
   - It does not exist: require proof. In one transaction run `lockCurrentAuthorization`, `ensureSourceWorkspace` and, if created, `ensureWorkspaceOwner`. If another request created it first, continue as "it exists".
5. Run the current install code. `assertCurrent` checks the lease, the session, and either the admin role or project access.

The workspace must have `deletionState = active`. Check it in step 3 or 4, and again under a row lock in the transaction that records the project. Workspace deletion works by removing members and deselecting projects, so without this check a project-access reconnect could select a project in a deleted workspace again.

Other operations:

- `GET` returns the target for display and writes nothing.
- `check_status` and `check_access` find the workspace only through the caller's own provisioning record. This works after GitLab access is lost and reveals nothing about others.
- `check_access` without a record just returns the GitLab answer. There is nothing to suspend.

### 4.4 Project access in the review pipeline

**A schema change is needed:** one column, `GitLabInstallation.installerProjectAccess BOOLEAN NOT NULL DEFAULT false`. Without it the pipeline cannot tell a project Maintainer from a removed workspace admin, whose reviews must still stop.

It belongs on `GitLabInstallation` because every check below already joins that row, the web role already writes it, and no column grants change. It is written together with `installedByUserId` when the project is recorded.

The condition "installer is owner or admin" becomes "installer is owner or admin, **or** the installation has project access" in:

| Where         | Checks                                                                                                                                                                                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API           | `gitlab-runtime-config-target.ts`, `prisma-gitlab-protected-publisher-credential.ts`, `prisma-gitlab-protected-review-dispatch.ts`                                                                                                                         |
| Worker        | `gitlab-review-ingress-scope.ts`, `gitlab-review-dispatch-scope.ts`, `gitlab-repository-metadata-synchronization.ts`                                                                                                                                       |
| Web           | `gitlab-protected-publisher-credential.ts` (`replace`)                                                                                                                                                                                                     |
| SQL functions | `rr_gitlab_webhook_scope` (000184, two places), `rr_gitlab_automation_lock` (000185, two places), `rr_gitlab_rotation_candidates` and `rr_gitlab_rotation_change` (000191), `rr_gitlab_publication_credential` (000194, which replaced the 000189 version) |

Rename, suspend, activation and rotation-read functions go through `rr_gitlab_automation_lock` and need no edit.

Rules for the SQL:

- One new migration with `CREATE OR REPLACE`, following 000194. Signatures and owners stay the same.
- Do not switch to `LEFT JOIN "WorkspaceMember"`. Three of the functions lock that row, and PostgreSQL rejects it: `FOR SHARE cannot be applied to the nullable side of an outer join`. Use `EXISTS (SELECT 1 ... FOR SHARE)`. Both were checked on PostgreSQL 17, and the `EXISTS` form does lock the member row.
- Update the pinned function hashes: four in `worker-gitlab-automation-custody.sql`, one in `api-gitlab-webhook-scope.sql`.

### 4.5 Dashboard

`listDashboardRepositoryAccess` returns only GitHub repositories today, and nothing for a user without a GitHub identity. Add GitLab projects where the user is the installer, project access is set, the installation and workspace are active, and provisioning is not suspended. The existing "Repo access" filtering then applies.

No change is needed in the `dashboard-mutations.ts` fallback: GitLab projects have no per-repository settings there. "Recheck GitLab setup" uses the flow in 4.3.

### 4.6 Edge cases

| Case                                                  | Behavior                                                           |
| ----------------------------------------------------- | ------------------------------------------------------------------ |
| Reconnect or unfinished setup from before the release | Same workspace, even if it is not the namespace workspace          |
| Project moved to another GitLab group                 | Stays where it is                                                  |
| Group renamed                                         | Same id and workspace. The name updates on the next connection     |
| Old path reused by another group                      | Different id, so a different workspace                             |
| Two people connect at once                            | One workspace, one owner. The second continues with project access |
| Setup fails after the workspace is created            | The workspace and its owner stay, and a retry reuses them          |
| Workspace was deleted                                 | Clear error. It is not revived; GitHub has the same limit today    |

### 4.7 Manual token setup

On GitLab.com the manual setup accepts only projects already connected in the chosen workspace. New projects are refused before any change on GitLab, with a link to the account flow. Otherwise it would bypass the namespace rule.

- Self-managed GitLab stays unchanged.
- Apply the restriction only when the GitLab account connection is configured. A self-hosted ReviewRouter without it would otherwise have no way to add GitLab.com projects.

### 4.8 Limits and names

- **Switcher:** replace `take: 10` in `dashboard-workspace-summaries.ts` with a named constant of 40. Keep the selected tab in view, because the tab row scrolls with a hidden scrollbar.
- **`maxWorkspacesPerUser`:** nothing enforces it, and automatic workspaces would break a limit of 3. Remove the unused field and its fair-use row. Old stored JSON keeps working because the parser reads known keys only.
- **Same name on GitHub and GitLab:** GitHub links use `?workspace=acme`, which matches a login **or** a name. A GitLab group `acme` would make it match twice, and `selectDashboardWorkspace` would return nothing. Match id, then slug, then GitHub login, then name, in both the query filters and `selectDashboardWorkspace`. GitLab links use the slug.

### 4.9 UI

- Setup page: replace the workspace select with one line, such as "Will be added to **acme** (new workspace)".
- No workspace yet: "An Owner of the acme group needs to connect ReviewRouter first. After that you can connect this project yourself."
- Project access: say that reviews will use the AI provider of the acme workspace, managed by its admins.
- Switcher: show the GitLab mark on workspaces that have only GitLab sources.

### 4.10 AI provider in a new workspace

A new workspace starts without its own provider setup, like a new GitHub workspace. Never copy providers, keys or account shares from another workspace: that would silently change who pays and who has access.

After setup, an owner or admin gets a link to the Providers section, where they add a provider or share a personal account with the existing screens. The page must say that reviews need a provider, not only that GitLab is connected. A user with project access is told to ask a workspace admin.

### 4.11 Out of scope

Moving existing projects, merging workspaces, invitations, per-repository settings for GitLab, project access for every Maintainer of a project.

## 5. Release and rollback

No backfill: existing rows get `false` and behave as today. `Workspace.slug` is already unique.

Order: migration and grant files, then API and worker, then web. Web goes last because only it sets project access. Old API and worker versions work with the new functions.

Rollback: web first. If the API or worker also go back, projects with project access stop being reviewed until the new version returns; nothing is lost. Do not run the old release's grant files against the new functions, because their pinned hashes will not match. A setup tab opened before the release needs a reload.

## 6. Phases

| Phase | Content                                                                          | Lines    |
| ----- | -------------------------------------------------------------------------------- | -------- |
| 0     | Check the GitLab responses in section 7 with real accounts                       | 0        |
| 1     | Two shared functions, used by GitHub and personal workspaces, no behavior change | ~100-160 |
| 2     | Name matching fix, switcher 40, remove the unused limit                          | ~100-160 |
| 3     | Project access column, five SQL functions, seven queries, hashes, tests          | ~600-800 |
| 4     | Root namespace, proof, connection flow, manual setup rule, setup UI              | ~550-750 |
| 5     | Dashboard access to a single GitLab project                                      | ~100-180 |
| 6     | Live check and docs                                                              | ~40-80   |

Total: ~1490-2130 changed lines. About 400 of them are existing SQL function bodies repeated in the migration. Phases 1 to 3 change nothing for users except the switcher and can merge separately. Phases 4 and 5 ship together, after 2 and 3, in one rollout.

## 7. Phase 0 checks

Confirmed in GitLab's current source, but not yet with our OAuth app. Test with a root Owner, a Maintainer of one nested private project, and a personal project:

1. `owner.id` is returned for personal projects and is absent for group projects.
2. The nested Maintainer can read `GET /groups/<root>`. If not, for a project one level down use `namespace.parent_id`, and refuse deeper projects with a clear message.
3. The `api` scope is enough for all calls.

## 8. Tests

Only the risky parts:

1. Rights table from section 3: no membership for project access, no role change for `member`, nothing created on refusal.
2. PostgreSQL: two parallel first connections give one workspace and one owner.
3. PostgreSQL, for each of the five functions and seven queries: project access passes; a removed or demoted admin without it is still refused. Include one webhook-to-publication run with project access.
4. An existing project and an unfinished setup keep their workspace.
5. A deleted workspace cannot be reached through project access.
6. Another workspace's name and id never appear in a response.
7. Dashboard: project access shows one project and no others.
8. GitHub and GitLab workspaces with the same name both open from their links.
9. Existing GitHub PostgreSQL tests pass unchanged after phase 1.

Update the existing 11-workspace test to 41, and run the dashboard read-scaling test with 40 workspaces.

## 9. Risks

1. **Shared AI budget.** Once the workspace exists, any project Maintainer in the group can connect a project, and its reviews use the workspace provider without admin approval. This matches GitHub. An admin cannot pause a single GitLab project today; they can pause the whole workspace or change access on GitLab.
2. **First connection needs a group Owner.** Until then, Maintainers who can connect projects to their own workspace today will be refused.
3. **No fallback on GitLab.com.** With the manual setup closed for new projects, a project that the account flow cannot set up cannot be connected at all.
4. **Security-sensitive SQL.** Phase 3 changes who may use stored GitLab credentials. It needs an independent security review.
5. **Groups can be split.** Old projects stay in one workspace and new ones go to another, with separate providers. The setup page must show the target before the user confirms.
6. **Workspace without an owner.** If the only owner leaves, connecting a project does not make anyone else an owner. Support has to fix it by hand.
7. **GitHub slugs use the login, not a numeric id.** If a login is reused by another account, that account can reach the old workspace. This exists today and deserves its own fix.

## 10. Done when

- New GitLab projects land in their root namespace workspace, with rights as in section 3.
- Existing projects did not move.
- GitHub installs behave as before and share the workspace and owner functions.
- A user with 40 workspaces sees all of them.
- Live check on GitLab.com passes for a root group, a nested project connected by its Maintainer up to a published review, a personal project, and a Maintainer refused before the first connection.
