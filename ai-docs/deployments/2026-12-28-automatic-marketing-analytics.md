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
| Production  | `installed`; feature verification pending | Web `ec4bbfd08313735bd39b3c7ca2ad504f4d607539`, image `sha256:78fa9d4db7a9d67f12835247ea5da10eb8bfe3939ac53523f803da780c3a6e7a` | 2027-01-02    | Verify automatic collection and the remaining browser checks below. |

Read-only production inspection at 2026-12-30 found the Web container at `4f12585ca`; the public chunk `15ftrvg5l0edu.js` contained measurement ID `G-1C098WPQR3` and the Google tag loader URL and did not contain `Allow analytics`. On 2027-01-02 the same chunk check was repeated after the `ec4bbfd0` deploy: `G-1C098WPQR3` present, `Allow analytics` absent. These observations do not prove that the banner is absent at runtime or that an automatic event reached GA Realtime. Neither was independently verified for this deployed build.

## Applicability and rollout

Ordinary Web code rollout under the [release process](../operations/07-environments-and-release-management.md); no migration or extra activation. Reconcile the earlier GA task before release. This change deliberately removes the site's consent controls and starts Google Analytics for eligible production-host public pages, including visitors who previously declined. Privacy copy must ship with the same build. Ad storage and advertising personalization remain denied. Legal requirements depend on jurisdiction and deployment context.

## Verification and rollback

On the exact deployed version, use an isolated browser with the Google tag unblocked. Verify that the banner and settings control are absent, GA loads once without a choice, and the configured `page_view` and setup CTA events reach the intended property without query strings. On an in-app transition to the dashboard, verify that the application stops queuing its own events and sets `ga-disable`; do not claim full isolation of the dashboard document. Previously loaded Google JavaScript remains in that same document after an SPA transition and can access it. A separate root-layout boundary and real browser verification would be required to establish script isolation. Confirm the Privacy page matches actual behavior. A local test or merge does not prove collection on the deployed site. Roll back through the established Web release procedure; verify the prior consent behavior returns. Never retry an uncertain deployment without reconciling its state.
