# Capabilities and limits

[Back to README](../README.md)

This page distinguishes **implemented features** from **verified rollout**.
Availability depends on the installed version, provider, configuration and
recorded data coverage. See the [deployment registry](../ai-docs/deployments/README.md)
for current environment-specific status.

## Review and configuration

- GitHub App installation, repository sync, setup PRs, review publication,
  repository health and audit views are implemented.
- Direct CI review workflows offer specific Codex subscription, Claude Code,
  OpenRouter, Kimi Code and MiMo Token Plan authentication. Separately, the
  managed Native/Gateway catalog implements additional provider/method
  profiles, including direct OpenAI API keys (not Codex subscription auth).
  These methods must be mounted and permitted by the deployment; see the
  [provider connection matrix](./provider-connections.md).
- Reviews support multiple providers, configurable parallelism and an agreement
  threshold for inline comments. Model, effort, language, comment and severity
  settings can inherit workspace defaults or be overridden per repository.
- Exact-revision authorization and publication checks guard against stale runs.
- Organization-wide GitHub required workflows are supported for selected or all
  repositories when organization rulesets, account plan and admin permissions
  are available. GitHub Free organizations are not eligible.
  See the [ruleset implementation](../packages/features/org-ruleset-provisioning/src/application/use-cases/request-org-ruleset-provisioning.ts).

Sources: [provider catalog](../packages/features/review-providers/src/domain/provider-catalog.ts),
[configuration schema](../packages/features/review-config/src/domain/review-configuration.ts),
[Review v2 contract](./operations/review-action-v2-cutover.md).

## Feature availability

| Feature           | Availability and limits                                                                                                    | Rollout                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Memory            | Approved scoped knowledge; enabled with a configured, qualified Hindsight backend unless explicitly disabled.              | [setup][memory]         |
| PR conversations  | Full-thread replies and automatic learning require a separately qualified interaction runtime, Gateway, account and model. | [status][conversations] |
| Skills            | Versioned text instructions, sharing, assignments and checked imports; production text-only E2E verified.                  | [status][skills]        |
| MCP context tools | Approved remote HTTPS tools for compatible OCR/Gateway; two-reviewer canary verified.                                      | [status][mcp]           |
| Statistics        | PRs, reviews, issues and trends; completeness requires verified capture and reconciliation.                                | [status][statistics]    |
| Review history    | GitHub v2 review runs, filters and reruns; production capture since activation, no historical backfill.                    | [status][history]       |
| Usage             | Provider/model/run attempts, known tokens and costs; coverage-aware, rollout verification ongoing.                         | [status][usage]         |

[memory]: ../packages/features/memory/README.md#default-enablement
[conversations]: ../ai-docs/deployments/2026-10-29-conversational-memory.md
[skills]: ../ai-docs/deployments/2026-10-28-skills-catalog.md
[mcp]: ../ai-docs/deployments/2026-11-01-reviewer-v4-mcp.md
[statistics]: ../ai-docs/deployments/2026-10-29-statistics-history-followthrough.md
[history]: ../ai-docs/deployments/2026-10-28-review-history.md
[usage]: ../ai-docs/deployments/2026-10-29-statistics-history-followthrough.md

Full PR comment command reference (including `/rr fixed` and
`/rr suggest fix`): [ReviewRouter Action README](https://github.com/777genius/review-router#pr-comment-commands).

Features in source are not necessarily active in every hosted workspace.

## Hosting and data

**Default GitHub mode:** checkout, tools and review execution stay in GitHub
Actions. The configured AI provider receives review context. The control plane
handles identities, revisions, findings, summaries, publication and operational
metadata; it does not receive raw source files or provider credentials by default.
See the [privacy boundary](./privacy-self-hosted.md).

**Self-hosted:** The guided installer configures web, API, worker, PostgreSQL,
migrations, HTTPS and release registration. Operators prepare DNS, complete
GitHub App and provider onboarding, and merge the repository's workflow setup PR.
The installer checks readiness and repository activation; verify the first live
review with a test pull request.
See the [installation guide](./operations/review-router-self-hosted-end-to-end.md#guided-installation).

## GitLab

ReviewRouter supports GitHub, GitLab.com and self-managed GitLab. Reviews are
published as merge request discussions and run in GitLab CI/CD.

**GitLab.com:** connect your GitLab account and set up a project from the
repositories page; no application registration is needed. Automatic reviews
currently require a GitLab-hosted runner.

**Self-managed GitLab** must be publicly reachable over HTTPS: a DNS name on
port 443, a certificate from a public authority, no redirect and no path in the
address. Private-network instances are not supported. The instance and runners
must also reach `raw.githubusercontent.com` and `ghcr.io`, and runners must
reach the ReviewRouter API. Reviews run on your runners, and their
administrators can access the review credentials. Enter the address on
`/setup/gitlab/instance`, then choose one of two methods.

### OAuth application (recommended)

- **Needs:** GitLab 19.0 or newer; a confidential application (user, group or
  instance-wide) with the `api` and `read_api` scopes and the redirect URI shown
  on the setup page; Maintainer or Owner access to the project, after an Owner
  of its top-level group has connected ReviewRouter; pipeline variable overrides
  disabled and the default CI configuration path in the project; an AI provider
  connected to the workspace.
- **Does:** protected review on a managed review branch, one service account per
  project, publisher token rotation and "Repo access" by GitLab role.
- **Limits:** GitLab Free allows 100 service accounts per instance, and you can
  register up to 3 instances.

Protected review on a Docker runner needs `privileged = true` under
`[runners.docker]`. This weakens runner isolation: a privileged job can take over
the runner host. Use a dedicated runner on a dedicated host; project setup has
an optional runner tag that pins the review job to it. See
[runner requirements](../deploy/gitlab/README.md#protected-review-needs-a-privileged-docker-runner).

### Access token (Basic setup)

Existing Basic installations use project CI credentials. Workspace AI settings
do not establish their model access or funding source. Moving to protected
managed review requires fresh owner consent and a project-by-project switch;
pausing ReviewRouter alone does not disable the Basic CI job. Existing public
templates and CLI contracts remain available while consumers are unverified.
See the [inventory and migration procedure](../ai-docs/operations/18-gitlab-basic-migration.md)
for checks, shared group variables and recovery. Live migration acceptance is
not established by the presence of implementation or unit tests.

- **Needs:** a workspace you administer; an access token that can configure the
  selected projects, used only for the setup request and not stored; a separate
  project or group token limited to those projects, saved in GitLab CI/CD
  variables; your Codex credential, added with the command the setup shows.
- **Does:** adds the CI job with `include: remote`, directly or through a setup
  merge request, and publishes review comments.
- **Does not:** run protected review, update the review branch automatically,
  rotate tokens or offer "Repo access" by GitLab role. The review token is
  visible to people who can edit CI in the project.

GitHub-specific OIDC, App publication and workflow instructions do not apply to
GitLab. See the [GitLab runtime reference](../deploy/gitlab/README.md).

## Deployment-specific and legacy capabilities

GitHub live-progress comments are on by default for every repository.
`REVIEW_ROUTER_HOSTED_PROGRESS_COMMENT_WRITES=0` turns them off and
`REVIEW_ROUTER_PROGRESS_REPOSITORIES` can limit them to an allow-list. Failed
progress publication must not block a final review. See the
[progress rollout guide](./operations/live-review-progress-rollout.md).

The default OpenCodeReview path runs separately from the earlier
ReviewRouter/Codex investigation runtime. ReviewRouter's independent critics
and dependency-attested cross-revision replay belong to that earlier runtime
and retain its activation requirements. See the
[runtime selection](https://github.com/777genius/review-router/blob/main/src/review-orchestration/infrastructure/production-t0-review-runner.ts),
[earlier investigation status](./architecture/review-investigation-implementation-status.md)
and [reuse contract](./architecture/dependency-attested-review-reuse.md).
Those historical rollout controls do not govern ordinary OpenCodeReview reviews
or approved-memory retrieval. Dated deployment observations describe the
environment recorded at that time.

Payments, enterprise SSO and broader support/admin tooling remain product work.
This repository documents a local development environment and an operator CLI,
not a general local-code-review command.
