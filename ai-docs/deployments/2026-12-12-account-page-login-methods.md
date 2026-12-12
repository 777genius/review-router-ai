# Account page and login-method management: deployment

- Task ID: `2026-12-12-account-page-login-methods`.
- Goal: a signed-in person opens "Account settings" from the profile menu, links
  or unlinks GitHub and GitLab as sign-in methods on the shared Identity page,
  and sees per provider whether repositories are connected and when they were
  last synced.
- Affected services/targets: Web only. No migration, no new configuration, no
  change to Identity or Keycloak.
- Implementation PR: pending (Draft). Branch `feat/account-settings-linking-20261212`.
- Implementation reference: commit `f2c6584d8` on that branch; not merged, not
  selected for release, not installed.
- Dependencies: [shared Identity adoption](2026-12-04-shared-identity-adoption.md).
  Production already runs Identity with GitHub and GitLab brokers and the
  Keycloak account console configured with the self-linking profile
  (`account-console` client, role scope `manage-account-links`, `view-profile`).
- Last updated: `2026-12-12`.

## Environment status

| Environment / target | Status    | Actual deployed version / image     | Last verified (UTC) | Evidence / next step / blocker                                                                                                          |
| -------------------- | --------- | ----------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending` | Not verified                        | Not verified        | No staging stand is used for this task.                                                                                                 |
| production           | `pending` | Not deployed (prod runs `6e4f9872`) | 2026-12-12          | Keycloak side verified live (below). The Web page is not deployed; after release verify the checks under "Verification and completion". |

`pending` means no verified completion is recorded. A merge or green CI alone is
not `deployed`.

## Applicability and prerequisites

- Login methods are not read or changed by ReviewRouter. The page sends the
  person to the stock Keycloak account console of the Identity realm
  (`<issuer>/account/account-security/linked-accounts`). Linking happens inside
  an authenticated Keycloak session; Identity keeps its rule that matching email
  addresses are never linked automatically.
- Natively deployed (self-hosted) ReviewRouter shows only the repository block.
- Linking a provider adds a way to sign in to the same central account, so the
  same ReviewRouter owner, workspaces and repositories open with either
  provider. Repository access is still granted separately per provider.

## Ordered rollout

1. Release the merged commit with `deploy/hetzner/release.sh all <sha> --apply`
   (ordinary code deployment; no migration, no configuration).
2. Verify the checks below on production.

## Verification and completion

Already observed on production on 2026-12-12 (Keycloak side, before this code):

- The account console opens for a person signed in with GitHub and lists
  "Linked login providers" (Google, GitHub) and "Unlinked login providers"
  (GitLab) with a "Link account" action.
- "Link account" for GitLab shows the Keycloak confirmation "Linking GitLab".
  Continuing with a GitLab identity that already belongs to another Keycloak
  user is refused with "Federated identity returned by GitLab is already linked
  to another user", and nothing changes.

After release, also verify (not yet done):

- The profile menu shows "Account settings" and `/account` renders for a
  signed-in person; signed out it asks to sign in.
- "Manage sign-in methods" opens the linked-accounts page.
- Link a free GitLab identity to a GitHub-created account, then sign in to
  ReviewRouter with GitLab: it must open the same owner with the same
  workspaces, not a new empty one. Unlink afterwards if the identity was a test.
- GitHub and GitLab rows show the real repository count and last sync.

## Retry, partial completion, and rollback

Web-only change: roll back by deploying the previous release; nothing persistent
changes. A GitLab link created during verification is removed with "Unlink
account" in the same console.

## Related links

- [Release process](../operations/07-environments-and-release-management.md).
- [Identity/SCM plan, section on linking](../plans/2026-11-26-unified-identity-and-scm-connections.md).

## Execution log

| Time (UTC)       | Environment | Operator | Actual version / image | Step and observed result                                                                                          | Evidence                   | Next action                        |
| ---------------- | ----------- | -------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------- | ---------------------------------- |
| 2026-12-12 17:2x | production  | agent    | RR `6e4f9872`          | Live Keycloak account console check: linked/unlinked providers listed, GitLab link refused for an owned identity. | This record, section above | Release the Web page, then verify. |
