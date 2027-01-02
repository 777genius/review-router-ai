import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DashboardMutationActor } from "../../../workspace-access/server";
import type { DashboardRepository } from "./dashboard-repository-guards";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), receipt: vi.fn() }));
vi.mock("../../../workspace-access/server", () => ({
  assertDashboardRepositoryConfigMutationAllowed: mocks.authorize,
}));
vi.mock("../../../source-connections/server", () => ({
  createGitLabMutationContext: vi.fn(),
}));
vi.mock("../../../../platform/database/prisma", () => ({
  getPrisma: () => ({
    gitLabProjectProvisioning: { findFirst: mocks.receipt },
  }),
}));
import { assertDashboardScmRepositoryConfigMutationAllowed as authorize } from "./dashboard-repository-mutation-authorization";
import { assertGatewayReviewActorUnchanged } from "./dashboard-repository-guards";

const repository = {
  provider: "gitlab",
  workspaceId: "w",
  sourceBaseUrl: "https://gitlab.example.org",
  externalRepositoryId: "12",
} as DashboardRepository;
const actor = (id: string, revision: number) =>
  ({
    userId: "u",
    accessSource: {
      source: "repo_manager",
      scmProvider: "gitlab",
      gitlabGrant: { id, revision },
    },
  }) as DashboardMutationActor;
describe("managed review write authority", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.authorize.mockResolvedValue(actor("current", 3));
  });
  it("rejects an active Basic project even for an authorized user", async () => {
    mocks.receipt.mockResolvedValue(null);
    await expect(authorize("w", repository)).rejects.toThrow(
      "installation_not_active",
    );
    expect(mocks.receipt).toHaveBeenCalledWith({
      where: {
        workspaceId: "w",
        projectId: "12",
        sourceBaseUrl: repository.sourceBaseUrl,
        phase: "completed",
      },
      select: { id: true },
    });
  });
  it("requires permission before reading a receipt", async () => {
    mocks.authorize.mockRejectedValue(
      new Error("repository_mutation_forbidden"),
    );
    await expect(authorize("w", repository)).rejects.toThrow(
      "repository_mutation_forbidden",
    );
    expect(mocks.receipt).not.toHaveBeenCalled();
  });
  it("validates the receipt on recheck and rejects a replacement grant for the same user", async () => {
    mocks.receipt
      .mockResolvedValueOnce({ id: "managed" })
      .mockResolvedValueOnce(null);
    const original = await authorize("w", repository);
    expect(() =>
      assertGatewayReviewActorUnchanged(original, actor("current", 3)),
    ).not.toThrow();
    for (const next of [actor("current", 4), actor("new", 3)])
      expect(() => assertGatewayReviewActorUnchanged(original, next)).toThrow(
        "gateway_review_config_denied",
      );
    await expect(authorize("w", repository)).rejects.toThrow(
      "installation_not_active",
    );
  });
});
