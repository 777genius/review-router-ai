# Automatic marketing analytics: deployment

- Task ID: `2026-12-28-automatic-marketing-analytics`
- Goal: public marketing pages load GA4 automatically without an analytics choice banner.
- Affected service: Web.
- Implementation reference: `4f12585ca23e585aab3e4256fed947c7d4a05e28` (PR #1184).
- Dependencies: [SEO guides and GA4](2026-12-27-seo-ga4.md), existing Web release process.
- Last updated: `2026-12-30`.

## Environment status

| Environment | Status                                    | Deployed version                                                                                                                | Last verified | Next step                                                           |
| ----------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------- |
| Staging     | `pending`                                 | Not verified                                                                                                                    | Not verified  | Build and verify the selected source.                               |
| Production  | `installed`; feature verification pending | Web `4f12585ca23e585aab3e4256fed947c7d4a05e28`, image `sha256:5019dd6c0f45708a0ea4ff0f7c1efcea7a2d3e96ee3f82819cd84f1e52bae0ca` | 2026-12-30    | Verify automatic collection and the remaining browser checks below. |

Read-only production inspection found the running Web container at that image revision. The public homepage and the container's localhost response listed the same 17 Next.js JavaScript chunks. The public chunk `15ftrvg5l0edu.js` contains measurement ID `G-1C098WPQR3` and the Google tag loader URL; it does not contain the text `Allow analytics`. These observations do not prove that the banner is absent at runtime or that an automatic event reached GA Realtime. Neither was independently verified for this deployed build.

## Applicability and rollout

Ordinary Web code rollout under the [release process](../operations/07-environments-and-release-management.md); no migration or extra activation. Reconcile the earlier GA task before release. This change deliberately removes the site's consent controls and starts Google Analytics for eligible production-host public pages, including visitors who previously declined. Privacy copy must ship with the same build. Ad storage and advertising personalization remain denied. Legal requirements depend on jurisdiction and deployment context.

## Verification and rollback

On the exact deployed version, use an isolated browser with the Google tag unblocked. Verify that the banner and settings control are absent, GA loads once without a choice, and the configured `page_view` and setup CTA events reach the intended property without query strings. On an in-app transition to the dashboard, verify that the application stops queuing its own events and sets `ga-disable`; do not claim full isolation of the dashboard document. Previously loaded Google JavaScript remains in that same document after an SPA transition and can access it. A separate root-layout boundary and real browser verification would be required to establish script isolation. Confirm the Privacy page matches actual behavior. A local test or merge does not prove collection on the deployed site. Roll back through the established Web release procedure; verify the prior consent behavior returns. Never retry an uncertain deployment without reconciling its state.
