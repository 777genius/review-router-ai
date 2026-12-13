import { describe, expect, it, vi } from "vitest";
import { GitLabInstallationGateway } from "./gitlab-installation-gateway";

const variable = {
  target: { kind: "project" as const, id: "42" },
  key: "REVIEWROUTER_GITLAB_TOKEN",
  value: "test_project_secret",
  masked: true,
  protected: false,
  raw: true,
};

describe("automatic GitLab project variables", () => {
  it("refuses an existing variable without reading its value or writing anything", async () => {
    const response = new Response("user-owned secret", { status: 200 });
    const text = vi.spyOn(response, "text");
    const fetchImpl = vi.fn().mockResolvedValue(response);
    const gateway = new GitLabInstallationGateway({
      token: "test",
      tokenAuthMode: "bearer",
      fetchImpl,
    });
    await expect(
      gateway.assertProjectReviewVariablesAbsent("42"),
    ).rejects.toThrow("gitlab_project_variable_conflict");
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(fetchImpl.mock.calls[0]![1].method).toBe("GET");
    expect(text).not.toHaveBeenCalled();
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
      fetchImpl,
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
    const manual = new GitLabInstallationGateway({ token: "test", fetchImpl });
    await expect(
      manual.assertProjectReviewVariablesAbsent("42"),
    ).rejects.toThrow("gitlab_project_variable_target_invalid");
    const oauth = new GitLabInstallationGateway({
      token: "test",
      tokenAuthMode: "bearer",
      fetchImpl,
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
      fetchImpl,
    });
    await expect(gateway.createProjectReviewVariable(variable)).rejects.toThrow(
      "gitlab_project_variable_repair_required",
    );
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});
