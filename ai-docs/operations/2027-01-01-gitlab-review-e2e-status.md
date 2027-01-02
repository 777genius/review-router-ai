# GitLab review E2E stand status — 2027-01-01

Continuation of [the GitHub live review](2027-01-01-github-review-e2e-status.md).
This is a disposable test stand on `workers-fsn1-01`; it is not production
qualification. The GitLab stand is now installed and reaches a merge-request
job, but no review has been authorized yet.

## What is up now

- Synthetic GitLab CE 19.7.0 guest (`rr-scm-gl-20261226`) and its dedicated
  runner guest (`rr-scm-runner-20261226`) were started again. Both use QEMU
  user networking with host forwards: `127.0.0.1:38541 -> 22` and
  `127.0.0.1:38543 -> 80` for GitLab, `127.0.0.1:38542 -> 22` for the runner.
  The previous `passt` units fail on this host with
  `unshare: Operation not permitted`, because
  `kernel.apparmor_restrict_unprivileged_userns = 1`; the `start3` scripts in
  both guest directories replace them. `/srv/workers/rr-scm-vm-20261226/stand-up.sh`
  brings the guests and the TLS proxy back up.
- The GitLab container inside the guest runs with
  `external_url 'https://gitlab-rr-e2e.176.9.7.209.sslip.io'`. Its data is
  intact: user `rrtester`, project 1 `rrtester/scm-managed-test`, the earlier
  OAuth applications and service accounts. The runner `gl-runner` in the
  runner guest was restarted with `url` pointed at the new hostname, and the
  project runner was re-activated (`Ci::Runner#active = true`,
  `run_untagged = true`).
- Caddy container `rr-scm-e2e-https` terminates TLS for three stable names
  (Let's Encrypt, certificate data kept in the `rr-scm-e2e-https-data` volume):
  - `gitlab-rr-e2e.176.9.7.209.sslip.io` -> `127.0.0.1:38543`
  - `rr-web-e2e.176.9.7.209.nip.io` -> `127.0.0.1:38583`
  - `rr-api-e2e.176.9.7.209.nip.io` -> `127.0.0.1:41143`
- The test stand containers (`rr-github-e2e-api/web/worker-c4688`) were
  recreated with the same image and mounts and these environment additions:
  the two `nip.io` public URLs, `REVIEW_ROUTER_GITLAB_INSTANCES_ENABLED=1`,
  `..._ALLOWED_USERS=all`, `..._DENIED_CIDRS=37.27.125.57/32`,
  `REVIEW_ROUTER_GITLAB_RUNTIME_IMAGE` (the 42ece762 runtime),
  `REVIEW_ROUTER_GITLAB_RUNTIME_RELEASE_BINDINGS_JSON`,
  `REVIEW_ROUTER_GITLAB_PROTECTED_REVIEW_ENABLED=true`,
  `GITLAB_CONNECTION_CLIENT_ID/SECRET` (the instance's own OAuth application)
  and `REVIEW_ROUTER_WEB_URL`. The runtime binding was aligned with the
  operator receipt mounted at `/run/rr-test/operator-receipt.json`: it now
  points at release `r01-test-6620d85-20270101` with action commit
  `6620d85baf80582f9a7d73ad89ee65c1a0dc26e6`, while the image digest stays
  `ghcr.io/777genius/review-router-gitlab-runtime@sha256:42ece7622811...`.
  This is a test fixture, not an attestation.
- The test GitHub App settings were moved to the stable names
  (callback, setup, webhook), and the stand was signed in through GitHub.

## What the flow reached

1. The instance was connected through `/setup/gitlab/instance` with the
   personal OAuth application registered by PAT and authorized by `rrtester`.
2. Project 1 was installed: provisioning completed, the managed branch
   `reviewrouter/managed-12099c1dbd2042b8aa75cba26d7629c9` was created with
   the protected CI configuration, CI variables, webhook
   (`https://rr-api-e2e.176.9.7.209.nip.io/webhooks/gitlab/i/e43be0bc.../1`)
   and a publisher credential. Leftover branches, CI variables, protected
   branch rules and the stale webhook of the older stand were removed first.
3. The new workspace `ReviewRouter Test` was given the Account Gateway
   profile and a `workspace:default` review configuration copied from the
   GitHub workspace; the repository identity was bound and the direct V2
   authority was activated (`ReviewMutationAuthority` is `v2_active` for
   `scm_repository_identity:b2694d1c-6cc0-4e01-a7e3-7430d4ae7cda`).
4. Merge request !4 (branch `e2e-review-1`, head
   `33d216ed30a29daafe9eaff7ab10f987fb787ac1`) was opened. The webhook was
   delivered, the intent `review-request-31a18b1a...` was created and
   pipeline 40 was dispatched on the managed branch.

## Remaining blocker

Job 38 (`reviewrouter:protected-review`, pipeline 40) ran on the dedicated
runner and failed with `gitlab_review_error`. The API log recorded
`GitLab review authorization denied { reason: 'admission_facts_changed' }`.
The intent then went to `terminal / dispatch_attempts_exhausted` because the
stand allows one dispatch attempt. The runtime image is the 2026-12-27 build,
so its protocol payload is likely older than what this candidate expects at
admission (a missing `modelTransport` or a mismatched producer release would
produce exactly this denial). Re-running needs a fresh MR and either a GitLab
runtime image built from the current candidate or an admission payload that
the deployed runtime can produce.

## Not done yet

- A successful GitLab review authorization and publication on an MR.
- The R01 matrix: second review on a changed neighbour line keeping the
  original discussion ID, and a third review after fixing the finding.
- Release checks (final CI) for the current candidate.

## Outcome — 2027-01-02: the live GitLab review works

The blocker above is resolved. Merge request !6 (`e2e-review-3`) went through
the whole protected-review path and published notes:

- first pass (clean file): summary note `## No findings`, pipeline 56 green;
- second pass with an obvious bug (`discount = total * pct`): DiffNote
  `🟡 Major` plus summary `Review updated: 1 new · 0 resolved · 1 confirmed open`;
- third pass changing only a neighbouring line: `0 new · 0 resolved · 1 confirmed open`
  — one DiffNote, the original discussion is reused;
- fix pass (`pct / 100.0`): a reply in the same discussion,
  `✅ ReviewRouter verified this fix`, summary `2 new · 0 resolved · 1 fix verified · 2 confirmed open`.
  The two new findings concern the neighbouring `round()` change.

What had to be fixed on the stand to get there:

1. **Runtime image protocol mismatch** — the 2026-12-27 runtime image bundled a
   CLI pinned to `schemaDigest` `71f316…`, while this candidate publishes
   `d6a6f323…`; the CLI rejected the (already accepted) authorize response and
   masked it as `gitlab_review_error`. Built a runtime image from the candidate's
   CLI and the pinned review engine (`engine commit a02d68a`), pushed it as
   `ghcr.io/777genius/review-router-gitlab-runtime@sha256:6acf615f0171…`, and
   pointed the stand env, bindings, `GitLabProjectProvisioning` and the managed
   branch `.gitlab-ci.yml` at it.
2. **Expired GitLab user authorization** — the OAuth token expired while the
   stand was down (`reconnect-required`); re-authorized through the UI, then
   repaired the project provisioning so the webhook scope returned `active` again.
3. **Account gateway dead after its Postgres crash** — `workers` capacity was
   consumed by stale rows (`account_gateway_fact_capacity`); raised the slot
   count and restarted the gateway, after which the runtime snapshot captured
   again (`RR_CAPTURE OK`).
4. **Related-target capability gate** — the synthetic operator receipt declared
   a `relatedTargetProfile` whose agents (1.13.1-rr.7) do not match the
   configuration's reviewer profile; removed `relatedTargetProfile` from the
   receipt fixture so checkout stops demanding the capability.
5. **Runner sandbox** — `bwrap` in the unprivileged engine process needs
   unprivileged user namespaces; enabled `kernel.apparmor_restrict_unprivileged_userns=0`
   and `kernel.unprivileged_userns_clone=1` on the runner guest.

Still not done: release checks (final CI) for the candidate; the stand's
receipt/runtime binding is a test fixture, not a formal attestation.
