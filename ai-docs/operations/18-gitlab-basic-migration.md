# GitLab Basic inventory and migration

This runbook implements the compatibility procedure in [the SCM plan, L0–L2](../plans/2026-12-26-scm-onboarding-and-managed-reviews.md#6-переход-с-basic).
The disposable Basic baseline, sibling check and pilot Managed cutover ran on
GitLab CE 19.7; two Managed reviews completed after the cutover. See the
[deployment evidence](../deployments/2026-12-26-scm-managed-reviews.md#gitlab-basic-baseline).
This historical pilot does not establish acceptance of the current revision.
The live consumer inventory remains open.
Keep Basic contracts available while consumers or supported runtime versions
remain unknown.

## L0: permitted metadata

Use an authorized project and workspace scope. Record an observation timestamp
in UTC, operator, source revision and references to evidence in a restricted
`tmp/` report. Use opaque project references in shared reports. For each
reference correlate instance, numeric project ID, workspace, owner, installation
and managed provisioning receipt, branch SHA/image digest, webhook, publisher
mode, latest activity, CLI version, and active/pending jobs. The same project ID
on two instances is two distinct projects. A repository row or missing managed
receipt alone cannot establish Basic.

Inspect the effective merged CI configuration, including project, parent-group
and instance includes. Record remote refs (`main`, tags, digest), local copies
and inherited jobs. Inspect variable **names, levels and purpose only**. Do not
export GitLab variable API payloads, credential files, tokens, values or raw job
logs. Record inaccessible evidence as unknown. A quiet observation window does
not establish that a public include or CLI contract has no consumers.

The offline helper classifies sanitized evidence and identifies unresolved
scopes/jobs. It performs no network calls, reads no environment credentials,
and changes no CI, database or tokens:

```sh
node scripts/gitlab-basic-inventory.mjs tmp/gitlab-basic-inventory.json
node --test scripts/gitlab-basic-inventory.test.mjs
```

Example input (synthetic, not evidence of an actual installation):

```json
{
  "version": 1,
  "projects": [
    {
      "reference": "disposable-project-1",
      "managed": "absent",
      "basic": "confirmed",
      "disabled": "absent",
      "jobs": "none",
      "scopesReviewed": true,
      "includesReviewed": true,
      "variables": [
        {
          "name": "CODEX_AUTH_JSON",
          "scope": "group",
          "otherConsumers": "unknown"
        }
      ]
    }
  ]
}
```

`managed`, `basic` and `disabled` accept `confirmed`, `absent`, `unknown`.
`confirmed` requires positive evidence for that path; `absent` means its
effective configuration and installation records were checked, not simply
that a record was missing. Set `disabled` to `confirmed` only after confirming
no new work can start through either path. `jobs` accepts `none`, `active`,
`pending`, `unknown`. Review both project and ancestor scopes before setting
`scopesReviewed`; review effective CI before setting `includesReviewed`.

Variable names are restricted to `REVIEWROUTER_GITLAB_TOKEN`, `CODEX_AUTH_JSON`,
`REVIEWROUTER_API_URL`, `REVIEWROUTER_ID_TOKEN_AUDIENCE`; scope is `project`,
`group` or `instance`, and `otherConsumers` is `yes`, `no` or `unknown`.
The helper rejects extra fields, including variable values. Never put secrets
in the input, including in the opaque `reference`. Keep detailed evidence
outside this format; the helper does not verify evidence or authorize deletion.

| Classification     | Required evidence                                                           | Disposition                                              |
| ------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------- |
| `managed`          | Managed confirmed, Basic absent, no confirmed disablement                   | Retain managed and shared dependencies                   |
| `basic`            | Basic confirmed, managed absent, no confirmed disablement                   | Retain until individually migrated                       |
| `mixed`            | Both paths confirmed                                                        | Reconcile handlers before another review                 |
| `unknown`          | Incomplete or contradictory evidence                                        | Obtain missing rights/evidence; retain contracts         |
| `disabled_remnant` | Both paths absent, disablement confirmed, no jobs, scopes/includes reviewed | Assess remaining references and ownership before cleanup |

No classification authorizes removal. The helper always emits
`removalAuthorized: false`. Its preservation list is conservative: API URL and
OIDC audience may be used by managed review; variables with unknown or known
other consumers must be preserved. Omission from that list is not a deletion
instruction.

## Source contract retention register

As of this implementation, external consumers have not been enumerated.
The maintainer owns code retirement; the installation owner owns evidence and
project consent. All entries below are retained. A shorter log lookback cannot
close this register.

| Surface                                                                                                                                                                                                          | Consumers and reason to retain                                                                                    | Retirement condition                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [`deploy/gitlab/reviewrouter.yml`](../../deploy/gitlab/reviewrouter.yml), remote `main`, runtime `:v1` and pinned images                                                                                         | Public Basic includes and existing control projects; changing `main` can affect users immediately after merge     | Enumerate external and local includes; migrate supported consumers and verify version recovery         |
| [`reviewrouter-gitlab-review.ts`](../../packages/features/review-publishing/src/interface/cli/reviewrouter-gitlab-review.ts), including `--model-output`                                                         | Basic execution plus shared artifact/publication behavior and existing runtime versions                           | Separate Basic-only code from shared consumers; preserve CLI compatibility for supported images        |
| [`register-gitlab-integration-routes.ts`](../../packages/features/gitlab-integration/src/interface/http/register-gitlab-integration-routes.ts), `/api/gitlab/install/v1/*` and `/api/gitlab/action/v1/publisher` | Existing operator/control-project provisioning and publisher exchange; publisher is also needed by protected jobs | Inventory every route and runtime consumer; preserve protected authorization and shared operator flows |
| [`seed-codex-gitlab-auth.sh`](../../scripts/seed-codex-gitlab-auth.sh), `/install/codex-gitlab`                                                                                                                  | Project/group-scoped Basic credential setup and installed copies                                                  | Confirm no supported consumers; document credential revocation and remaining group users               |
| [`gitlab-basic-setup.tsx`](../../apps/web/src/features/source-connections/interface/components/setup/gitlab/gitlab-basic-setup.tsx), Basic install adapters and tests                                            | Existing/manual setup compatibility; replacement and external acceptance unverified                               | Stop new creation only once replacement is verified; keep existing contracts until migration evidence  |

Do not redirect an old publisher endpoint to Gateway or interpret a Basic
connection as permission to spend workspace funds. Basic executes project CI
with project credentials; managed reviews obtain model access through Account
Gateway. The one-use installer token is not stored and cannot be recovered for
migration.

The CLI is demonstrably shared: the protected template in
[`gitlab-protected-review-config.ts`](../../packages/features/gitlab-integration/src/domain/gitlab-protected-review-config.ts)
also invokes `reviewrouter-gitlab-review`, and
[`Dockerfile`](../../deploy/gitlab/Dockerfile) builds that entrypoint. Preserve
its managed dispatch and tests while separating any Basic-only code. Record
the exact configured include URL: the default in
[`gitlab-installation.ts`](../../packages/features/gitlab-integration/src/domain/gitlab-installation.ts)
still uses the `review-router-ai` repository name. Do not normalize that alias
away when checking external references or assume it has no consumers.

## L1: move one project

1. Verify instance/version, top-level namespace owner, project role, workspace,
   model/profile and funding owner, project service-account availability,
   protected runner, webhook/branch rights and managed image support. Preserve
   the compatible path if any requirement cannot be met. Obtain fresh owner
   consent for installation and account usage.
2. Save non-secret references to original CI commits/paths, effective includes,
   variable scope and shared consumers, pending/running jobs and supported
   runtime versions. Define restoration from that revision with valid access.
   Rehearse on an existing disposable project before moving real consumers.
3. Stop **new Basic jobs for this project** through its effective CI
   configuration. ReviewRouter pause alone does not stop Basic. Drain running
   jobs and reconcile unknown publication/model effects before continuing.
   Review inherited includes to ensure a second handler cannot start.
4. Install the managed path using confirmed OAuth. Verify actual branch SHA,
   digest, webhook, workspace, publisher identity and model/funding policy.
   Enable one controlled MR only after confirming that the old handler is off.
   Check one model execution/publication path and expected spend. On a new MR
   revision, verify existing open discussion IDs are preserved.
5. After proven success, retire only the project's Basic CI configuration.
   Check the four variables above at every scope; preserve shared API/audience
   values and any group variable used by neighbors. Revoke only tokens owned
   exclusively by the retired installation, with authority to do so.
6. If failure occurs before switching, leave the old path. After switching,
   stop new managed runs, reconcile all effects and restore old CI only when
   safe and its credentials remain valid. Never recreate revoked credentials.
   Otherwise keep reviews stopped and record the exact repair required.

The disposable pilot hit two guards before publisher creation. Its Basic
inventory was scoped to the project but stored the parent namespace path.
Managed installation requires the full project path. It also requires
existing project-level ReviewRouter variables and publisher files to be
reconciled. These errors call for checking the existing installation with
its owner. Preserve the old CI revision and its ability to run until there
is a project-specific handover with a tested rollback.

For a singleton Basic installation recorded at the parent path, the operator
can prepare the inventory after step 3 on schema 000208 or later. Confirm
the exact project scope and that no new Basic jobs can start before running
this operation. Use the database maintenance identity. The arguments are
the canonical source origin, the workspace ID, the GitLab project ID,
the GitLab installation row ID and the repository connection row ID.

```sh
psql -X "$REVIEWROUTER_OPERATOR_DATABASE_URL" \
  -v direction=prepare \
  -v instance="$GITLAB_SOURCE_ORIGIN" \
  -v workspace="$REVIEWROUTER_WORKSPACE_ID" \
  -v project="$GITLAB_PROJECT_ID" \
  -v installation="$REVIEWROUTER_INSTALLATION_ID" \
  -v repository="$REVIEWROUTER_REPOSITORY_CONNECTION_ID" \
  -f scripts/gitlab-basic-transition.sql
```

The operation only changes the path on the existing installation. It preserves
the connection, workspace and SCM identity, including when Basic has yet to
receive a canonical identity. It refuses sibling projects, a conflicting
identity or a Managed provisioning receipt. A repeat with the same scope after
a successful move is safe before Managed provisioning begins.

The GitLab configuration and credentials are unchanged by this operation.
Before opening the Managed installer, reconcile the conflicting project-level
variables and publisher files. Preserve valid rollback access separately from
the CI environment and leave shared group variables in place. If stopping
before any Managed receipt exists, run the same command with
`direction=restore` before restoring the earlier CI. If a Managed attempt
exists, use its repair procedure to reconcile external effects first. The
script deliberately refuses to roll back over a Managed receipt.

## L2 and acceptance evidence

Retire creation UI, Basic-only commands/handlers and public template/image
contracts in separate, verified stages. For each surface record owner,
supported versions, all known references, decision and evidence. Keep code and
tests shared with managed review or operator tooling. Verify links and restore
configuration from a prior revision before removing a public path.

R09 requires a verified Basic review **before** switching, the L1 transition,
one handler and the correct funding path afterwards, plus an unchanged
neighboring project that depends on a group variable. Record each environment
and revision separately as `pass`, `fail`, `blocked`, or `not applicable` with
evidence and next step. Unit tests of the helper establish conservative
classification, not a live transition or consumer absence.
