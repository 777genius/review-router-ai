import type { PrismaClient } from "@prisma/client";
import { expect, it, vi } from "vitest";
import type { DashboardMutationActor } from "../../../workspace-access/server";
import { gitlabCapability } from "./provider-setup-view";

const authorize = vi.hoisted(() => vi.fn());
vi.mock("../../../repository/server", async (importOriginal) => {
  const { assertGatewayReviewActorUnchanged } =
    await importOriginal<typeof import("../../../repository/server")>();
  return {
    assertGatewayReviewActorUnchanged,
    loadDashboardRepository: async () => ({ id: "project" }),
    assertRepositoryConfigMutable: vi.fn(),
    assertDashboardScmRepositoryConfigMutationAllowed: authorize,
  };
});

it("admits a Maintainer's first project grant in the dialog, but rejects an actor switch or replacement grant", async () => {
  const signedIn: DashboardMutationActor = {
    userId: "member",
    actor: "user:github:member",
    sourceProvider: "github",
    externalUserId: "7",
    sourceLogin: "member",
    githubLogin: "member",
    githubUserId: "7",
  };
  const maintainer = (revision: number): DashboardMutationActor => ({
    ...signedIn,
    accessSource: {
      source: "repo_manager",
      scmProvider: "gitlab",
      capability: "direct_config",
      permission: "maintain",
      roleName: null,
      gitlabGrant: { id: "grant", revision },
    },
  });
  const read = (actor: DashboardMutationActor) =>
    gitlabCapability({} as PrismaClient, "workspace", actor, "project");

  authorize.mockResolvedValue(maintainer(1));
  await expect(read(signedIn)).resolves.toBe("direct_config");
  await expect(read({ ...signedIn, userId: "other" })).resolves.toBeNull();
  await expect(read(maintainer(2))).resolves.toBeNull();
});
