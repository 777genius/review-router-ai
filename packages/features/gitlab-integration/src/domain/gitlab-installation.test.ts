import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  buildGitLabCiConfigPath,
  renderGitLabReviewRouterControlCiConfig,
  renderGitLabReviewRouterSetupInclude,
  defaultReviewRouterRemoteCiConfig,
} from "./gitlab-installation";

describe("GitLab installation domain helpers", () => {
  it("uses the repository-hosted template as a custom path and remote include", () => {
    const input = { controlProjectPath: defaultReviewRouterRemoteCiConfig };
    expect(buildGitLabCiConfigPath(input)).toBe(
      defaultReviewRouterRemoteCiConfig,
    );
    expect(renderGitLabReviewRouterSetupInclude(input)).toBe(
      `include:\n  - remote: "${defaultReviewRouterRemoteCiConfig}"\n`,
    );
  });
  it.each([
    "https://evil.example/deploy/gitlab/reviewrouter.yml",
    "http://raw.githubusercontent.com/777genius/review-router-ai/main/deploy/gitlab/reviewrouter.yml",
    "https://raw.githubusercontent.com/other/review-router-ai/main/deploy/gitlab/reviewrouter.yml",
    defaultReviewRouterRemoteCiConfig + "?token=unsafe",
  ])("rejects untrusted remote control URLs", (controlProjectPath) => {
    expect(() => buildGitLabCiConfigPath({ controlProjectPath })).toThrow(
      "gitlab_control_project_path_invalid",
    );
  });
  it("builds custom CI config paths for a control project", () => {
    expect(
      buildGitLabCiConfigPath({
        controlProjectPath: "reviewrouter/control",
        configPath: ".gitlab/reviewrouter.yml",
        ref: "main",
      }),
    ).toBe(".gitlab/reviewrouter.yml@reviewrouter/control:main");
  });

  it("renders a small setup include for fallback merge requests", () => {
    expect(
      renderGitLabReviewRouterSetupInclude({
        controlProjectPath: "reviewrouter/control",
        configPath: ".gitlab/reviewrouter.yml",
        ref: "main",
      }),
    ).toBe(
      [
        "include:",
        '  - project: "reviewrouter/control"',
        '    file: "/.gitlab/reviewrouter.yml"',
        '    ref: "main"',
        "",
      ].join("\n"),
    );
  });

  it("renders the control-project GitLab CI runtime config", () => {
    const config = renderGitLabReviewRouterControlCiConfig({
      runtimeImage: "registry.example.com/reviewrouter/gitlab-runtime:v1",
    });

    expect(config).toContain("reviewrouter:review:");
    expect(config).toContain(
      'image: "registry.example.com/reviewrouter/gitlab-runtime:v1"',
    );
    expect(config).toContain("id_tokens:");
    expect(config).toContain(
      'resource_group: "reviewrouter-review-$CI_MERGE_REQUEST_IID"',
    );
    expect(config).toContain("aud: $REVIEWROUTER_ID_TOKEN_AUDIENCE");
    expect(config).toContain("reviewrouter-gitlab-review");
    expect(config).toContain("reviewrouter-findings.json");
  });

  it("rejects unsafe control project paths", () => {
    expect(() =>
      buildGitLabCiConfigPath({
        controlProjectPath: "reviewrouter\ncontrol",
      }),
    ).toThrow("gitlab_control_project_path_invalid");
  });
});

describe("control CI config", () => {
  it("keeps the repository-hosted template identical to the generated default", () => {
    const template = readFileSync(
      new URL("../../../../../deploy/gitlab/reviewrouter.yml", import.meta.url),
      "utf8",
    );
    expect(template).toBe(renderGitLabReviewRouterControlCiConfig());
  });
  it("declares no stages list, which would replace the default stages of every including project", () => {
    const config = renderGitLabReviewRouterControlCiConfig();
    expect(config).not.toMatch(/^stages:/m);
    expect(config).not.toMatch(/^\s+stage:/m);
    expect(config).toContain("reviewrouter:review:");
  });
});
