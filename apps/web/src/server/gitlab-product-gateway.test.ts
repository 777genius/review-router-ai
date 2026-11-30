import { afterEach, describe, expect, it, vi } from "vitest";
import { gitLabOAuthFetch } from "./gitlab-product-gateway";

afterEach(() => vi.unstubAllGlobals());
describe("GitLab product gateway custody", () => {
  function access() {
    return {
      providerInstance: "https://gitlab.example.test",
      beforeRequest: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
      rejected: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
      beforeCommit: async () => undefined,
    };
  }

  it("refuses another origin or a non-API path before dispatching a bearer credential", async () => {
    const fetch = vi.fn(),
      owner = access();
    vi.stubGlobal("fetch", fetch);
    const guarded = gitLabOAuthFetch(owner);
    await expect(
      guarded("https://another.gitlab.test/api/v4/user", {
        headers: { Authorization: "Bearer TEST_grant" },
      }),
    ).rejects.toThrow("instance-conflict");
    await expect(
      guarded("https://gitlab.example.test/oauth/token", {
        headers: { Authorization: "Bearer TEST_grant" },
      }),
    ).rejects.toThrow("instance-conflict");
    expect(fetch).not.toHaveBeenCalled();
    expect(owner.beforeRequest).not.toHaveBeenCalled();
  });

  it("forces redirect refusal and disposes the real response if original authority expires during HTTP", async () => {
    const response = new Response("TEST_private_payload");
    const cancel = vi.spyOn(response.body!, "cancel");
    const fetch = vi.fn().mockResolvedValue(response),
      owner = access();
    owner.beforeRequest
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("TEST_original_proof_expired"));
    vi.stubGlobal("fetch", fetch);
    await expect(
      gitLabOAuthFetch(owner)("https://gitlab.example.test/api/v4/projects", {
        headers: { Authorization: "Bearer TEST_grant" },
        redirect: "follow",
      }),
    ).rejects.toThrow("TEST_original_proof_expired");
    expect(fetch).toHaveBeenCalledWith(
      "https://gitlab.example.test/api/v4/projects",
      expect.objectContaining({
        redirect: "error",
        signal: expect.any(AbortSignal),
      }),
    );
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("fences an actual unauthorized generation before returning a closed reconnect error", async () => {
    const response = new Response("TEST_private_provider_reason", {
      status: 401,
    });
    const owner = access(),
      cancel = vi.spyOn(response.body!, "cancel");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(
      gitLabOAuthFetch(owner)("https://gitlab.example.test/api/v4/user"),
    ).rejects.toThrow("reconnect-required");
    expect(owner.rejected).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
  });
});
