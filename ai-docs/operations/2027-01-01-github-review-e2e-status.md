# GitHub review E2E status — 2027-01-01

This records a disposable GitHub test against the existing `workers-fsn1-01` host. It is not production qualification. The test used one selected repository, `777genius/rr-saas-fresh-e2e-20260601-github`, and an operator-owned test release fixture; the fixture is not a GitHub attestation.

## Results

- **PR #8**, run `53114512231`: authorization succeeded, but review execution ended `partial`. The API logged `model_dispatch_claim_required` at relay resolution, and the test Gateway recorded no requests or executions. The GitHub run ended in failure. Publication reconciliation ended `terminal_unknown`; this is not proof that no external effect occurred.
- **PR #10**, run `53120014929`: authorization succeeded, but both review work slots exhausted their single attempt and execution ended `partial`. The test Gateway recorded no requests or executions. A sanitized API log recorded `review_model_dispatch_claim_rejected`, phase `admission`, HTTP 409, normalized code `model_dispatch_unavailable`. The run was cancelled after the test repository was stopped to obtain its logs. The precise underlying rejection was not established by that log alone.
- Both test runs therefore failed to produce a verified end-to-end review. Do not treat successful authorization or an empty Gateway request table as a successful review.

The PR #8 run used the older API image. Before it, a separate PR #6 exposed an independently confirmed test configuration error: the frozen authorization allowed 16,384 output tokens while the relay allowed 8,192. The test API policy was subsequently set to 8,192 for new authorizations; the PR #6 frozen authorization remained unchanged. PR #6 also ended with publication `terminal_unknown`.

## Paused state

At the 10:01 UTC database readback, repository emergency stop was enabled at version 8 and the test worker was stopped. The global stop remained open at version 2; it was not changed for this pause. PR #6 and #8 publication attempts were `terminal_unknown`. PR #10 remained `publishing` with its summary operation `in_flight` and last safe code `publication_live_tuple_not_current`. No invocation lease was active. At that checkpoint the test API and stopped worker used the local image at revision `2188ef991075f734de46b1693cd1e70d3be91163`; their combined test-only registry retained both old and new producer entries.

Preserve the isolated test databases, receipts, credentials and logs while any publication outcome remains unresolved. A missing local receipt does not establish that an external publication did not happen. Reconcile against the exact test PR before replaying an effect; do not repeat the old runs to infer their outcomes.

The temporary GitHub App webhook was subsequently disabled; its installation and settings were retained for reconciliation. No new virtual machine was created for this batch.

A later local-only image build for API revision `d2cf0ec218ad02b3dca86c3b73651a19a70cfe3a` was stopped by the disk guard before image creation. It was not switched into the test stand. Its build log and source remain in the isolated test scratch. The API fix and its separately reported tests are not a completed live E2E or a deployment.

## Subsequent GitHub tests

The test API and worker were switched to a local-only derived image `sha256:b4525ced767164a88f257d36b0324cee186bb9b54f0a2f4489e2c473c565bd7c`, based on the retained `2188ef991` image and rebuilt from changed runtime sources at `a169cc68d`. This is a test fixture, not a full reproducible release image or production attestation. Action `6620d85baf80582f9a7d73ad89ee65c1a0dc26e6` was used with the operator-owned test registry. Before the tests, PR #10 reconciliation reached `terminal_unknown`; no unresolved publication was replayed.

- **PR #12**, run `53125083546`, head `078da794a36671090abe4672abbbdb301058f4e5`: execution ended `partial`; publication reached `terminal/succeeded` and the [test App comment](https://github.com/777genius/rr-saas-fresh-e2e-20260601-github/pull/12#issuecomment-8278856570) reported an incomplete review. The companion dispatch remains `effect_unknown`; Gateway recorded no request or execution for it. The frozen run deadline was approximately six hours after authorization, while the test Gateway run-control grant allowed 30 minutes. The other observed limits fit both the grant and profile, and owner, profile and consumer matched. The test-only grant was subsequently changed to the Gateway's allowed maximum of 21,600,000 ms for future runs; other grant fields and the old snapshot were preserved.
- **PR #13**, run `53126431453`, head `3545e3fd175e8deb6ce7436708b1cad32b496df0`: execution ended `partial`; publication reached `terminal/succeeded` and the [test App comment](https://github.com/777genius/rr-saas-fresh-e2e-20260601-github/pull/13#issuecomment-8279067468) reported an incomplete review. Gateway recorded one execution and one request. Sanitized Gateway events for that same request reported OpenAI HTTP 429 with `usage_limit_reached`. Usage observations recorded `dispatch_started` and `effect_unknown`; token counts and cost were unavailable. The request and companion dispatch remain `effect_unknown`: do not retry them or infer their external outcome from the 429 alone.

After PR #13, the test repository was stopped at version 12 and the test worker stopped. The global stop remained open at version 2. The temporary GitHub App webhook was disabled and the test-only tunnel stopped. Earlier `terminal_unknown` publications and PR #12 and #13 uncertain dispatches remain preserved. These tests establish that an incomplete-result comment can be published, but they do not establish a successful model review, GitLab E2E, production qualification or deployment.
