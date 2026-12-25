# Landing walkthrough video with GitLab sign-in: deployment

- Task ID: `2026-12-19-landing-video-gitlab`.
- Goal: the landing walkthrough shows GitHub and GitLab sign-in side by side, with the sign-in narration removed.
- Affected target: Web at `https://reviewrouter.org` and its Mux video asset.
- Implementation: [#1115](https://github.com/777genius/review-router-ai/pull/1115), merged as `a6e2a0dc`.
- Dependencies: Mux asset `BN9LW502sAYA01WdK7XbT02RaWnFCwJh001ZckgRg02tGEX00` is ready (47 seconds, 1080p top rendition) with public playback ID `9Qpn9EszeGs6100pvUAMBVrdl9wOAwuqe00q3lvh5nJpI`; HLS and poster answered 200 on 2026-12-19.
- Last updated: `2026-12-25`.

## Environment status

| Environment / target | Status      | Actual deployed version / image | Last verified (UTC) | Evidence / next step                                                                                                 |
| -------------------- | ----------- | ------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Staging / Web        | `pending`   | Not verified                    | Not verified        | Select a qualified release target.                                                                                   |
| Production / Web     | `installed` | RR `f8b25265`                   | 2026-12-25          | The home page serves the new playback ID. Browser playback is not verified; keep the previous Mux asset until it is. |

## Applicability and prerequisites

The change replaces `homeHeroVideo.muxPlaybackId` and two visual-check scripts that read the poster. No database migration or configuration change. The previous asset `9gf93658n00MQga7jbw9of4XJOcgQxGjvsOjq64Ymt4M` (playback ID `tOiEMS00iLuVtkCfCSgmtjYw00NCQYXh3QmdHJdnVuV3w`) must stay until production serves the new playback ID.

## Ordered rollout

1. Merge the playback ID change through the normal PR process.
2. Include it in the next Web release batch ([release process](../operations/07-environments-and-release-management.md)).
3. Verify the deployed landing plays the new stream and the poster loads.
4. Only then delete the previous Mux asset and record the deletion here.

## Verification and completion

Record release revision, timestamps, public stream and poster results and browser playback evidence. A merged PR alone does not prove deployment.

## Retry, partial completion, and rollback

Keep the previous asset until step 4. Roll back by restoring the old playback ID through the normal release process.

## Execution log

| Time (UTC)       | Environment | Operator | Actual version / image                                    | Step and observed result                                                                                     | Next action        |
| ---------------- | ----------- | -------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------ |
| 2026-12-19 00:00 | Mux upload  | Operator | Asset `BN9LW502sAYA01WdK7XbT02RaWnFCwJh001ZckgRg02tGEX00` | Upload ready. Oldest unused asset `reviewrouter-v95` removed to stay under the free plan limit of 10 assets. | Merge and release. |
