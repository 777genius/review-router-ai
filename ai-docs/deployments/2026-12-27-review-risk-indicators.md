# Review risk indicators

- Task ID: `2026-12-27-review-risk-indicators`.
- Goal: publish Merge risk and Security risk with a common 1–5 display scale, reviewed commit, evidence and an explicit insufficient-evidence state.
- Implementation: [Web and hosted publication #1173](https://github.com/777genius/review-router-ai/pull/1173), [publication and canary follow-up #1174](https://github.com/777genius/review-router-ai/pull/1174), [public Action #428](https://github.com/777genius/review-router/pull/428), [pairing #1175](https://github.com/777genius/review-router-ai/pull/1175).
- Release requirements: [Release And Git Flow](../operations/07-environments-and-release-management.md).
- Last updated: 2026-12-27.

| Environment / target           | Status    | Actual version / image                                                                                                                      | Evidence                                                                                                                                                                                                                                                                                    |
| ------------------------------ | --------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production Web/API/worker/scan | installed | `4ef691253b82423a544ce76fff98336cdf5ae349`, `sha256:187693b83a7cfe03a1fc452f3aed5c78fe4de1af055013d6b3fd46a572183298`                       | All four roles verified at this revision with zero restarts, ACL checks passed and `ready=200`. Both SVG layouts returned HTTP 200.                                                                                                                                                         |
| Production public Action       | deployed  | [`v1.0.251`](https://github.com/777genius/review-router/releases/tag/v1.0.251), `workflow-v1` at `51ed28d64b880d492e6a2705f4501f8c32ab6c90` | Producer registration and runtime digest read back before [channel promotion](https://github.com/777genius/review-router/actions/runs/52094046493).                                                                                                                                         |
| Production managed GitLab      | installed | `sha256:d3da7e96f3d299d82cfc3a5a84ceb29e20e1b6322c531040db4461c978503247`                                                                   | [Attested image](https://github.com/777genius/review-router-ai/actions/runs/52090314732) verified for the exact release source. Both selected managed branches were ready on this digest. The disposable projects were inaccessible to the current GitLab CLI session for a live MR canary. |
| Staging                        | pending   | Unverified                                                                                                                                  | No staging deployment is recorded.                                                                                                                                                                                                                                                          |

1. Serve `/review-risk/v1.svg` from production Web before publishing comments that reference it.
2. Release the public Action through its release workflow. Pin its exact SHA in control-plane CI and the managed GitLab engine. Qualify the resulting private main and attest the GitLab image.
3. Activate the approved producer and immutable image through the existing rollout and verify their readbacks before promoting `workflow-v1`.
4. Review one revision in each existing disposable GitHub and GitLab project. Verify both indicators, the reviewed SHA, evidence fallbacks, and the image through the provider. Verify the new summary on a new review.

The hosted GitHub publisher canary on [disposable PR #2](https://github.com/777genius/rr-selfhost-direct-v2-e2e-20260730t120036z/pull/2) verified both layouts through GitHub Camo, levels 5 and 4 from synthetic findings, the unavailable-image fallback, and an in-place repeat publication. The fixture comment was removed. The App-first canary also passed. Its App-authored comment shows Merge risk level 1 and Security risk with insufficient evidence, includes the exact reviewed head, and loads both indicators through GitHub Camo. [Comment](https://github.com/777genius/rr-codex-rotating-e2e/pull/153#issuecomment-8118180621) · [Workflow run](https://github.com/777genius/rr-codex-rotating-e2e/actions/runs/52094688322)

The final rollout used [exact main CI](https://github.com/777genius/review-router-ai/actions/runs/52086619564) and the [attested paired release](https://github.com/777genius/review-router-ai/actions/runs/52090601464). Production backup `20261227-110059F` completed successfully. No Prisma migrations were pending. Previous producer attestations and GitLab bindings remain available for already admitted reviews.

Preserve the legacy SVG route for existing comments. To roll back publishing, restore the previous producer and image using the [standard rollback](../../deploy/hetzner/README.md#rollback) and keep the old registry entries while builds can still reference them.

## Full-width panel follow-up

Hosted production deployed [`e91c66833645987927c5628cec6e114ec33801f6`](https://github.com/777genius/review-router-ai/pull/1177)
on December 27. The production image was
`sha256:adcb4db9b3960aaa41b408f3a06db1629b5da65592d4417c50f61bfef74f676f`.
All four roles reported the expected revision and zero restarts. API readiness
returned 200 and the runtime ACL checks passed. The public Web endpoint returned
1200×168 and 480×272 risk SVGs, and the landing page included both indicators.
The [public Action README](https://github.com/777genius/review-router/pull/429)
also documents the indicators and their evidence limits.

A [disposable GitLab pipeline](https://gitlab.com/777genius/reviewrouter-gitlab-smoke-mpsrmolc-til3f/-/pipelines/3252125876)
ran the signed release image and reached production session exchange. Production
returned `403 repository_not_registered`; the fixture did not publish an MR
summary. The original CI configuration was restored and the disposable MR was
closed.

## Combined banner follow-up

The production Web renderer at [`fe85e4ab`](https://github.com/777genius/review-router-ai/pull/1180)
returns one SVG with a risk footer and no vertical divider. Its 1200×448 and
480×632 variants passed through GitHub's image proxy. All four production roles
reported the expected revision with zero restarts and the readiness endpoint
returned 200. Existing standalone risk URLs also render without the divider.

A protected review on the disposable [GitLab merge request](https://gitlab.com/reviewrouter-gitlab-group-smoke-mptf4mlz-ucuex/reviewrouter-target-b/-/merge_requests/3)
ran the signed v1.0.251 image. The project was enrolled through the production
dashboard. The [publisher's note](https://gitlab.com/reviewrouter-gitlab-group-smoke-mptf4mlz-ucuex/reviewrouter-target-b/-/merge_requests/3#note_4581984627)
contains both risk indicators and the exact head `e9a598f2b9ab`.
The Codex result could not be confirmed, so both levels reported insufficient
evidence and the CI job finished incomplete. This verifies publication on
incomplete coverage. A completed review and delivery of the combined image
by the stable publishers remain separate verification steps.
