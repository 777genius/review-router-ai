import { describe, expect, it, vi } from "vitest";
import { GitLabInstallationGateway } from "./gitlab-installation-gateway";

describe("protected GitLab publisher reconciliation", () => {
  it("validates the exact bot and rejects any legacy credential variable", async () => {
    const expiresAt = new Date(
      new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
    );
    const expires = expiresAt.toISOString().slice(0, 10);
    let legacyPresent = false;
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
      fetchImpl,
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
    expect(
      fetchImpl.mock.calls.every(([, init]) => init?.method === "GET"),
    ).toBe(true);
  });
});
