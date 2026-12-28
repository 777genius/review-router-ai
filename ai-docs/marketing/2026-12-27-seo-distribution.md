# ReviewRouter search and distribution notes

Search Console, QuantJumpPro domain property, inspected 27 December 2026: 1 click and 153 impressions for 5–25 December; average position 37.4. These are a small, mixed-intent sample, not search-volume estimates. Examples shown included unrelated OpenRouter queries. Sitemap was successfully processed with 10 discovered pages. Many of the 11 crawled-not-indexed examples were assets or API endpoints, so treat the list URL by URL rather than attempting to index everything.

Search-result review found existing solutions framing their products around open-source/self-hosted review and GitHub pull requests or GitLab merge requests, including [Kodus](https://github.com/kodustech/kodus-ai), [OpenRabbit](https://github.com/aryanbrite/openrabbit), and [ReviewGate](https://reviewgate.dev/). Those results support testing the topics, not a claim about search volume or ranking. ReviewRouter guides focus on practical setup, execution and credential boundaries, provider costs, and mode-specific limitations.

## Distribution candidates after deployment

- The control-plane README links to the four guides, and the GitHub repository already points its homepage to reviewrouter.org. Verify the new URLs are live before distributing them externally.
- GitHub's public Action repository is [777genius/review-router](https://github.com/777genius/review-router). Verify its current Marketplace listing and release requirements before changing or publishing an Action listing; the repository's existence does not prove a Marketplace listing exists.
- [awesome-ai-code-review](https://github.com/ianwieds/awesome-ai-code-review) is a relevant directory to evaluate. Read its contribution rules and recent activity, check whether ReviewRouter is already listed, and submit only if eligible. Do not describe a submission as accepted before maintainers merge it.
- A technical publication can use the GitHub or GitLab guide as its source: describe the setup PR or merge request, where the runner executes, what the model provider receives, how to inspect the result, and the relevant costs and limitations. Do not assert an unmeasured speed or quality gain.

No external directory submission or Marketplace publication is recorded by this document.
