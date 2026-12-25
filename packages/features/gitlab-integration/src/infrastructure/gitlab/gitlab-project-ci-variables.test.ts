import { describe, expect, it, vi } from "vitest";
import { GitLabInstallationGateway } from "./gitlab-installation-gateway";
import { buildGitLabProtectedReviewRouterVariables } from "../../domain/gitlab-installation";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const variable = {
  target: { kind: "project" as const, id: "42" },
  key: "REVIEWROUTER_GITLAB_TOKEN",
  value: "test_project_secret",
  masked: true,
  protected: false,
  raw: true,
};

describe("automatic GitLab project variables", () => {
  it("creates the encrypted publisher key only as a protected environment-scoped variable", async () => {
    const variables = buildGitLabProtectedReviewRouterVariables({
      target: { kind: "project", id: "42" },
      apiBaseUrl: "https://reviewrouter.example",
      idTokenAudience: "reviewrouter",
      credentialKey: "a".repeat(43),
    });
    const key = variables.find(
      (entry) => entry.key === "REVIEWROUTER_GITLAB_CREDENTIAL_KEY",
    );
    expect(key).toMatchObject({
      protected: true,
      masked: true,
      raw: true,
      environmentScope: "reviewrouter-protected",
    });
    const fetchImpl = vi.fn().mockResolvedValue(Response.json({}));
    const gateway = new GitLabInstallationGateway({
      token: "test",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    await gateway.createProjectReviewVariable(key!);
    expect(JSON.parse(String(fetchImpl.mock.calls[0]![1].body))).toEqual({
      key: "REVIEWROUTER_GITLAB_CREDENTIAL_KEY",
      value: "a".repeat(43),
      protected: true,
      masked: true,
      raw: true,
      variable_type: "env_var",
      environment_scope: "reviewrouter-protected",
    });
  });

  it("rejects a missing or malformed key and unsafe scoped variables before provider I/O", async () => {
    const make = (credentialKey: string) =>
      buildGitLabProtectedReviewRouterVariables({
        target: { kind: "project", id: "42" },
        apiBaseUrl: "https://reviewrouter.example",
        idTokenAudience: "reviewrouter",
        credentialKey,
      });
    for (const value of ["", "short", "a".repeat(42) + "\n"])
      expect(() => make(value)).toThrow("gitlab_credential_key_invalid");
    expect(() =>
      buildGitLabProtectedReviewRouterVariables({
        target: { kind: "group", id: "42" },
        apiBaseUrl: "https://reviewrouter.example",
        idTokenAudience: "reviewrouter",
        credentialKey: "a".repeat(43),
      }),
    ).toThrow("gitlab_protected_variable_target_invalid");
    const fetchImpl = vi.fn();
    const gateway = new GitLabInstallationGateway({
      token: "test",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    const key = make("a".repeat(43)).find(
      (entry) => entry.key === "REVIEWROUTER_GITLAB_CREDENTIAL_KEY",
    )!;
    for (const change of [
      { protected: false },
      { masked: false },
      { environmentScope: "*" },
      { raw: false },
    ])
      await expect(
        gateway.createProjectReviewVariable({ ...key, ...change }),
      ).rejects.toThrow("gitlab_protected_variable_invalid");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("refuses an existing variable without reading its value or writing anything", async () => {
    const response = new Response("user-owned secret", { status: 200 });
    const text = vi.spyOn(response, "text");
    const fetchImpl = vi.fn().mockResolvedValue(response);
    const gateway = new GitLabInstallationGateway({
      token: "test",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(
      gateway.assertProjectReviewVariablesAbsent("42"),
    ).rejects.toThrow("gitlab_project_variable_conflict");
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0]![1].method).toBe("GET");
    expect(text).not.toHaveBeenCalled();
  });

  it("refuses an ambiguous key that exists in multiple environment scopes", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 409 }));
    const gateway = new GitLabInstallationGateway({
      token: "test",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(
      gateway.assertProjectReviewVariablesAbsent("42"),
    ).rejects.toThrow("gitlab_api_error_409");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("creates project variables with POST only and fails on a concurrent conflict", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(
        Response.json({ message: "already exists" }, { status: 400 }),
      );
    const gateway = new GitLabInstallationGateway({
      token: "test",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    await gateway.assertProjectReviewVariablesAbsent("42");
    await expect(gateway.createProjectReviewVariable(variable)).rejects.toThrow(
      "gitlab_api_error_400",
    );
    expect(fetchImpl.mock.calls.map(([, init]) => init.method)).toEqual([
      "GET",
      "GET",
      "GET",
      "GET",
      "GET",
      "POST",
    ]);
    expect(fetchImpl.mock.calls[5]![0]).toBe(
      "https://gitlab.com/api/v4/projects/42/variables",
    );
    expect(
      fetchImpl.mock.calls.every(([, init]) => init.redirect === "error"),
    ).toBe(true);
  });

  it("fails closed before I/O for group, non-OAuth or unknown variable targets", async () => {
    const fetchImpl = vi.fn();
    const manual = new GitLabInstallationGateway({
      token: "test",
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(
      manual.assertProjectReviewVariablesAbsent("42"),
    ).rejects.toThrow("gitlab_project_variable_target_invalid");
    const oauth = new GitLabInstallationGateway({
      token: "test",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(
      oauth.createProjectReviewVariable({
        ...variable,
        target: { kind: "group", id: "42" },
      }),
    ).rejects.toThrow("gitlab_project_variable_target_invalid");
    await expect(
      oauth.createProjectReviewVariable({ ...variable, key: "OTHER_SECRET" }),
    ).rejects.toThrow("gitlab_project_variable_key_invalid");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("reports an uncertain write without retrying", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValue(new Error("private provider detail"));
    const gateway = new GitLabInstallationGateway({
      token: "test",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    await expect(gateway.createProjectReviewVariable(variable)).rejects.toThrow(
      "gitlab_project_variable_repair_required",
    );
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});
