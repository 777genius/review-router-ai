import { describe, expect, it, vi } from "vitest";
import { GitLabProjectServiceAccounts } from "./gitlab-project-service-accounts";
import { gitLabDotCom } from "@reviewrouter/shared/scm";

const now = new Date("2026-12-13T12:00:00Z");
const name = "ReviewRouter test_attempt_123";
const username = "reviewrouter_1234567890abcdef";

describe("GitLab project service accounts", () => {
  it("creates a project-owned account, assigns Developer and issues a finite token", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json(
          { id: 57, name: "ReviewRouter", username },
          { status: 201 },
        ),
      )
      .mockResolvedValueOnce(
        Response.json({ id: 57, access_level: 30 }, { status: 201 }),
      )
      .mockResolvedValueOnce(
        Response.json(
          {
            id: 81,
            user_id: 57,
            active: true,
            revoked: false,
            token: "test_bot_token",
            scopes: ["api"],
            expires_at: "2026-12-14",
          },
          { status: 201 },
        ),
      );
    const gateway = new GitLabProjectServiceAccounts(
      "test_oauth",
      gitLabDotCom(fetchImpl),
    );
    const account = await gateway.createAccount({ projectId: "42", username });
    await gateway.addDeveloper({
      projectId: "42",
      accountId: account.accountId,
    });
    const token = await gateway.createToken({
      projectId: "42",
      accountId: account.accountId,
      name,
      expiresAt: "2026-12-14",
      now,
    });
    expect(token).toEqual({ tokenId: "81", token: "test_bot_token" });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      "https://gitlab.com/api/v4/projects/42/service_accounts",
      "https://gitlab.com/api/v4/projects/42/members",
      "https://gitlab.com/api/v4/projects/42/service_accounts/57/personal_access_tokens",
    ]);
    for (const [, init] of fetchImpl.mock.calls) {
      expect(init.redirect).toBe("error");
      expect(new Headers(init.headers).get("authorization")).toBe(
        "Bearer test_oauth",
      );
    }
    expect(JSON.parse(fetchImpl.mock.calls[2]![1].body)).toEqual({
      name,
      scopes: ["api"],
      expires_at: "2026-12-14",
    });
  });

  it("does not retry a mutation after a lost response or expose provider data", async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValue(new Error("private provider detail"));
    const gateway = new GitLabProjectServiceAccounts(
      "test_oauth",
      gitLabDotCom(fetchImpl),
    );
    await expect(
      gateway.createAccount({ projectId: "42", username }),
    ).rejects.toThrow("gitlab_service_account_repair_required");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("revokes only the exact recorded token using the server-side OAuth grant", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 204 }));
    const gateway = new GitLabProjectServiceAccounts(
      "test_oauth",
      gitLabDotCom(fetchImpl),
    );
    await gateway.revokeToken({
      projectId: "42",
      accountId: "57",
      tokenId: "81",
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(
      "https://gitlab.com/api/v4/projects/42/service_accounts/57/personal_access_tokens/81",
    );
    expect(init.method).toBe("DELETE");
    expect(init.redirect).toBe("error");
    expect(new Headers(init.headers).get("authorization")).toBe(
      "Bearer test_oauth",
    );
  });

  it.each(["lost", "not-found"])(
    "does not replay a revocation after %s",
    async (failure) => {
      const fetchImpl =
        failure === "lost"
          ? vi.fn().mockRejectedValue(new Error("provider secret"))
          : vi.fn().mockResolvedValue(new Response(null, { status: 404 }));
      const gateway = new GitLabProjectServiceAccounts(
        "test_oauth",
        gitLabDotCom(fetchImpl),
      );
      await expect(
        gateway.revokeToken({
          projectId: "42",
          accountId: "57",
          tokenId: "81",
        }),
      ).rejects.toThrow("gitlab_service_account_repair_required");
      expect(fetchImpl).toHaveBeenCalledOnce();
    },
  );

  it("fails closed for a malformed token response, retaining no false receipt", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      Response.json({
        id: 81,
        user_id: 99,
        token: "secret",
        scopes: ["api"],
        expires_at: "2026-12-14",
      }),
    );
    const gateway = new GitLabProjectServiceAccounts(
      "test_oauth",
      gitLabDotCom(fetchImpl),
    );
    await expect(
      gateway.createToken({
        projectId: "42",
        accountId: "57",
        name,
        expiresAt: "2026-12-14",
        now,
      }),
    ).rejects.toThrow("gitlab_service_account_repair_required");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("refuses invalid identity or unlimited token lifetime before provider I/O", async () => {
    const fetchImpl = vi.fn();
    const gateway = new GitLabProjectServiceAccounts(
      "test_oauth",
      gitLabDotCom(fetchImpl),
    );
    await expect(
      gateway.createAccount({ projectId: "../42", username }),
    ).rejects.toThrow("gitlab_service_account_id_invalid");
    await expect(
      gateway.createToken({
        projectId: "42",
        accountId: "57",
        name,
        expiresAt: "2029-12-14",
        now,
      }),
    ).rejects.toThrow("gitlab_service_account_expiry_invalid");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
