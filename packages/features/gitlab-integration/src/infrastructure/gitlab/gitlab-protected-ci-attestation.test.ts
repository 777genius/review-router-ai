import { describe, expect, it } from "vitest";
import { renderGitLabProtectedReviewCiConfig } from "../../domain/gitlab-protected-review-config";
import { mergeGitLabProtectedReviewCi } from "./gitlab-protected-ci-merge";
import { attestGitLabProtectedReviewJob } from "./gitlab-protected-ci-attestation";

const runtimeImage = `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`;
const rootContent = mergeGitLabProtectedReviewCi({
  runtimeImage,
  existingContent: "stages: [test]\n.hidden:\n  script: echo template\n",
}).content;
const mergedYaml = renderGitLabProtectedReviewCiConfig({ runtimeImage })
  .split("\n---\n")[1]!
  .replace(
    /\$\[\[ inputs\.(?:reviewrouter_mr_iid|reviewrouter_head_sha|reviewrouter_target_branch_b64|reviewrouter_target_sha|reviewrouter_merge_base_sha|reviewrouter_request_id) \]\]/gu,
    "",
  );

describe("protected GitLab job attestation", () => {
  it("accepts only the exact root and effective job with default inputs", () => {
    expect(() =>
      attestGitLabProtectedReviewJob({ rootContent, mergedYaml, runtimeImage }),
    ).not.toThrow();
  });
  it("rejects another job even when its environment is different", () => {
    expect(() =>
      attestGitLabProtectedReviewJob({
        rootContent,
        mergedYaml: `${mergedYaml}\nrelease:\n  script: echo ok\n  environment: staging\n`,
        runtimeImage,
      }),
    ).toThrow("gitlab_protected_ci_attestation_invalid");
  });
  it("rejects a runnable job in the root even if lint omitted it", () => {
    const withDeploy = mergeGitLabProtectedReviewCi({
      runtimeImage,
      existingContent: "deploy:\n  script: echo deploy\n",
    }).content;
    expect(() =>
      attestGitLabProtectedReviewJob({
        rootContent: withDeploy,
        mergedYaml,
        runtimeImage,
      }),
    ).toThrow("gitlab_protected_ci_attestation_invalid");
  });
  it.each([
    "include: https://example.test/ci.yml\n",
    "include:\n  - project: group/templates\n    ref: main\n    file: /ci.yml\n",
    "include:\n  - local: /ci.yml\n",
    "include:\n  - component: gitlab.com/group/project/component@main\n",
  ])(
    "rejects an include whose transitive contents are not bound to the root SHA",
    (include) => {
      const includedRoot = mergeGitLabProtectedReviewCi({
        runtimeImage,
        existingContent: `${include}\nbuild:\n  script: echo build\n`,
      }).content;
      expect(() =>
        attestGitLabProtectedReviewJob({
          rootContent: includedRoot,
          mergedYaml,
          runtimeImage,
        }),
      ).toThrow("gitlab_protected_ci_attestation_invalid");
    },
  );
  it.each([
    {
      rootContent: rootContent.replace(
        "reviewrouter_head_sha:",
        "reviewrouter_other_sha:",
      ),
    },
    {
      mergedYaml: mergedYaml.replace(
        "reviewrouter-gitlab-review",
        "untrusted-command",
      ),
    },
    {
      mergedYaml: mergedYaml.replace(
        "  dependencies: []",
        "  dependencies: [untrusted-job]",
      ),
    },
    {
      mergedYaml: mergedYaml.replace(
        "    variables: false",
        "    variables: true",
      ),
    },
    { mergedYaml: `${mergedYaml}\nreviewrouter:review:\n  script: unsafe\n` },
    {
      mergedYaml: `${mergedYaml}\nother:\n  script: unsafe\n  environment: reviewrouter-protected\n`,
    },
    {
      mergedYaml: `${mergedYaml}\nother:\n  script: unsafe\n  environment:\n    name: '$OTHER_ENVIRONMENT'\n`,
    },
    {
      mergedYaml: `${mergedYaml}\n.hidden:\n  environment: reviewrouter-protected\n`,
    },
    {
      mergedYaml: `${mergedYaml}\nreviewrouter:protected-review:\n  script: unsafe\n`,
    },
    { runtimeImage: "ghcr.io/777genius/review-router-gitlab-runtime:v1" },
  ])("rejects a changed or ambiguous job", (change) => {
    expect(() =>
      attestGitLabProtectedReviewJob({
        rootContent,
        mergedYaml,
        runtimeImage,
        ...change,
      }),
    ).toThrow("gitlab_protected_ci_attestation_invalid");
  });
});
