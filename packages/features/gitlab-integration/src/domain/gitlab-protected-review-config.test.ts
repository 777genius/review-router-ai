import { parseAllDocuments } from "yaml";
import { describe, expect, it } from "vitest";
import { renderGitLabProtectedReviewCiConfig } from "./gitlab-protected-review-config";
import { mergeGitLabProtectedReviewCi } from "../infrastructure/gitlab/gitlab-protected-ci-merge";

const runtimeImage = `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`;

describe("protected GitLab review CI", () => {
  it("requires validated pipeline inputs, a pinned image and an isolated job", () => {
    const config = renderGitLabProtectedReviewCiConfig({ runtimeImage });
    const documents = parseAllDocuments(config);
    expect(documents).toHaveLength(2);
    expect(documents.flatMap((document) => document.errors)).toEqual([]);
    const header = documents[0]!.toJS();
    const pipeline = documents[1]!.toJS();
    expect(Object.keys(header.spec.inputs)).toEqual([
      "reviewrouter_mr_iid",
      "reviewrouter_head_sha",
      "reviewrouter_target_branch_b64",
      "reviewrouter_target_sha",
      "reviewrouter_merge_base_sha",
      "reviewrouter_request_id",
    ]);
    expect(header.spec.inputs.reviewrouter_head_sha.regex).toBe(
      "^$|^[a-f0-9]{40}$",
    );
    expect(pipeline["reviewrouter:protected-review"]).toMatchObject({
      image: runtimeImage,
      inherit: { default: false, variables: false },
      environment: { name: "reviewrouter-protected" },
      dependencies: [],
      before_script: [],
      after_script: [],
      script: [
        "reviewrouter-gitlab-fetch-merge-request",
        "reviewrouter-gitlab-review",
      ],
      variables: {
        GIT_SUBMODULE_STRATEGY: "none",
        REVIEWROUTER_HEAD_SHA: "$[[ inputs.reviewrouter_head_sha ]]",
        REVIEWROUTER_TARGET_BRANCH_B64:
          "$[[ inputs.reviewrouter_target_branch_b64 ]]",
        REVIEWROUTER_TARGET_SHA: "$[[ inputs.reviewrouter_target_sha ]]",
        REVIEWROUTER_MERGE_BASE_SHA:
          "$[[ inputs.reviewrouter_merge_base_sha ]]",
        REVIEWROUTER_REQUEST_ID: "$[[ inputs.reviewrouter_request_id ]]",
      },
    });
    expect(config).toContain('$CI_COMMIT_REF_PROTECTED == "true"');
    expect(config).toContain('$CI_PIPELINE_SOURCE == "api"');
  });

  it("accepts bounded encoded branch names with GitLab-compatible repetition limits", () => {
    const header = parseAllDocuments(
      renderGitLabProtectedReviewCiConfig({ runtimeImage }),
    )[0]!.toJS();
    const expression: string =
      header.spec.inputs.reviewrouter_target_branch_b64.regex;
    const pattern = new RegExp(expression, "u");
    expect(pattern.test("")).toBe(true);
    expect(pattern.test("a")).toBe(true);
    expect(pattern.test("a".repeat(1366))).toBe(true);
    expect(pattern.test("a".repeat(1367))).toBe(false);
    expect(pattern.test("branch/name")).toBe(false);
    expect(expression).not.toContain("{1,1366}");
  });

  it.each([
    "ghcr.io/777genius/review-router-gitlab-runtime:v1",
    `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"A".repeat(64)}`,
    `ghcr.io/other/image@sha256:${"a".repeat(64)}`,
    `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}\nscript: evil`,
  ])("rejects an unpinned or unexpected image: %s", (runtimeImage) => {
    expect(() => renderGitLabProtectedReviewCiConfig({ runtimeImage })).toThrow(
      "gitlab_protected_runtime_image_invalid",
    );
  });

  it("keeps a runner tag through an image update and rejects YAML injection", () => {
    const next = `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"b".repeat(64)}`;
    for (const runnerTag of [
      "a'\n  script: [id]",
      "$CI_JOB_TOKEN",
      "-x",
      "a b",
    ])
      expect(() =>
        renderGitLabProtectedReviewCiConfig({ runtimeImage, runnerTag }),
      ).toThrow("gitlab_runner_tag_invalid");
    const committed = renderGitLabProtectedReviewCiConfig({
      runtimeImage,
      runnerTag: "reviewrouter",
    });
    const upgraded = mergeGitLabProtectedReviewCi({
      existingContent: committed,
      runtimeImage: next,
      runnerTag: "reviewrouter",
      trustedRuntimeImages: [runtimeImage, next],
    });
    expect(upgraded.content).toContain("- 'reviewrouter'");
    // A tag we did not record, or a substituted one, is not our job.
    for (const runnerTag of [undefined, "expected"])
      expect(() =>
        mergeGitLabProtectedReviewCi({
          existingContent: committed,
          runtimeImage,
          runnerTag,
        }),
      ).toThrow("gitlab_protected_ci_merge_conflict");
  });
});
