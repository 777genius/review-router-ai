import { describe, expect, it, vi } from "vitest";
import { renderGitLabProtectedReviewCiConfig } from "../../domain/gitlab-protected-review-config";
import { mergeGitLabProtectedReviewCi } from "./gitlab-protected-ci-merge";
import { GitLabInstallationGateway } from "./gitlab-installation-gateway";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const sha = "a".repeat(40);
const image = `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"b".repeat(64)}`;
const body = "stages: [test]\n";
const mergedYaml = renderGitLabProtectedReviewCiConfig({ runtimeImage: image })
  .split("\n---\n")[1]!
  .replace(
    /\$\[\[ inputs\.(?:reviewrouter_mr_iid|reviewrouter_head_sha|reviewrouter_target_branch_b64|reviewrouter_target_sha|reviewrouter_merge_base_sha|reviewrouter_request_id) \]\]/gu,
    "",
  );
function fixture(
  options: {
    content?: string;
    moved?: boolean;
    invalidLint?: boolean;
    alteredJob?: boolean;
    unprotectedBase?: boolean;
  } = {},
) {
  let branchReads = 0;
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockImplementation(async (url, init) => {
      const path = String(url);
      if (path.endsWith("/projects/42"))
        return Response.json({
          id: 42,
          path_with_namespace: "group/project",
          default_branch: "main",
          ci_config_path: null,
          ci_pipeline_variables_minimum_override_role: "no_one_allowed",
        });
      if (path.endsWith("/repository/branches/main"))
        return Response.json({
          name: "main",
          protected: !options.unprotectedBase,
          commit: {
            id: options.moved && ++branchReads > 1 ? "c".repeat(40) : sha,
          },
        });
      if (path.endsWith("/protected_branches?per_page=100&page=1"))
        return Response.json([
          {
            name: "main",
            allow_force_push: false,
            push_access_levels: [{ access_level: 40 }],
            merge_access_levels: [{ access_level: 40 }],
          },
        ]);
      if (path.includes("/repository/files/")) {
        expect(new URL(path).searchParams.get("ref")).toBe(sha);
        return Response.json({
          encoding: "base64",
          content: Buffer.from(options.content ?? body).toString("base64"),
        });
      }
      if (path.includes("/ci/lint?")) {
        expect(init?.method).toBe("POST");
        expect(JSON.parse(String(init?.body))).toMatchObject({
          ref: sha,
          include_merged_yaml: true,
        });
        return Response.json({
          valid: !options.invalidLint,
          merged_yaml: options.alteredJob
            ? mergedYaml.replace("reviewrouter-gitlab-review", "unsafe-command")
            : mergedYaml,
        });
      }
      throw new Error("unexpected request");
    });
  const assertCurrent = vi.fn(async () => {});
  return {
    gateway: new GitLabInstallationGateway({
      token: "oauth-fixture",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
      assertCurrent,
    }),
    fetchImpl,
    assertCurrent,
  };
}
const input = {
  projectId: "42",
  fullName: "group/project",
  runtimeImage: image,
};
describe("protected GitLab setup preflight", () => {
  it.each([false, true])(
    "preflights a project with 1,200 unrelated branches and managed-name conflict=%s",
    async (hasConflict) => {
      const f = fixture();
      const names = Array.from({ length: 1200 }, (_, n) => `feature-${n}`);
      names.push("reviewrouter/managed-not-a-generated-name");
      if (hasConflict) names.push(`reviewrouter/managed-${"a".repeat(32)}`);
      f.fetchImpl.mockImplementation(async (url) => {
        const request = new URL(String(url));
        expect(request.pathname).toBe(
          "/api/v4/projects/42/repository/branches",
        );
        const { searchParams } = request;
        const regex = searchParams.get("regex");
        const matching = regex
          ? names.filter((name) => new RegExp(regex, "u").test(name))
          : names;
        const limit = Number(searchParams.get("per_page") ?? "20");
        const offset = (Number(searchParams.get("page") ?? "1") - 1) * limit;
        return Response.json(
          matching.slice(offset, offset + limit).map((name) => ({ name })),
        );
      });
      const preflight = f.gateway.assertNoUnclaimedManagedBranch("42");
      if (hasConflict)
        await expect(preflight).rejects.toThrow("gitlab_branch_conflict");
      else await expect(preflight).resolves.toBeUndefined();
      expect(f.fetchImpl).toHaveBeenCalledTimes(1);
    },
  );

  it("rejects multiple matches when GitLab returns them on one page", async () => {
    const f = fixture();
    f.fetchImpl.mockResolvedValueOnce(
      Response.json([
        { name: `reviewrouter/managed-${"a".repeat(32)}` },
        { name: `reviewrouter/managed-${"b".repeat(32)}` },
      ]),
    );
    await expect(
      f.gateway.assertNoUnclaimedManagedBranch("42"),
    ).rejects.toThrow("gitlab_branch_conflict");
  });

  it.each([{ name: null }, { name: "main" }])(
    "fails closed on malformed or unfiltered branch data: %j",
    async (row) => {
      const f = fixture();
      f.fetchImpl.mockResolvedValueOnce(Response.json([row]));
      await expect(
        f.gateway.assertNoUnclaimedManagedBranch("42"),
      ).rejects.toThrow("gitlab_project_setup_repair_required");
    },
  );
  it("checks a standalone managed configuration without altering the project's existing jobs", async () => {
    const f = fixture({ content: "deploy:\n  script: echo deploy\n" });
    await expect(
      f.gateway.inspectManagedReviewBranchBase(input),
    ).resolves.toEqual({ baseSha: sha, baseHasRootCi: true });
    const lintCall = f.fetchImpl.mock.calls.find(([url]) =>
      String(url).includes("/ci/lint?"),
    );
    const lintBody = JSON.parse(String(lintCall?.[1]?.body));
    expect(lintBody.content).toContain("reviewrouter:protected-review");
    expect(lintBody.content).not.toContain("echo deploy");
    await expect(
      fixture({ moved: true }).gateway.inspectManagedReviewBranchBase(input),
    ).rejects.toThrow("gitlab_protected_ci_changed");
  });
  it("accepts an unprotected base while retaining strict job attestation", async () => {
    const f = fixture({ unprotectedBase: true });
    await expect(
      f.gateway.inspectManagedReviewBranchBase(input),
    ).resolves.toEqual({
      baseSha: sha,
      baseHasRootCi: true,
    });
    await expect(f.gateway.prepareProtectedReviewSetup(input)).rejects.toThrow(
      "gitlab_protected_branch_policy_invalid",
    );
  });
  it("merges the root at the protected commit, lints and attests it, and rechecks the branch", async () => {
    const f = fixture();
    const result = await f.gateway.prepareProtectedReviewSetup(input);
    expect(result).toMatchObject({
      protectedBranch: "main",
      configSha: sha,
      changed: true,
      prepared: {
        baseSha: sha,
        files: [{ path: ".gitlab-ci.yml", action: "update" }],
      },
    });
    expect(result.prepared.files[0]?.content).toContain(
      "reviewrouter:protected-review",
    );
    expect(
      f.fetchImpl.mock.calls.filter(
        ([, init]) => init?.method !== "GET" && init?.method !== "POST",
      ),
    ).toHaveLength(0);
    expect(f.assertCurrent.mock.calls.length).toBeGreaterThan(2);
  });
  it("recognizes an already prepared root without creating a new change", async () => {
    const content = mergeGitLabProtectedReviewCi({
      existingContent: body,
      runtimeImage: image,
    }).content;
    expect(
      (await fixture({ content }).gateway.prepareProtectedReviewSetup(input))
        .changed,
    ).toBe(false);
  });
  it("prepares an update for a previously trusted runtime image", async () => {
    const oldImage = `ghcr.io/777genius/review-router-gitlab-runtime@sha256:${"a".repeat(64)}`;
    const content = mergeGitLabProtectedReviewCi({
      existingContent: body,
      runtimeImage: oldImage,
    }).content;
    const result = await fixture({
      content,
    }).gateway.prepareProtectedReviewSetup({
      ...input,
      trustedRuntimeImages: [oldImage, image],
    });
    expect(result.changed).toBe(true);
    expect(result.prepared.files[0]?.content).toBe(
      content.replace(oldImage, image),
    );
  });
  it.each([
    [{ moved: true }, "gitlab_protected_ci_changed"],
    [{ invalidLint: true }, "gitlab_protected_ci_lint_invalid"],
    [{ alteredJob: true }, "gitlab_protected_ci_attestation_invalid"],
    [
      { content: "deploy:\n  script: echo deploy\n" },
      "gitlab_protected_ci_attestation_invalid",
    ],
    [
      { content: "include: remote.yml\nbuild:\n  script: echo build\n" },
      "gitlab_protected_ci_attestation_invalid",
    ],
  ])(
    "rejects moving, invalid or unbound configuration",
    async (options, error) => {
      await expect(
        fixture(options).gateway.prepareProtectedReviewSetup(input),
      ).rejects.toThrow(error);
    },
  );
});
