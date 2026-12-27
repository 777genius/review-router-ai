# Review risk indicators

- Task ID: `2026-12-27-review-risk-indicators`.
- Goal: publish Merge risk and Security risk with a common 1–5 display scale, reviewed commit, evidence and an explicit insufficient-evidence state.
- Implementation: [Web and hosted publication #1173](https://github.com/777genius/review-router-ai/pull/1173), [public Action #428](https://github.com/777genius/review-router/pull/428).
- Release requirements: [Release And Git Flow](../operations/07-environments-and-release-management.md).
- Last updated: 2026-12-27.

| Environment / target                        | Status    | Actual version / image                                                                                                | Evidence                                                                                                                                                                                                                 |
| ------------------------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Production Web/API/worker/scan              | installed | `abf2f38b954f62c89bbe4494b2eb61bcf2193c3e`, `sha256:2323b6d0a709a0a49af4d263a17f7bfec84610cebd6cb7eb891020e10d5499fa` | Production deployment completed. All four roles on the expected revision, zero restarts, ACL checks passed, `ready=200`. Both SVG layouts and the legacy SVG returned HTTP 200. A duplicate parameter returned HTTP 400. |
| Production public Action and managed GitLab | pending   | Candidate public release `v1.0.251`                                                                                   | Pending producer registration, runtime image and channel activation, and App-authored canaries.                                                                                                                          |
| Staging                                     | pending   | Unverified                                                                                                            | No staging deployment is recorded.                                                                                                                                                                                       |

1. Serve `/review-risk/v1.svg` from production Web before publishing comments that reference it.
2. Release the public Action through its release workflow. Pin its exact SHA in control-plane CI and the managed GitLab engine. Qualify the resulting private main and attest the GitLab image.
3. Activate the approved producer and immutable image through the existing rollout and verify their readbacks before promoting `workflow-v1`.
4. Review one revision in each existing disposable GitHub and GitLab project. Verify both indicators, the reviewed SHA, evidence fallbacks, and the image through the provider. Verify the new summary on a new review.

The hosted GitHub publisher canary on [disposable PR #2](https://github.com/777genius/rr-selfhost-direct-v2-e2e-20260730t120036z/pull/2) verified both layouts through GitHub Camo, levels 5 and 4 from synthetic findings, the unavailable-image fallback, and an in-place repeat publication. The fixture comment was removed. The separate App-first canary remains pending.

Preserve the legacy SVG route for existing comments. To roll back publishing, restore the previous producer and image using the [standard rollback](../../deploy/hetzner/README.md#rollback) and keep the old registry entries while builds can still reference them.
