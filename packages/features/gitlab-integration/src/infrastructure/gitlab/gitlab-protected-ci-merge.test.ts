import { parseAllDocuments } from "yaml";
import { describe, expect, it } from "vitest";
import { mergeGitLabProtectedReviewCi } from "./gitlab-protected-ci-merge";
import { renderGitLabProtectedReviewCiConfig } from "../../domain/gitlab-protected-review-config";

const runtimeImage = `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`;
const merge = (existingContent: string) =>
  mergeGitLabProtectedReviewCi({ existingContent, runtimeImage });

describe("merging protected GitLab review CI", () => {
  it("updates only an exactly known managed image and is idempotent", () => {
    const oldImage = `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"b".repeat(64)}`;
    const original = renderGitLabProtectedReviewCiConfig({
      runtimeImage: oldImage,
    }).replace(
      `  image: '${oldImage}'`,
      `  image: '${oldImage}' # keep this comment`,
    );
    const trustedRuntimeImages = [oldImage, runtimeImage];
    const updated = mergeGitLabProtectedReviewCi({
      existingContent: original,
      runtimeImage,
      trustedRuntimeImages,
    });
    expect(updated.changed).toBe(true);
    expect(updated.content).toContain(`# keep this comment`);
    expect(updated.content.replace(runtimeImage, oldImage)).toBe(original);
    const userFormatting = `\uFEFF# heading\n${original.replace("---\n", "---\n# unrelated job and formatting\nbuild: {script: 'echo build'}\n\n")}`;
    const preserved = mergeGitLabProtectedReviewCi({
      existingContent: userFormatting,
      runtimeImage,
      trustedRuntimeImages,
    });
    expect(preserved.content).toBe(
      userFormatting.replace(oldImage, runtimeImage),
    );
    expect(
      mergeGitLabProtectedReviewCi({
        existingContent: preserved.content,
        runtimeImage,
        trustedRuntimeImages,
      }),
    ).toEqual({ content: preserved.content, changed: false });
    expect(
      mergeGitLabProtectedReviewCi({
        existingContent: updated.content,
        runtimeImage,
        trustedRuntimeImages,
      }),
    ).toEqual({ content: updated.content, changed: false });
    expect(() =>
      mergeGitLabProtectedReviewCi({
        existingContent: original,
        runtimeImage,
        trustedRuntimeImages: [runtimeImage],
      }),
    ).toThrow("gitlab_protected_ci_merge_conflict");
    expect(() =>
      mergeGitLabProtectedReviewCi({
        existingContent: original,
        runtimeImage,
        trustedRuntimeImages: [oldImage],
      }),
    ).toThrow("gitlab_protected_ci_merge_conflict");
    expect(() =>
      mergeGitLabProtectedReviewCi({
        existingContent: original.replace("timeout: 30m", "timeout: 20m"),
        runtimeImage,
        trustedRuntimeImages,
      }),
    ).toThrow("gitlab_protected_ci_merge_conflict");
    expect(() =>
      mergeGitLabProtectedReviewCi({
        existingContent: original.replace(
          `image: '${oldImage}'`,
          `image: &shared '${oldImage}'`,
        ),
        runtimeImage,
        trustedRuntimeImages,
      }),
    ).toThrow("gitlab_protected_ci_merge_conflict");
  });
  it("retains existing pipeline inputs, includes, jobs and comments, and is idempotent", () => {
    const original = [
      "# original header",
      "spec:",
      "  inputs:",
      "    environment:",
      "      default: staging",
      "---",
      "include:",
      "  - local: build.yml",
      "build:",
      "  script: echo build",
      "",
    ].join("\n");
    const result = merge(original);
    expect(result.changed).toBe(true);
    expect(result.content).toContain("# original header");
    const [header, pipeline] = parseAllDocuments(result.content);
    expect(header!.toJS().spec.inputs.environment).toEqual({
      default: "staging",
    });
    expect(header!.toJS().spec.inputs.reviewrouter_head_sha.default).toBe("");
    expect(pipeline!.toJS().include).toEqual([{ local: "build.yml" }]);
    expect(pipeline!.toJS().build.script).toBe("echo build");
    expect(pipeline!.toJS()["reviewrouter:protected-review"].image).toBe(
      runtimeImage,
    );
    expect(merge(result.content)).toEqual({
      content: result.content,
      changed: false,
    });
  });

  it("adds a header to a single-document project without removing its jobs", () => {
    const result = merge("# project job\nbuild:\n  script: echo build\n");
    const [header, pipeline] = parseAllDocuments(result.content);
    expect(header!.toJS().spec.inputs.reviewrouter_mr_iid.default).toBe("");
    expect(pipeline!.toJS().build.script).toBe("echo build");
    expect(result.content).toContain("# project job");
  });

  it.each([
    "spec:\n  inputs:\n    reviewrouter_head_sha: { default: attacker }\n---\nbuild: { script: build }\n",
    "reviewrouter:protected-review:\n  script: attacker\n",
    "reviewrouter:review:\n  script: old\n",
    "include:\n  - remote: https://raw.githubusercontent.com/777genius/review-router-ai/main/deploy/gitlab/reviewrouter.yml\nbuild: { script: build }\n",
    "include:\n  - project: team/control\n    file: /.gitlab/reviewrouter.yml\nbuild: { script: build }\n",
    "spec:\n  inputs: {}\n  inputs: {}\n---\nbuild: { script: build }\n",
    "spec: {}\n---\nbuild: { script: build }\n---\nother: {}\n",
    `spec:\n  inputs:\n${Array.from({ length: 18 }, (_, i) => `    input_${i}: { default: x }`).join("\n")}\n---\nbuild: { script: build }\n`,
  ])("refuses an unsafe or incompatible existing configuration", (content) => {
    expect(() => merge(content)).toThrow("gitlab_protected_ci_merge_conflict");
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
