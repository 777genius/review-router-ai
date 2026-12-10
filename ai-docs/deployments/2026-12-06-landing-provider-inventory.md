# Landing provider inventory

- Task ID: `2026-12-06-landing-provider-inventory`.
- Scope: display the 19 providers and cloud connection variants documented in the README on the landing page.
- Affected target: Web, delivered with the coordinated release cohort.
- Dependencies: ordinary release qualification and the [deployment registry](README.md); no task-specific migration, configuration or activation change.

## Implementation and qualification

[Provider inventory #1069](https://github.com/777genius/review-router-ai/pull/1069)
merged on 2026-12-06 as
`fe4e9c9dbac4cc854eb0feecc55cf6583753ced6`.
The count-only [browser-test correction #1074](https://github.com/777genius/review-router-ai/pull/1074)
merged on 2026-12-07 as
`336d9ede98e7d89e6b50439c1c7b6d64eb9b501f`, changing the expected count
from nine to nineteen.
[Complete inventory assertion #1070](https://github.com/777genius/review-router-ai/pull/1070)
merged on 2026-12-07 at 13:38:43 UTC as
[`c4bfa39e6c3729b54b08e68b4d5a07acf3bb3a3f`](https://github.com/777genius/review-router-ai/commit/c4bfa39e6c3729b54b08e68b4d5a07acf3bb3a3f).
It retains the explicit 19-label multiset check and corrects the disposable
native-retry CI fixture to wait for final PostgreSQL TCP readiness. These test
and CI changes add no separate application rollout.

[PR CI](https://github.com/777genius/review-router-ai/actions/runs/47805993556)
for `868499b6fb340547f56026cc8775bccf6d223727` completed SUCCESS on
2026-12-07 at 13:27:49 UTC. The merge preserves the qualified tree
`494dcc39e667fdf1947dece7141926ed9f08c093`; that execution remains attributed
to the PR source. Resulting-main CI and environment verification remain separate.

[Resulting-main CI](https://github.com/777genius/review-router-ai/actions/runs/47832816559)
on `c4bfa39e6c3729b54b08e68b4d5a07acf3bb3a3f` completed SUCCESS:
all 15 jobs passed. The [Quality Gates job](https://github.com/777genius/review-router-ai/actions/runs/47832816559/job/146732283112)
completed on 2026-12-07 at 15:20:55 UTC; the terminal run state was confirmed
at 15:23:25 UTC. This is a separate execution on the merged tree
`494dcc39e667fdf1947dece7141926ed9f08c093`. Staging and production
verification remain pending.

The [isolated Next visual run](https://github.com/777genius/review-router-ai/actions/runs/47713236422)
completed successfully on 2026-12-07 at 01:00:21 UTC, attempt 1, at test source
`3963916f18dbc32bfdbfec25943f406e73ff6110`:

- Web typecheck and six focused interaction tests in two files passed.
- Both themes at 1440, 768 and 390 pixels passed the browser assertions,
  with no browser errors or horizontal overflow. The animated benchmark and
  carousel checks also passed.
- All six original screenshots were inspected. All 19 labels were visible,
  wrapping into two, four and seven rows respectively, without clipping or
  overlap. The mobile provider-details link wrapped cleanly.
- Artifact `16020040194` contains those six screenshots and a passing manifest;
  its 10,677,036-byte ZIP has SHA-256
  `9ef67ef55075d3e23b075fa59fd578fbb7c35eefe69aa0cefd5744bdf16a1fdf`,
  verified against the owning upload and official artifact metadata.

This run used the isolated actual Next development page and a disposable
PostgreSQL database. It does not complete the production Next build, the
ordinary required CI, or verification of a deployed environment. Those outcomes
remain separate and must be checked for the chosen shipping revision.

## Remaining visual follow-up

The original dark-theme screenshots show low-contrast black marks for
**OpenAI API, OpenCode Go / Zen, Command Code and Cline** at all three widths.
Their labels remain readable and the same marks are clearly visible in the
light-theme screenshots. This is a visual observation; no numerical contrast
ratio or accessibility-standard failure was measured.

Keep this finding in the existing logo-verification step. A narrow theme-aware
presentation correction and its visual recheck remain to be completed before
reporting that the dark-theme logo issue is resolved. The test-only change in
#1070 does not alter the rendered component or assets.

## Environment status

| Environment | Status     | Actual version | Next step                                                                                                                                                               |
| ----------- | ---------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Staging     | `pending`  | Not verified   | Deploy the qualified Web build; verify all 19 labels, wrapping and logos in both themes on desktop and mobile, retaining the dark-theme follow-up above until resolved. |
| Production  | `deployed` | Not verified   | After the applicable qualification and staging checks, roll out the qualified build and verify the public landing page.                                                 |

## Rollout, verification and rollback

Use the [release order](../operations/07-environments-and-release-management.md#release-order)
and the existing deployment procedure for the selected environment and
coordinated cohort. Select a qualified revision containing the provider
inventory and the browser-test correction. This task introduces no additional
migration, configuration value or activation command.

Keep staging's application, credentials and database separate as described in
[Environments](../operations/07-environments-and-release-management.md#environments).
After rollout, inspect the public landing in both themes at 1440, 768 and
390 pixels, verify the full provider list and provider-details link, and record
the actual commit/image and environment-specific evidence in the table above.
Availability still depends on deployment configuration; displaying a provider
does not establish that its connection has been enabled or exercised.

If the display is incorrect, follow the existing
[rollback procedure](../operations/07-environments-and-release-management.md#rollback)
with the previous compatible Web image and cohort. This task needs no reverse
database migration. Record the actual rollback version and verification outcome.

## Production rollout, 2026-12-10

Production Web, API, worker and Skills scanner run main `37600df683e4c5b9632c2a20928057a2625a99f6` (image `sha256:b4354b753994`), built on the host and installed through `deploy/hetzner/release.sh` (swap and verify). Main CI for that commit succeeded ([run 48396289777](https://github.com/777genius/review-router-ai/actions/runs/48396289777)). Verification: one running container per role without restarts, runtime privilege checks passed, API `/ready` and `/health` 200, public landing page 200 with the provider labels (NVIDIA, GLM, Kimi, MiMo, DeepSeek) rendered. The 19-label and dark-theme visual checks were not repeated here. Staging was not exercised. Rollback and the preceding `ccefc78f` rollout are recorded in the [paired Action 247 record](2026-12-07-paired-action-247.md).
