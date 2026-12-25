import { describe, expect, it, vi } from "vitest";
import { GitLabProjectReviewWebhook } from "./gitlab-project-review-webhook";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const url = "https://reviewrouter.example/webhooks/gitlab/42";
const configured = {
  id: 5,
  url,
  merge_requests_events: true,
  push_events: false,
  enable_ssl_verification: true,
};
const input = {
  projectId: "42",
  url,
  secret: "a".repeat(64),
  signal: new AbortController().signal,
  beforeCreate: async () => {},
  afterEnsure: async () => {},
};

describe("GitLab project review webhook", () => {
  it("creates the project hook with MR events and TLS verification", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(Response.json(configured));
    const assertCurrent = vi.fn();
    await new GitLabProjectReviewWebhook(
      "synthetic-oauth",
      assertCurrent,
      gitLabDotCom(fetchImpl),
    ).ensure(input);
    expect(fetchImpl.mock.calls.map(([path]) => path)).toEqual([
      "https://gitlab.com/api/v4/projects/42/hooks?per_page=100&page=1",
      "https://gitlab.com/api/v4/projects/42/hooks",
    ]);
    const init = fetchImpl.mock.calls[1]![1]!;
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({
      url,
      token: input.secret,
      merge_requests_events: true,
      push_events: false,
      enable_ssl_verification: true,
    });
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer synthetic-oauth",
    );
    expect(assertCurrent).toHaveBeenCalledTimes(4);
  });
  it("updates an existing hook and refuses duplicate hooks", async () => {
    const existing = { id: 5, url };
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([existing]))
      .mockResolvedValueOnce(Response.json(configured));
    await new GitLabProjectReviewWebhook(
      "synthetic-oauth",
      async () => {},
      gitLabDotCom(fetchImpl),
    ).ensure(input);
    expect(fetchImpl.mock.calls[1]![0]).toBe(
      "https://gitlab.com/api/v4/projects/42/hooks/5",
    );
    expect(fetchImpl.mock.calls[1]![1]?.method).toBe("PUT");
    const duplicate = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([existing, { id: 6, url }]));
    await expect(
      new GitLabProjectReviewWebhook(
        "synthetic-oauth",
        async () => {},
        gitLabDotCom(duplicate),
      ).ensure(input),
    ).rejects.toThrow("gitlab_webhook_setup_repair_required");
    expect(duplicate).toHaveBeenCalledOnce();
  });
  it("reconciles an uncertain creation on the next attempt before writing", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([]))
      .mockRejectedValueOnce(new Error("synthetic-oauth"))
      .mockResolvedValueOnce(Response.json([{ id: 5, url }]))
      .mockResolvedValueOnce(Response.json(configured));
    const gateway = new GitLabProjectReviewWebhook(
      "synthetic-oauth",
      async () => {},
      gitLabDotCom(fetchImpl),
    );
    await expect(gateway.ensure(input)).rejects.toThrow(
      "gitlab_webhook_setup_unavailable",
    );
    await gateway.ensure(input);
    expect(fetchImpl.mock.calls.map(([, options]) => options?.method)).toEqual([
      "GET",
      "POST",
      "GET",
      "PUT",
    ]);
  });
  it("keeps the pending fence when GitLab does not confirm the requested settings", async () => {
    const beforeCreate = vi.fn();
    const afterEnsure = vi.fn();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(
        Response.json({ ...configured, merge_requests_events: false }),
      );
    await expect(
      new GitLabProjectReviewWebhook(
        "synthetic-oauth",
        async () => {},
        gitLabDotCom(fetchImpl),
      ).ensure({ ...input, beforeCreate, afterEnsure }),
    ).rejects.toThrow("gitlab_webhook_setup_unavailable");
    expect(beforeCreate).toHaveBeenCalledOnce();
    expect(afterEnsure).not.toHaveBeenCalled();
  });
  it("rejects an invalid callback path and stops after cancellation", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const gateway = new GitLabProjectReviewWebhook(
      "synthetic-oauth",
      async () => {},
      gitLabDotCom(fetchImpl),
    );
    await expect(
      gateway.ensure({ ...input, url: "https://attacker.example/other" }),
    ).rejects.toThrow("gitlab_webhook_setup_invalid");
    const controller = new AbortController();
    controller.abort();
    await expect(
      gateway.ensure({ ...input, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
