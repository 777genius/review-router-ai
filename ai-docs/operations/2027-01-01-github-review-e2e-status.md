# GitHub review E2E status — 2027-01-01

This records a disposable GitHub test against the existing `workers-fsn1-01` host. It is not production qualification. The test used one selected repository, `777genius/rr-saas-fresh-e2e-20260601-github`, and an operator-owned test release fixture; the fixture is not a GitHub attestation.

## Results

- **PR #8**, run `53114512231`: authorization succeeded, but review execution ended `partial`. The API logged `model_dispatch_claim_required` at relay resolution, and the test Gateway recorded no requests or executions. The GitHub run ended in failure. Publication reconciliation ended `terminal_unknown`; this is not proof that no external effect occurred.
- **PR #10**, run `53120014929`: authorization succeeded, but both review work slots exhausted their single attempt and execution ended `partial`. The test Gateway recorded no requests or executions. A sanitized API log recorded `review_model_dispatch_claim_rejected`, phase `admission`, HTTP 409, normalized code `model_dispatch_unavailable`. The run was cancelled after the test repository was stopped to obtain its logs. The precise underlying rejection was not established by that log alone.
- Both test runs therefore failed to produce a verified end-to-end review. Do not treat successful authorization or an empty Gateway request table as a successful review.

The PR #8 run used the older API image. Before it, a separate PR #6 exposed an independently confirmed test configuration error: the frozen authorization allowed 16,384 output tokens while the relay allowed 8,192. The test API policy was subsequently set to 8,192 for new authorizations; the PR #6 frozen authorization remained unchanged. PR #6 also ended with publication `terminal_unknown`.

## Paused state

At the 10:01 UTC database readback, repository emergency stop was enabled at version 8 and the test worker was stopped. The global stop remained open at version 2; it was not changed for this pause. PR #6 and #8 publication attempts were `terminal_unknown`. PR #10 remained `publishing` with its summary operation `in_flight` and last safe code `publication_live_tuple_not_current`. No invocation lease was active. The current test API and stopped worker use the local image at revision `2188ef991075f734de46b1693cd1e70d3be91163`; their combined test-only registry retains both old and new producer entries.

Preserve the isolated test databases, receipts, credentials and logs while any publication outcome remains unresolved. A missing local receipt does not establish that an external publication did not happen. Reconcile against the exact test PR before replaying an effect; do not repeat the old runs to infer their outcomes.

The temporary GitHub App webhook was subsequently disabled; its installation and settings were retained for reconciliation. No new virtual machine was created for this batch.

A later local-only image build for API revision `d2cf0ec218ad02b3dca86c3b73651a19a70cfe3a` was stopped by the disk guard before image creation. It was not switched into the test stand. Its build log and source remain in the isolated test scratch. The API fix and its separately reported tests are not a completed live E2E or a deployment.
