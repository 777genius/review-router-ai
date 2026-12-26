# Documentation

[Back to ReviewRouter](../README.md)

## Use ReviewRouter

- [Capabilities and limits](./capabilities.md)
- [AI providers and connection methods](./provider-connections.md)
- [PR comment commands and permissions](https://github.com/777genius/review-router#pr-comment-commands)
- [Review settings and Codex reconnect](./review-settings.md)
- [Self-hosting: guided installation and manual reference](./operations/review-router-self-hosted-end-to-end.md)
- [GitLab.com and self-managed GitLab](./capabilities.md#gitlab)
- [GitLab CI runtime](../deploy/gitlab/README.md)

## Develop and operate

- [Local development and checks](./development.md)
- [Hosted deployment](../deploy/README.md)
- [Self-hosted deployment reference](../deploy/self-hosted/README.md)
- [Self-hosted workflow contract](./operations/review-router-self-hosted-workflow-contract.md)
- [Review configuration CLI](./operations/review-configuration-operator-cli.md)
- [Release and git flow](../ai-docs/operations/07-environments-and-release-management.md)

## Architecture and deeper references

- [Privacy boundary](./privacy-self-hosted.md)
- [Self-hosting decision](./adr/ADR-review-router-self-hosted-control-plane.md)
- [Review v2 cutover](./operations/review-action-v2-cutover.md)
- [Earlier ReviewRouter/Codex investigation runtime](./architecture/review-investigation-implementation-status.md)
- [Earlier runtime's dependency-attested reuse](./architecture/dependency-attested-review-reuse.md)
- [Private PostgreSQL release rollout](./operations/private-pg17-release-rollout.md)
- [Private PostgreSQL authority decision](./adr/ADR-private-pg17-release-authority.md)
- [Engineering plans and contributor context](../ai-docs/README.md)

## Paradev implementation reference (2026-12-02; advisory)

[Central source-pinned research dossier](https://github.com/agent-teams-ai/engineering-research/blob/bac02d07ee3bce3a0b4b2efd318ce0510c9597e7/docs/competitors/competitor-watchlist.md#paradev-targeted-source-audit-2026-12-02) (PD-08/12/18). Study structured agent completion, review feedback and evidence handoff in the integrated product. Preserve source-backed verification and current Review Router/Task Verification ownership; no provider, classifier, memory or review-policy changes are admitted.

Reference only: inspected source and documented claims, no executed competitor benchmark or adoption. Reconcile current owner evidence, existing contracts and counterexamples before considering a change; no new implementation is authorized by this link.
