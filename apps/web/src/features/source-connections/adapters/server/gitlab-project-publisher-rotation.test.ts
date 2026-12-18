import { describe, expect, it, vi } from "vitest";
import { rotateGitLabProjectPublisher } from "./gitlab-project-publisher-rotation";

const input = {
  projectId: "42",
  fullName: "team/project",
  workspaceId: "workspace",
  userId: "user",
  authorizationId: "authorization",
  authorizationRevision: 3,
  attemptId: "attempt",
  installationId: "installation",
  accountId: "57",
  tokenId: "81",
};
const rotationAttemptId = "147f7ae7-4166-4244-9dcc-3306d1e77f76";
function fixture() {
  const calls: string[] = [];
  const dependencies = {
    journal: {
      beginRotation: vi.fn(async () => {
        calls.push("claim");
        return rotationAttemptId;
      }),
      recordRotationToken: vi.fn(async () => {
        calls.push("record-token");
      }),
      recordRotationFile: vi.fn(async () => {
        calls.push("record-file");
      }),
      completeRotation: vi.fn(async () => {
        calls.push("complete");
      }),
      requireRepair: vi.fn(async () => {
        calls.push("repair");
      }),
    },
    accounts: {
      createToken: vi.fn(async () => {
        calls.push("create-token");
        return { tokenId: "82", token: "new-token-secret" };
      }),
      revokeToken: vi.fn(async () => {
        calls.push("revoke-old");
      }),
    },
    gateway: {
      replaceEncryptedProjectPublisher: vi.fn(async () => {
        calls.push("replace-file");
      }),
    },
    assertCurrent: vi.fn(async () => {}),
    now: () => new Date("2030-01-01T12:00:00Z"),
  };
  return { calls, dependencies };
}
describe("project publisher rotation", () => {
  it("journals each step and revokes only after the new encrypted file is verified", async () => {
    const f = fixture();
    await rotateGitLabProjectPublisher(input, f.dependencies);
    expect(f.calls).toEqual([
      "claim",
      "create-token",
      "record-token",
      "replace-file",
      "record-file",
      "revoke-old",
      "complete",
    ]);
    expect(f.dependencies.accounts.revokeToken).toHaveBeenCalledWith({
      projectId: "42",
      accountId: "57",
      tokenId: "81",
    });
    expect(
      JSON.stringify(f.dependencies.journal.recordRotationToken.mock.calls),
    ).not.toContain("new-token-secret");
  });
  it.each(["createToken", "replaceFile", "revokeToken"])(
    "requires repair after an uncertain %s and never repeats it",
    async (step) => {
      const f = fixture();
      const target =
        step === "createToken"
          ? f.dependencies.accounts.createToken
          : step === "replaceFile"
            ? f.dependencies.gateway.replaceEncryptedProjectPublisher
            : f.dependencies.accounts.revokeToken;
      target.mockRejectedValueOnce(new Error("provider secret"));
      await expect(
        rotateGitLabProjectPublisher(input, f.dependencies),
      ).rejects.toThrow("gitlab_project_setup_repair_required");
      expect(target).toHaveBeenCalledOnce();
      expect(f.dependencies.journal.requireRepair).toHaveBeenCalledWith(
        "attempt",
      );
      expect(f.dependencies.journal.completeRotation).not.toHaveBeenCalled();
      if (step !== "revokeToken")
        expect(f.dependencies.accounts.revokeToken).not.toHaveBeenCalled();
    },
  );
  it("does not alter the journal if another rotation already claimed the project", async () => {
    const f = fixture();
    f.dependencies.journal.beginRotation.mockRejectedValueOnce(
      new Error("gitlab_project_setup_changed"),
    );
    await expect(
      rotateGitLabProjectPublisher(input, f.dependencies),
    ).rejects.toThrow("gitlab_project_setup_changed");
    expect(f.dependencies.accounts.createToken).not.toHaveBeenCalled();
    expect(f.dependencies.journal.requireRepair).not.toHaveBeenCalled();
  });
});
