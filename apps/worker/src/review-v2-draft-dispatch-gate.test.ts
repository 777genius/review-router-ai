import { describe, expect, it, vi } from "vitest";
import {
  createProviderDraftDispatchGate,
  createWorkspaceDraftDispatchGate,
  type DraftDispatchRepository,
} from "./review-v2-draft-dispatch-gate";
import {
  ReviewRequestEligibilityStatus,
  type ReviewRequestEligibility,
} from "./review-v2-request-ingress-handler";
import type { ReviewRequestedIntent } from "@reviewrouter/features-review-executions";

const intent = {
  workspaceId: "workspace-1",
  repositoryConnectionId: "repository-1",
  pullRequestNumber: 42,
};
const repository: DraftDispatchRepository = {
  workspaceId: "workspace-1",
  fullName: "acme/widget",
  githubInstallationId: "123",
};
const current = (draft: boolean): ReviewRequestEligibility => ({
  status: ReviewRequestEligibilityStatus.Current,
  state: "open",
  draft,
  baseSha: "a".repeat(40),
  headSha: "b".repeat(40),
  headRepositoryFullName: "acme/widget",
  authorType: "User",
});

function fixture(input: {
  readonly reviewDrafts: boolean;
  readonly repository?: DraftDispatchRepository | null;
  readonly eligibility?: ReviewRequestEligibility;
}) {
  const findGitHubRepository = vi.fn(async () =>
    input.repository === undefined ? repository : input.repository,
  );
  const load = vi.fn(async () => input.eligibility ?? current(false));
  const gate = createWorkspaceDraftDispatchGate({
    reviewDrafts: async (workspaceId) => {
      expect(workspaceId).toBe("workspace-1");
      return input.reviewDrafts;
    },
    findGitHubRepository,
    eligibility: { load },
  });
  return { gate, findGitHubRepository, load };
}

describe("workspace draft dispatch gate", () => {
  it("dispatches without any repository or GitHub read while drafts are reviewed", async () => {
    const { gate, findGitHubRepository, load } = fixture({
      reviewDrafts: true,
      eligibility: current(true),
    });
    await expect(gate(intent)).resolves.toBe(true);
    expect(findGitHubRepository).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it.each([
    [false, true],
    [true, false],
  ])(
    "re-reads GitHub when drafts are off (draft=%s -> dispatch=%s)",
    async (draft, expected) => {
      const { gate, load } = fixture({
        reviewDrafts: false,
        eligibility: current(draft),
      });
      await expect(gate(intent)).resolves.toBe(expected);
      expect(load).toHaveBeenCalledWith({
        githubInstallationId: "123",
        repositoryFullName: "acme/widget",
        pullRequestNumber: 42,
      });
    },
  );

  it("cancels a pull request that no longer exists", async () => {
    const { gate } = fixture({
      reviewDrafts: false,
      eligibility: { status: ReviewRequestEligibilityStatus.Missing },
    });
    await expect(gate(intent)).resolves.toBe(false);
  });

  it("throws instead of cancelling when GitHub eligibility is unavailable", async () => {
    const { gate } = fixture({
      reviewDrafts: false,
      eligibility: { status: ReviewRequestEligibilityStatus.Unavailable },
    });
    await expect(gate(intent)).rejects.toThrow(
      "review_request_eligibility_unavailable",
    );
  });

  it("propagates a preparation abort signal to the eligibility read", async () => {
    const { gate, load } = fixture({ reviewDrafts: false });
    const controller = new AbortController();
    await expect(gate(intent, controller.signal)).resolves.toBe(true);
    expect(load).toHaveBeenCalledWith({
      githubInstallationId: "123",
      repositoryFullName: "acme/widget",
      pullRequestNumber: 42,
      signal: controller.signal,
    });
  });

  it.each([
    ["missing", null],
    ["moved to another workspace", { ...repository, workspaceId: "other" }],
  ])(
    "cancels without a GitHub read when the repository is %s",
    async (_case, found) => {
      const { gate, load } = fixture({
        reviewDrafts: false,
        repository: found,
      });
      await expect(gate(intent)).resolves.toBe(false);
      expect(load).not.toHaveBeenCalled();
    },
  );
});

describe("provider draft dispatch gate", () => {
  it.each(["github", "gitlab"] as const)(
    "routes %s draft checks to its provider",
    async (providerName) => {
      const provider = vi.fn().mockResolvedValue(providerName);
      const github = vi.fn().mockResolvedValue(true);
      const gitlab = vi.fn().mockResolvedValue(false);
      const gate = createProviderDraftDispatchGate({
        reviewDrafts: async () => false,
        provider,
        github,
        gitlab,
      });
      const fullIntent = intent as ReviewRequestedIntent;
      await expect(gate(fullIntent)).resolves.toBe(providerName === "github");
      expect(
        providerName === "github" ? github : gitlab,
      ).toHaveBeenCalledOnce();
      expect(
        providerName === "github" ? gitlab : github,
      ).not.toHaveBeenCalled();
    },
  );
  it("does not query provider state when draft reviews are enabled", async () => {
    const provider = vi.fn();
    const github = vi.fn();
    const gitlab = vi.fn();
    const gate = createProviderDraftDispatchGate({
      reviewDrafts: async () => true,
      provider,
      github,
      gitlab,
    });
    await expect(gate(intent as ReviewRequestedIntent)).resolves.toBe(true);
    expect(provider).not.toHaveBeenCalled();
  });
});
