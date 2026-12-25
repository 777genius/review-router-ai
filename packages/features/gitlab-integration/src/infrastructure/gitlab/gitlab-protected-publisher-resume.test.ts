import { describe, expect, it, vi } from "vitest";
import { GitLabInstallationGateway } from "./gitlab-installation-gateway";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

describe("protected GitLab publisher reconciliation", () => {
  it("validates the exact bot and rejects any legacy credential variable", async () => {
    const expiresAt = new Date(
      new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
    );
    const expires = expiresAt.toISOString().slice(0, 10);
    let legacyPresent = false;
    let expiredRow: Record<string, unknown> = {
      id: 88,
      user_id: 57,
      active: false,
      revoked: false,
      scopes: ["api"],
      expires_at: "2020-01-01",
    };
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementation(async (url, init) => {
        const path = String(url);
        if (
          path.endsWith("/variables/REVIEWROUTER_API_URL") ||
          path.endsWith("/variables/REVIEWROUTER_ID_TOKEN_AUDIENCE")
        ) {
          const key = path.split("/").at(-1)!;
          return Response.json({
            key,
            value:
              key === "REVIEWROUTER_API_URL"
                ? "https://api.example"
                : "reviewrouter",
            environment_scope: "*",
            masked: false,
            protected: false,
            raw: true,
            variable_type: "env_var",
          });
        }
        if (path.includes("/variables/REVIEWROUTER_GITLAB_"))
          return legacyPresent
            ? Response.json({
                key: "REVIEWROUTER_GITLAB_TOKEN",
                value: "legacy",
                masked: true,
                protected: false,
                raw: true,
                variable_type: "env_var",
                environment_scope: "*",
              })
            : new Response(null, { status: 404 });
        if (path.endsWith("/members/all/57"))
          return Response.json({ id: 57, access_level: 30 });
        if (path.includes("/service_accounts/57/personal_access_tokens?"))
          return Response.json([expiredRow]);
        if (path.endsWith("/personal_access_tokens/self")) {
          expect(new Headers(init?.headers).get("private-token")).toBe(
            "synthetic-bot-token",
          );
          return Response.json({
            id: 88,
            user_id: 57,
            active: true,
            revoked: false,
            scopes: ["api"],
            expires_at: expires,
          });
        }
        throw new Error("unexpected provider request");
      });
    const gateway = new GitLabInstallationGateway({
      token: "oauth-fixture",
      tokenAuthMode: "bearer",
      instance: gitLabDotCom(fetchImpl),
    });
    const input = {
      projectId: "42",
      accountId: "57",
      tokenId: "88",
      token: "synthetic-bot-token",
      expiresAt,
      apiBaseUrl: "https://api.example",
      audience: "reviewrouter",
    };
    await expect(
      gateway.assertProtectedProjectPublisher(input),
    ).resolves.toBeUndefined();
    legacyPresent = true;
    await expect(
      gateway.assertProtectedProjectPublisher(input),
    ).rejects.toThrow("gitlab_project_setup_repair_required");
    legacyPresent = false;
    const expiredInput = { ...input, expiresAt: new Date("2020-01-01") };
    const callsBeforeExpired = fetchImpl.mock.calls.length;
    await expect(
      gateway.assertProtectedProjectPublisher(expiredInput),
    ).resolves.toBeUndefined();
    expect(
      fetchImpl.mock.calls
        .slice(callsBeforeExpired)
        .some(([url]) => String(url).endsWith("/personal_access_tokens/self")),
    ).toBe(false);
    for (const change of [
      { revoked: true },
      { user_id: 58 },
      { id: 89 },
      { expires_at: "2020-01-02" },
      { scopes: ["api", "read_user"] },
    ]) {
      const original = expiredRow;
      expiredRow = { ...original, ...change };
      await expect(
        gateway.assertProtectedProjectPublisher(expiredInput),
      ).rejects.toThrow("gitlab_project_setup_repair_required");
      expiredRow = original;
    }
    expect(
      fetchImpl.mock.calls.every(([, init]) => init?.method === "GET"),
    ).toBe(true);
  });
});
