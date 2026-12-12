# Account page and login-method management: deployment

- Task ID: `2026-12-12-account-page-login-methods`.
- Goal: a signed-in person opens "Account settings" from the profile menu, links
  or unlinks GitHub and GitLab as sign-in methods on the shared Identity page,
  and sees per provider whether repositories are connected and when they were
  last synced.
- Affected services/targets: Web only. No migration, no new configuration, no
  change to Identity or Keycloak.
- Implementation PR: [ReviewRouter #1098](https://github.com/777genius/review-router-ai/pull/1098), merged.
- Implementation reference: merge commit `5385caf2323fbac89f4f9dbdc692c101cc924e1e`.
- Dependencies: [shared Identity adoption](2026-12-04-shared-identity-adoption.md).
  Production already runs Identity with GitHub and GitLab brokers and the
  Keycloak account console configured with the self-linking profile
  (`account-console` client, role scope `manage-account-links`, `view-profile`).
- Last updated: `2026-12-12`.

## Environment status

| Environment / target | Status     | Actual deployed version / image             | Last verified (UTC) | Evidence / next step / blocker                                                                                      |
| -------------------- | ---------- | ------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------- |
| staging              | `pending`  | Not verified                                | Not verified        | No staging stand is used for this task.                                                                             |
| production           | `deployed` | RR `5385caf2` (image `sha256:567256931b51`) | 2026-12-12          | Released with `release.sh all --apply`; all four roles run without restarts, `ready=200`. Live checks below passed. |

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
   (ordinary code deployment; no migration, no configuration). Done for
   `5385caf2`.
2. Verify the checks below on production. Done.

## Verification and completion

Already observed on production on 2026-12-12 (Keycloak side, before this code):

- The account console opens for a person signed in with GitHub and lists
  "Linked login providers" (Google, GitHub) and "Unlinked login providers"
  (GitLab) with a "Link account" action.
- "Link account" for GitLab shows the Keycloak confirmation "Linking GitLab".
  Continuing with a GitLab identity that already belongs to another Keycloak
  user is refused with "Federated identity returned by GitLab is already linked
  to another user", and nothing changes.

Observed on production after release `5385caf2` (2026-12-12, signed in as the
owner `777genius`):

- The profile menu lists "Account settings" (`/account`); the page renders with
  "GitHub CONNECTED, 388 repositories, Synced 17 hours ago" and
  "GitLab NOT CONNECTED, No repositories connected".
- "Manage sign-in methods" opens the Keycloak linked-accounts page.
- Linking a GitLab identity (the owner's own `quantjumppro` GitLab account) to
  the GitHub-created account: Keycloak asked for a fresh re-authentication
  (confirmed through GitHub), showed "Linking GitLab", then listed GitLab,
  Google and GitHub as linked.
- After logging out of Keycloak entirely, ReviewRouter "Continue with GitLab"
  signed in as the same owner (`777genius`, same workspaces and 388
  repositories). RR users and bindings stayed at 13 and 13: no new owner.
- The linked GitLab identity was left linked at the owner's request for this
  feature; remove it with "Unlink account" on the same page.

Not covered: a GitLab repository connection for this owner (there are no GitLab
installations). The non-owner gate check of
[R1 step 3](2026-11-28-identity-scm-separation.md) was run afterwards and passed.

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
