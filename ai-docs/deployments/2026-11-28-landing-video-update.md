# Landing walkthrough video: deployment

- Task ID: `2026-11-28-landing-video-update`.
- Goal: the landing page plays the updated 47-second ReviewRouter walkthrough.
- Affected target: Web at `https://reviewrouter.org` and its Mux video asset.
- Implementation PR and exact commit: pending.
- Dependencies: reviewed source and the applicable release gates. Mux asset `9gf93658n00MQga7jbw9of4XJOcgQxGjvsOjq64Ymt4M` is ready with public playback ID `tOiEMS00iLuVtkCfCSgmtjYw00NCQYXh3QmdHJdnVuV3w`.
- Last updated: `2026-11-28`.

## Environment status

| Environment / target | Status    | Actual deployed version / image | Last verified (UTC) | Evidence / next step                                                     |
| -------------------- | --------- | ------------------------------- | ------------------- | ------------------------------------------------------------------------ |
| Staging / Web        | `pending` | Not verified                    | Not verified        | Select a qualified release target.                                       |
| Production / Web     | `pending` | Not verified                    | Not verified        | Upload and verify the asset; reconcile and qualify the shipping release. |

## Applicability and prerequisites

Replace the `homeHeroVideo.muxPlaybackId` with the verified public playback ID of the updated asset. Preserve the previous Mux asset and player behavior. This change alone needs no database migration or application configuration change. Before deployment reconcile installed versions and all applicable unfinished work for the exact shipping release; do not infer the fleet state from this record.

## Ordered rollout

1. Complete the Mux upload, wait for readiness, and verify the HLS stream, poster, duration and video content.
2. Update the playback ID, run focused frontend checks, complete review and required CI for the exact commit, and merge through the normal PR process.
3. Follow the [release process](../operations/07-environments-and-release-management.md) and applicable [Hetzner release procedure](../../deploy/hetzner/README.md) after reconciling the target environment and release batch.
4. Verify the deployed landing references the new asset and exercise playback and controls in a browser; record actual release and verification evidence.

## Verification and completion

Record the asset ID and playback ID, source commit, installed version and image, timestamps, public stream and poster results, and browser playback evidence. A local render or a merged PR alone does not prove deployment.

## Retry, partial completion, and rollback

Inspect the existing Mux upload and deployed state before retrying an uncertain operation. Retain the old asset. Roll back the playback reference through the normal release process, or use the retained image procedure if appropriate; reconcile any other changes in the release first.

## Execution log

| Time (UTC)       | Environment          | Operator   | Actual version / image                               | Step and observed result                                                                         | Next action                                           |
| ---------------- | -------------------- | ---------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| 2026-11-28 17:13 | Mux upload           | Codex      | Asset `9gf93658n00MQga7jbw9of4XJOcgQxGjvsOjq64Ymt4M` | Upload completed; Mux reports ready, 47 seconds, 1080p. Old v93 removed with user authorization. | Verify HLS and poster; qualify source and deployment. |
| Not executed     | Staging / production | Unassigned | Not verified                                         | Deployment and browser verification pending.                                                     | Complete prerequisites.                               |
