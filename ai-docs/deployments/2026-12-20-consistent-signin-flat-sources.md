# Consistent GitLab sign-in and flat repository sources: deployment

- Task ID: `2026-12-20-consistent-signin-flat-sources`.
- Goal: the landing GitLab CTA signs a visitor in with one click and lands on the dashboard, like GitHub. The account sign-in prompt keeps the requested subsection. Repository sources on the dashboard is a flat list without nested cards or overflow.
- Affected target: Web.
- Implementation PR: [#1125](https://github.com/777genius/review-router-ai/pull/1125).
- Implementation reference: `90eda5369` (Draft, not merged).
- Dependencies: none. Central sign-in needs the GitLab broker hint configured; without it, the button falls back to `/auth/signin`.
- Last updated: `2026-12-20`.

## Environment status

| Environment / target | Status      | Actual deployed version / image             | Last verified (UTC) | Evidence / next step                                                                                                                                                                            |
| -------------------- | ----------- | ------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Staging / Web        | `pending`   | Not verified                                | Not verified        | Merge, then include in the next Web batch.                                                                                                                                                      |
| Production / Web     | `installed` | RR `2372422a` (image `sha256:8eaf609a61d6`) | 2026-12-20 08:42    | API/worker/web/scan on revision 2372422a, no restarts, ready=200, runtime ACL pass. No migration. Later releases up to `f8b25265` (2026-12-25) contain it. Feature acceptance not yet verified. |

## Applicability and prerequisites

Ordinary Web code rollout. There is no migration, configuration change or feature flag.

## Ordered rollout

1. Merge #1125 through the normal PR process.
2. Ship it in the next Web release batch ([release process](../operations/07-environments-and-release-management.md)).
3. Verify the steps below.

## Verification and completion

- Signed out, on the landing page: **Connect GitLab** opens GitLab directly. After consent, the visitor lands on `/dashboard` without a second sign-in page.
- Signed out, at `/account/repositories`: **Sign in** returns to `/account/repositories`.
- Dashboard **Repository sources** (open with Manage): rows are separated by dividers, long names truncate, and actions are right-aligned. On mobile the actions are full width with no horizontal scroll.

## Retry, partial completion, and rollback

The change is stateless. Roll back by releasing the previous Web image.

## Execution log

| Time (UTC)       | Environment | Operator | Actual version / image | Step and observed result | Next action         |
| ---------------- | ----------- | -------- | ---------------------- | ------------------------ | ------------------- |
| 2026-12-20 08:42 | production  | Operator | RR `2372422a`          | Installed, `ready=200`.  | Verify the feature. |
