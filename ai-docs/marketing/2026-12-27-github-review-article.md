# How to add AI review to a GitHub pull request without moving your CI

A pull request reviewer should fit the workflow your team already uses. With ReviewRouter, the hosted or self-hosted control plane helps configure the review, while the authorized review job runs in GitHub Actions. You choose a supported AI provider and inspect the setup workflow before enabling it.

Here is a practical first run on a repository you are authorized to configure.

1. Install the [ReviewRouter GitHub App](https://reviewrouter.org/) and select the repository. If your organization requires approval, ask an owner to approve the installation.
2. In the dashboard, choose a supported provider and follow the provider-specific connection instructions. Direct credentials can be stored in GitHub Actions secrets; Gateway and hosted account options have different custody boundaries.
3. Create the setup pull request. Read the workflow and permissions, then merge it only when you understand what it changes.
4. Open a small pull request and inspect the Actions run and posted review. Try a focused change such as adding an error branch to a function, and check whether the generated comments point to the right code and are useful to a human reviewer.

An AI finding is a hypothesis, not a merge decision. Verify it against the code and tests, and keep your existing human review and security controls. Results vary by model, repository and configuration.

## Know what leaves your infrastructure

The model provider receives the review context submitted by the job, potentially including code, diffs and prompts. ReviewRouter stores operational metadata and normalized findings, which can include source excerpts. In direct mode, credentials are managed in the GitHub Actions environment; managed Gateway and hosted credential modes use server-side custody and can process request context through backend services. See the [security model](https://reviewrouter.org/security) before enabling the integration on a sensitive repository.

The control plane is free to start under fair-use limits, but provider subscriptions, API usage and CI runners can have separate costs. Review the provider's account terms and the runner's access before choosing a configuration.

For the current steps, provider methods and troubleshooting, see the [getting-started guide](https://reviewrouter.org/getting-started). Teams that operate their own platform can also follow the [self-hosting guide](https://github.com/777genius/review-router-ai/blob/main/docs/operations/review-router-self-hosted-end-to-end.md).

---

Draft for publication after deployment. This is a walkthrough, not a claim that the example has been run or that ReviewRouter found a specific bug.
