import { describe, expect, it, vi } from "vitest";
import { prepareProtectedGitLabPublisher } from "./prepare-protected-gitlab-publisher";

describe("protected GitLab publisher preparation", () => {
  function fixture() {
    const journal = {
      begin: vi.fn().mockResolvedValue({
        attemptId: "147f7ae7-4166-4244-9dcc-3306d1e77f76",
        username: "reviewrouter_147f7ae7416642449dcc3306d1e77f76",
      }),
      transition: vi.fn(),
      requireRepair: vi.fn(),
      release: vi.fn(),
    };
    const credentials = { save: vi.fn() };
    const provider = {
      assertProjectReviewVariablesAbsent: vi.fn(),
      createAccount: vi.fn().mockResolvedValue({ accountId: "57" }),
      addDeveloper: vi.fn(),
      createToken: vi
        .fn()
        .mockResolvedValue({ tokenId: "88", token: "synthetic-bot-token" }),
    };
    const input = {
      projectId: "123",
      workspaceId: "workspace",
      userId: "user",
      authorizationId: "auth",
      authorizationRevision: 3,
      now: new Date("2026-12-14T12:00:00Z"),
    };
    return {
      input,
      dependencies: { journal, credentials, provider, assertCurrent: vi.fn() },
      journal,
      credentials,
    };
  }
  it("persists the project bot token and never returns it to the installer", async () => {
    const f = fixture();
    const result = await prepareProtectedGitLabPublisher(
      f.input,
      f.dependencies,
    );
    expect(result).toEqual({
      attemptId: "147f7ae7-4166-4244-9dcc-3306d1e77f76",
      accountId: "57",
      tokenId: "88",
    });
    expect(JSON.stringify(result)).not.toContain("synthetic-bot-token");
    expect(f.credentials.save).toHaveBeenCalledWith(
      expect.objectContaining({
        token: "synthetic-bot-token",
        expiresAt: new Date("2027-01-13T00:00:00Z"),
      }),
    );
  });
  it("requires repair rather than replaying account creation if custody fails", async () => {
    const f = fixture();
    f.credentials.save.mockRejectedValueOnce(new Error("private"));
    await expect(
      prepareProtectedGitLabPublisher(f.input, f.dependencies),
    ).rejects.toThrow("gitlab_project_setup_repair_required");
    expect(f.journal.requireRepair).toHaveBeenCalledWith(
      "147f7ae7-4166-4244-9dcc-3306d1e77f76",
    );
  });
});
