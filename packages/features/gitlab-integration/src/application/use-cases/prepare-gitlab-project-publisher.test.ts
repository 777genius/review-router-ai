import { describe, expect, it, vi } from "vitest";
import {
  prepareGitLabProjectPublisher,
  type GitLabPublisherJournal,
} from "./prepare-gitlab-project-publisher";

const attemptId = "01234567-89ab-4cde-8fab-0123456789ab";
const username = "reviewrouter_0123456789ab4cde8fab0123456789ab";
const input = {
  projectId: "42",
  workspaceId: "workspace",
  userId: "user",
  authorizationId: "authorization",
  authorizationRevision: 3,
  now: new Date("2026-12-13T12:00:00Z"),
};

function fixture() {
  const phases: string[] = [];
  let current = "claimed";
  const journal: GitLabPublisherJournal = {
    begin: vi.fn(async () => ({ attemptId, username })),
    transition: vi.fn(async ({ from, to, ...receipt }) => {
      expect(from).toBe(current);
      expect(JSON.stringify(receipt)).not.toContain("test_publisher_secret");
      current = to;
      phases.push(to);
    }),
    requireRepair: vi.fn(async () => {
      current = "repair_required";
    }),
    release: vi.fn(async () => {
      current = "released";
    }),
  };
  const provider = {
    assertProjectReviewVariablesAbsent: vi.fn(async () => {}),
    createAccount: vi.fn(async () => ({ accountId: "57" })),
    addDeveloper: vi.fn(async () => {}),
    createToken: vi.fn(async () => ({
      tokenId: "81",
      token: "test_publisher_secret",
    })),
  };
  const assertCurrent = vi.fn(async () => {});
  return { journal, provider, assertCurrent, phases, state: () => current };
}

describe("prepare a GitLab project publisher", () => {
  it("journals every external mutation and returns the secret only in memory", async () => {
    const f = fixture();
    const result = await prepareGitLabProjectPublisher(input, f);
    expect(result).toEqual({
      attemptId,
      accountId: "57",
      tokenId: "81",
      token: "test_publisher_secret",
    });
    expect(f.phases).toEqual([
      "account_pending",
      "account_created",
      "membership_pending",
      "membership_created",
      "token_pending",
      "token_created",
      "installing",
    ]);
    expect(f.provider.createAccount).toHaveBeenCalledWith({
      projectId: "42",
      username,
    });
    expect(f.provider.createToken).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "42",
        accountId: "57",
        expiresAt: "2027-01-12",
      }),
    );
    expect(f.assertCurrent).toHaveBeenCalledTimes(6);
  });

  it("does not create a journal or account when an existing project variable conflicts", async () => {
    const f = fixture();
    f.provider.assertProjectReviewVariablesAbsent.mockRejectedValueOnce(
      new Error("gitlab_project_variable_conflict"),
    );
    await expect(prepareGitLabProjectPublisher(input, f)).rejects.toThrow(
      "gitlab_project_variable_conflict",
    );
    expect(f.journal.begin).not.toHaveBeenCalled();
    expect(f.provider.createAccount).not.toHaveBeenCalled();
  });

  it("requires repair after a provider outcome is uncertain, without replaying it", async () => {
    const f = fixture();
    f.provider.createToken.mockRejectedValueOnce(new Error("network_detail"));
    await expect(prepareGitLabProjectPublisher(input, f)).rejects.toThrow(
      "gitlab_project_setup_repair_required",
    );
    expect(f.provider.createToken).toHaveBeenCalledOnce();
    expect(f.journal.requireRepair).toHaveBeenCalledWith(attemptId);
    expect(f.state()).toBe("repair_required");
  });

  it("releases the attempt when account creation is rate limited", async () => {
    const f = fixture();
    f.provider.createAccount.mockRejectedValueOnce(
      new Error("gitlab_service_account_api_error_429"),
    );
    await expect(prepareGitLabProjectPublisher(input, f)).rejects.toThrow(
      "gitlab_service_account_rate_limited",
    );
    expect(f.journal.release).toHaveBeenCalledWith(attemptId);
    expect(f.journal.requireRepair).not.toHaveBeenCalled();
  });

  it("stops before the next provider write when the user's authorization changes", async () => {
    const f = fixture();
    f.assertCurrent
      .mockResolvedValueOnce()
      .mockResolvedValueOnce()
      .mockRejectedValueOnce(new Error("revoked"));
    await expect(prepareGitLabProjectPublisher(input, f)).rejects.toThrow(
      "gitlab_project_setup_repair_required",
    );
    expect(f.provider.createAccount).not.toHaveBeenCalled();
    expect(f.journal.requireRepair).toHaveBeenCalledOnce();
  });
});
