# ReviewRouter

Open-source AI code review for GitHub pull requests and GitLab merge requests, powered by [OpenCodeReview](https://github.com/alibaba/open-code-review).
Run reviews in GitHub Actions or GitLab CI/CD with your own supported AI providers;
manage findings, models and review rules in one dashboard.

[Set up your reviewer now](https://reviewrouter.org) with a guided setup.

[Self-host](./docs/operations/review-router-self-hosted-end-to-end.md) · [GitLab setup and limits](./docs/capabilities.md#gitlab) · [Documentation](./docs/README.md)

Guides: [open-source AI code review](https://reviewrouter.org/ai-code-review/open-source) · [self-hosted setup](https://reviewrouter.org/ai-code-review/self-hosted) · [GitHub pull requests](https://reviewrouter.org/ai-code-review/github) · [GitLab merge requests](https://reviewrouter.org/ai-code-review/gitlab)

## Dashboard preview

<p align="center">
  <a href="https://reviewrouter.org/" title="Watch video">
    <img width="49%" alt="Play ReviewRouter product video — Watch video" src="./assets/readme-video-preview.svg" />
  </a>
  <img width="49%" alt="ReviewRouter usage: tokens, models and requests" src="./apps/web/public/landing/usage.webp" />
</p>
<p align="center">
  <img width="49%" alt="ReviewRouter review statistics" src="./apps/web/public/landing/statistics.webp" />
  <img width="49%" alt="ReviewRouter connected AI providers" src="./apps/web/public/landing/providers.webp" />
</p>
<p align="center">
  <img width="49%" alt="ReviewRouter repository setup and management" src="./apps/web/public/landing/repositories.webp" />
  <img width="49%" alt="ReviewRouter inline review comment on GitHub" src="./apps/web/public/landing/review-comment.webp" />
</p>

## ReviewRouter vs PR-Agent

**A specialized review engine, your existing AI accounts, and a shared review
platform.** ReviewRouter combines OpenCodeReview's deterministic review pipeline
with parallel reviewers, reusable team knowledge and centralized management.
Use supported subscription accounts or your own API keys; subscription
availability and usage remain subject to provider plans and authorization.

| Capability                   | ReviewRouter                                                                           | [PR-Agent](https://github.com/The-PR-Agent/pr-agent) |
| ---------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Review engine                | :white_check_mark: **OpenCodeReview: specialized tool-using agents**                   | Diff-based LLM review via LiteLLM                    |
| Codebase investigation       | :white_check_mark: **Agents read full files and search related code on demand**        | Preselected repository context                       |
| Large and complex PRs        | :white_check_mark: **Parallel related-file bundles with isolated context**             | Optional diff chunking                               |
| Review precision controls    | :white_check_mark: **File-specific rules, comment reflection and line positioning**    | Prompt guidance and output validation                |
| Independent reviewers        | :white_check_mark: **Run multiple models/accounts in parallel; require agreement**     | Model routing and fallback                           |
| Use your AI subscriptions    | :white_check_mark: **Codex and Claude account sign-in, plus supported coding plans**   | API-first access via LiteLLM                         |
| Persistent team memory       | :white_check_mark: **Hindsight: approved, scoped knowledge across reviews**            | Previous finding state and repository rules          |
| Review skills                | :white_check_mark: **Versioned, shareable skills and a dashboard catalog**             | Text skills and repository instructions              |
| MCP context tools            | :white_check_mark: **Approved remote tools for compatible review runtimes**            | No comparable tool-use loop in standard review       |
| Central management           | :white_check_mark: **One dashboard for repositories, AI accounts and review policies** | Repository configuration and PR comments             |
| Cost and review analytics    | :white_check_mark: **Track tokens, costs, history, severity trends and findings**      | Run-level output and reporting                       |
| Open source and self-hosting | Yes                                                                                    | Yes                                                  |

:white_check_mark: marks a ReviewRouter differentiator. The
[OpenCodeReview benchmark](https://github.com/alibaba/open-code-review#benchmark)
evaluates review quality, runtime and token usage on real pull requests against
general-purpose agents, not PR-Agent directly. Availability varies by provider
and deployment; see [capabilities and limits](./docs/capabilities.md).

Comparison based on PR-Agent's [review pipeline](https://github.com/The-PR-Agent/pr-agent/blob/e34269a5faca6de7c5ef29b0a8eee417ee3019d0/pr_agent/commands/pr_reviewer.py),
[skills implementation](https://github.com/The-PR-Agent/pr-agent/blob/e34269a5faca6de7c5ef29b0a8eee417ee3019d0/pr_agent/algo/skills_loader.py)
and [documented capabilities](https://github.com/The-PR-Agent/pr-agent/blob/e34269a5faca6de7c5ef29b0a8eee417ee3019d0/README.md).

**Trade-offs**

- Git platform coverage: ReviewRouter supports GitHub and GitLab. PR-Agent
  supports additional Git platforms.
- For a one-off review, PR-Agent's CLI can be quicker to set up; ReviewRouter's
  managed GitHub experience requires initial App and workflow approval.

## Features

### Memory, Skills and MCP

- **Memory (Hindsight).** Reuse approved workspace-, repository- and user-scoped
  rules, observations and exceptions when a memory backend is configured.
- **PR conversations.** On qualified interaction workflows, respond to inline
  review threads using the verified discussion. Authorized maintainer replies can
  also propose memory changes.
- **Memory controls.** Browse and add knowledge, retire outdated entries or
  request permanent forgetting. Workspace admins can require confirmation
  before AI memory changes.
- **Skills.** Create versioned Markdown review instructions, import/export
  `SKILL.md`, share across workspaces with permission and assign them to repositories.
  Each review captures its selected instructions.
- **Skills catalog.** Preview [Universal Agent Plugins](https://universal-agent-plugins.com/)
  skills, check static security results (optionally AI-assisted) and import
  reviewed text without installing third-party scripts.
- **MCP tools.** Connect remote HTTPS MCP servers, discover and approve tools,
  and select them for compatible reviews. Test Dashboard credentials in the UI;
  verify GitHub Secrets in the repository workflow. Built-in tools cover
  GitHub issues and docs.

### AI reviews

- **Inline code review.** Severity-rated, line-specific findings and summaries
  attached to the exact PR commit.
- **Merge risk and Security risk.** Review summaries show two separate
  1–5 indicators for the reviewed commit. Merge risk reflects the change and
  review context. Security risk reflects categorized security findings and
  shows “Insufficient evidence” when the review cannot support an assessment.
- **Multiple reviewers.** Choose models and accounts, run reviewers in parallel
  and require agreement before publishing inline findings.
- **AI providers and accounts.** Connect native Claude/Anthropic, Gemini,
  OpenAI/Codex, Grok, Kimi, GLM, MiniMax, DeepSeek, OpenRouter, NVIDIA Build
  and others through supported per-provider API keys, OAuth or imports.
  Availability depends on the deployment; see the matrix below.
- **Review settings.** Workspace defaults and per-repository overrides for models,
  reasoning effort, language, severity, comment limits and parallelism. Workspace
  admins also control automatic reviews of draft PRs.
- **PR descriptions.** Optionally generate or update descriptions with the
  configured primary reviewer.
- **Safe publication.** Stale runs cannot publish findings for newer code.
  Failed or incomplete review coverage is reported, not counted as success.

### Dashboard and insights

- **Review history.** Search pull requests by title, number or repository;
  filter by status and date, inspect previous runs and reruns, and open the source PR or MR.
- **Statistics.** Published reviews, distinct PRs and first-recorded issues by
  severity, with trends, top repositories and 7/30/90-day comparisons. Drill into
  individual findings and open their PRs.
- **Usage.** Provider attempts, known tokens and costs by provider, model
  and run, with filters and explicit coverage when data is missing.
- **Operations.** Repository health, queue failures, audit events,
  metadata-only diagnostics and workspace/repository access management.

### Setup and hosting

- **GitHub App setup.** Select repositories, create an inspectable setup PR
  for workflow changes and verify readiness in the dashboard.
- **AI finding discussions.** New qualified rotating Codex workflows enable
  suggest-only replies for the same-repository PR author by default; other
  commenters do not trigger paid AI discussion. Qualified managed Gateway
  workflows have an independent default. Opt out with repository variable
  `REVIEW_ROUTER_DISCUSSION_MODE=off`. Unsupported providers remain disabled,
  and earlier installed workflows change only after an approved setup PR.
- **Organization-wide checks.** In eligible GitHub organizations, configure a
  shared required workflow through GitHub Rulesets for selected or all repos.
  Requires a supported GitHub plan and organization permissions.
- **Code and credentials.** By default, checkout and tools run in GitHub Actions,
  repository credentials stay in CI, and the chosen AI provider receives review
  context. ReviewRouter stores results and operational metadata, not raw source files.
- **Hosting options.** Use the hosted service or
  [self-host with the guided Docker Compose installer](./docs/operations/review-router-self-hosted-end-to-end.md).

Availability varies by provider, installed workflows and deployment. See
[capabilities and limits](./docs/capabilities.md).

## Supported AI providers

Find your provider and choose the connection method supported by your account.
These options are available through managed native accounts **when enabled
by your deployment**; direct GitHub Actions setup supports a smaller subset.

| AI provider                                                                                                              | How to connect                                                                   |
| ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| <img src="./apps/web/public/provider-logos/claude.svg" width="20" height="20" alt="" /> **Claude (Anthropic)**           | API key; account sign-in (OAuth); setup token or session-assisted sign-in        |
| <img src="./apps/web/public/provider-logos/bedrock.svg" width="20" height="20" alt="" /> **Claude on Amazon Bedrock**    | AWS credentials; Bedrock API key                                                 |
| <img src="./apps/web/public/provider-logos/vertexai.svg" width="20" height="20" alt="" /> **Claude on Google Vertex AI** | Google Cloud service account                                                     |
| <img src="./apps/web/public/provider-logos/gemini.svg" width="20" height="20" alt="" /> **Gemini (Google)**              | API key; Google One, Code Assist or AI Studio sign-in                            |
| <img src="./apps/web/public/provider-logos/vertexai.svg" width="20" height="20" alt="" /> **Gemini on Vertex AI**        | Google Cloud service account; Vertex API key                                     |
| <img src="./apps/web/public/provider-logos/openai.svg" width="20" height="20" alt="" /> **OpenAI API**                   | OpenAI API key                                                                   |
| <img src="./apps/web/public/provider-logos/codex.svg" width="20" height="20" alt="" /> **Codex**                         | Browser/device sign-in; import tokens, session or auth.json; Agent Identity; PAT |
| <img src="./apps/web/public/provider-logos/grok.svg" width="20" height="20" alt="" /> **Grok**                           | API key; browser sign-in; token or SSO import                                    |
| <img src="./apps/web/public/provider-logos/antigravity.svg" width="20" height="20" alt="" /> **Antigravity**             | Browser sign-in; token import; approved-target API key                           |
| <img src="./apps/web/public/provider-logos/kimi.svg" width="20" height="20" alt="" /> **Kimi**                           | Pay-as-you-go API key; Kimi Code plan key                                        |
| <img src="./apps/web/public/provider-logos/glm.svg" width="20" height="20" alt="" /> **GLM**                             | Pay-as-you-go API key; Coding Plan key                                           |
| <img src="./apps/web/public/provider-logos/minimax.svg" width="20" height="20" alt="" /> **MiniMax**                     | Pay-as-you-go API key; M Plan key                                                |
| <img src="./apps/web/public/provider-logos/deepseek.svg" width="20" height="20" alt="" /> **DeepSeek**                   | API key                                                                          |
| <img src="./apps/web/public/provider-logos/opencode.svg" width="20" height="20" alt="" /> **OpenCode Go / Zen**          | Go API key; Zen API key                                                          |
| <img src="./apps/web/public/provider-logos/commandcode.svg" width="20" height="20" alt="" /> **Command Code**            | API key                                                                          |
| <img src="./apps/web/public/provider-logos/cline.svg" width="20" height="20" alt="" /> **Cline**                         | API key                                                                          |
| <img src="./apps/web/public/provider-logos/openrouter.svg" width="20" height="20" alt="" /> **OpenRouter**               | API key                                                                          |
| <img src="./apps/web/public/provider-logos/nvidia.svg" width="20" height="20" alt="" /> **NVIDIA Build**                 | API key                                                                          |
| <img src="./apps/web/public/provider-logos/mimo.svg" width="20" height="20" alt="" /> **MiMo Token Plan**                | Token Plan API key (existing ReviewRouter path)                                  |

See the [full provider guide](./docs/provider-connections.md) and
[public website table](https://reviewrouter.org/providers) for account-specific
requirements. Provider logos identify their respective brands; they do not
imply endorsement. Controlled integration tests do not guarantee that a
live paid account or model is available in every deployment.

## PR comment commands

With the **ReviewRouter Interaction** workflow installed, `/rr help`, `/rr status`
and `/rr review` work in the PR conversation; replies to a ReviewRouter
inline finding can use `/rr skip`, `/rr unskip`, `/rr explain`, `/rr fixed`
and `/rr suggest fix`.

- `/rr fixed` checks **one** existing finding against the current HEAD and
  reports whether it is fixed, still present or cannot be verified.
- `/rr suggest fix` may produce **one human-applied GitHub code suggestion**
  for a verified current changed line; it does not commit, push or resolve threads.

These two focused commands require a qualified managed Conversation Gateway,
an authorized repository maintainer, a same-repository PR and a direct reply
to the original verified inline finding. Publishing focused replies also
requires an eligible managed interaction caller with effective `discussion_mode: suggest`.
Qualified managed Gateway callers default to `suggest`; older reusable callers
can still default to `off` until configured. Repository variable
`REVIEW_ROUTER_DISCUSSION_MODE=off` disables published replies.
Provider and workflow availability vary; some standalone Action installs only
listen to inline review replies.
See the [complete command reference](https://github.com/777genius/review-router#pr-comment-commands)
for all supported commands, permissions, Memory options and limitations.

## Start with GitHub

1. [Install the GitHub App](https://reviewrouter.org) and select repositories.
2. Create and merge the review setup PR from the dashboard.
3. Connect a supported AI provider and open a pull request.

You approve the workflow changes before reviews begin. Provider usage counts
against your own subscription or API billing.

## Self-host

**Agent-first is the default.** On a Linux x64 server, prepare Docker
Compose v2, Git, curl, and Node.js 24.21+ or 26.10+. Point two DNS names
(e.g., `review.example.com` and `api.review.example.com`) to the server
and allow inbound ports 80/443. Default Memory also requires Python 3 and tar.

Give your coding agent shell access to that server and run:

```bash
bash -c 'installer=$(mktemp) && curl -fsSL https://raw.githubusercontent.com/777genius/review-router-ai/main/scripts/install-self-hosted.sh -o "$installer" && bash "$installer" "$@"; result=$?; rm -f "$installer"; exit "$result"' -- \
  --web-url https://review.example.com \
  --repo OWNER/REPOSITORY
```

Replace the example domain and repository. The API domain defaults to
`https://api.review.example.com`; configure its DNS record too.
The installer generates private credentials, starts services and HTTPS,
and returns **one JSON status** with the next action. It resumes without
rebuilding a healthy installation. Agent mode needs no interactive terminal;
to follow prompts yourself, add `--interactive` to the same command.

You still approve the GitHub App, connect the provider through **GitHub Secrets**,
and approve the workflow setup PR. In `--review-only` mode, install the canonical
workflow manually instead. Subscription-account Gateway is a separate service.
A running server is **not** proof of a completed AI review.

This moving-branch command is for evaluation. For production,
[pin an approved source commit](./docs/operations/review-router-self-hosted-end-to-end.md#agent-first-installation-default).
See [installation, resume and first-review steps](./docs/operations/review-router-self-hosted-end-to-end.md#guided-installation).

## Review engine

ReviewRouter uses [OpenCodeReview](https://github.com/alibaba/open-code-review).
Its [published benchmarks](https://github.com/alibaba/open-code-review#benchmark)
are upstream results, not independent ReviewRouter measurements.

## Current status

| Integration | What to expect                                                     |
| ----------- | ------------------------------------------------------------------ |
| GitHub      | App installation, setup PRs, inline review and a shared dashboard. |
| GitLab      | GitLab.com and self-managed GitLab, merge request discussions.     |
| Self-hosted | Guided Docker Compose installation on your infrastructure.         |

A self-managed GitLab needs a public HTTPS address and connects with an OAuth
application (GitLab 19.0+, recommended) or an access token (Basic setup, with
fewer protections). See [GitLab setup and limits](./docs/capabilities.md#gitlab).

ReviewRouter keeps a live progress comment on the pull request while a review
runs, on by default. See [capabilities and limits](./docs/capabilities.md) for
availability, the review runtime boundaries and privacy details.

## Learn more

- [Self-hosting guide](./docs/operations/review-router-self-hosted-end-to-end.md)
- [Review settings](./docs/review-settings.md)
- [Development and checks](./docs/development.md)
- [All documentation](./docs/README.md)

This repository contains the dashboard, API, worker and review orchestration.
The public GitHub Action entrypoint lives in
[777genius/review-router](https://github.com/777genius/review-router).

## Licensing

ReviewRouter original contributions are distributed under [Apache License 2.0](LICENSE). It uses [OpenCodeReview](https://github.com/alibaba/open-code-review) (also Apache-2.0); third-party components keep their separate notices. See [`NOTICE`](NOTICE), the bundled font license and the action's third-party license inventory.

[Open Source Alternative](https://opensourcealternative.dev/)
