import { gitLabRunnerTagPattern } from "@reviewrouter/shared/scm";

/**
 * Standalone protected-pipeline configuration. The installer must merge its
 * header and job with the project's existing CI, then attest the effective
 * job before allowing a protected dispatch. This renderer does not do that.
 */
export const gitLabProtectedReviewEnvironment = "reviewrouter-protected";
export const gitLabProtectedReviewJobName = "reviewrouter:protected-review";

export function renderGitLabProtectedReviewCiConfig(input: {
  readonly runtimeImage: string;
  /** Pins the job to a self-managed runner with this tag. */
  readonly runnerTag?: string | undefined;
}): string {
  if (
    !/^ghcr\.io\/777genius\/review-router-gitlab-runtime@sha256:[a-f0-9]{64}$/u.test(
      input.runtimeImage,
    )
  )
    throw new Error("gitlab_protected_runtime_image_invalid");
  const { runnerTag } = input;
  if (
    runnerTag !== undefined &&
    !new RegExp(`^${gitLabRunnerTagPattern}$`, "u").test(runnerTag)
  )
    throw new Error("gitlab_runner_tag_invalid");
  return [
    "spec:",
    "  inputs:",
    "    reviewrouter_mr_iid:",
    "      type: string",
    "      default: ''",
    "      regex: '^$|^[1-9][0-9]*$'",
    "    reviewrouter_head_sha:",
    "      type: string",
    "      default: ''",
    "      regex: '^$|^[a-f0-9]{40}$'",
    "    reviewrouter_target_branch_b64:",
    "      type: string",
    "      default: ''",
    "      regex: '^$|^[A-Za-z0-9_-]{1,1000}[A-Za-z0-9_-]{0,366}$'",
    "    reviewrouter_target_sha:",
    "      type: string",
    "      default: ''",
    "      regex: '^$|^[a-f0-9]{40}$'",
    "    reviewrouter_merge_base_sha:",
    "      type: string",
    "      default: ''",
    "      regex: '^$|^[a-f0-9]{40}$'",
    "    reviewrouter_request_id:",
    "      type: string",
    "      default: ''",
    "      regex: '^$|^review-request-[a-f0-9]{64}$|^(review-request-)?[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'",
    "---",
    `${gitLabProtectedReviewJobName}:`,
    `  image: '${input.runtimeImage}'`,
    ...(runnerTag === undefined ? [] : ["  tags:", `    - '${runnerTag}'`]),
    "  inherit:",
    "    default: false",
    "    variables: false",
    "  environment:",
    `    name: ${gitLabProtectedReviewEnvironment}`,
    "  dependencies: []",
    "  timeout: 30m",
    '  resource_group: "reviewrouter-review-$[[ inputs.reviewrouter_mr_iid ]]"',
    "  rules:",
    `    - if: '$CI_PIPELINE_SOURCE == "api" && $CI_COMMIT_REF_PROTECTED == "true" && "$[[ inputs.reviewrouter_request_id ]]" != ""'`,
    "      when: on_success",
    "    - when: never",
    "  variables:",
    '    GIT_DEPTH: "0"',
    '    GIT_SUBMODULE_STRATEGY: "none"',
    '    GIT_LFS_SKIP_SMUDGE: "1"',
    '    REVIEWROUTER_SCM_PROVIDER: "gitlab"',
    '    REVIEWROUTER_FINDINGS_ARTIFACT_PATH: "reviewrouter-findings.json"',
    '    REVIEWROUTER_CHANGE_REQUEST_EXTERNAL_ID: "$[[ inputs.reviewrouter_mr_iid ]]"',
    '    REVIEWROUTER_HEAD_SHA: "$[[ inputs.reviewrouter_head_sha ]]"',
    '    REVIEWROUTER_TARGET_BRANCH_B64: "$[[ inputs.reviewrouter_target_branch_b64 ]]"',
    '    REVIEWROUTER_TARGET_SHA: "$[[ inputs.reviewrouter_target_sha ]]"',
    '    REVIEWROUTER_MERGE_BASE_SHA: "$[[ inputs.reviewrouter_merge_base_sha ]]"',
    '    REVIEWROUTER_REQUEST_ID: "$[[ inputs.reviewrouter_request_id ]]"',
    "  before_script: []",
    "  after_script: []",
    "  id_tokens:",
    "    REVIEWROUTER_ID_TOKEN:",
    "      aud: $REVIEWROUTER_ID_TOKEN_AUDIENCE",
    "  script:",
    "    - reviewrouter-gitlab-fetch-merge-request",
    "    - reviewrouter-gitlab-review",
    "  artifacts:",
    "    when: always",
    "    paths:",
    "      - reviewrouter-findings.json",
    "    expire_in: 7 days",
    "",
  ].join("\n");
}
