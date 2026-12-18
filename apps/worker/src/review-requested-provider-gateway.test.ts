import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@reviewrouter/platform-db";
import {
  ReviewRequestedDispatchLookupStatus,
  ReviewRequestedDispatchRunStatus,
  ReviewRequestedDispatchSubmissionStatus,
  type ReviewRequestedIntent,
} from "@reviewrouter/features-review-executions";
import { ReviewRequestedProviderGateway } from "./review-requested-provider-gateway";

const intent = {
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
} as ReviewRequestedIntent;
function fixture(provider: "github" | "gitlab") {
  const findUnique = vi.fn().mockResolvedValue({
    workspaceId: "workspace",
    scmRepositoryIdentityId: "identity",
    provider,
    sourceBaseUrl:
      provider === "gitlab" ? "https://gitlab.com" : "https://github.com",
  });
  const prisma = { repositoryConnection: { findUnique } } as unknown as Pick<
    PrismaClient,
    "repositoryConnection"
  >;
  const gateway = () => ({
    prepare: vi.fn().mockResolvedValue({
      submit: vi.fn().mockResolvedValue({
        status: ReviewRequestedDispatchSubmissionStatus.Accepted,
        sourceRunId: "1",
        sourceRunAttempt: "1",
      }),
    }),
    findByRequestIdentity: vi.fn().mockResolvedValue({
      status: ReviewRequestedDispatchLookupStatus.Inconclusive,
    }),
    inspectKnownRun: vi
      .fn()
      .mockResolvedValue({ status: ReviewRequestedDispatchRunStatus.Pending }),
    inspectRunnerWait: vi.fn().mockResolvedValue({
      waitingForRunner: false,
      neverStarted: false,
      revisionCurrent: true,
    }),
    cancelKnownRun: vi.fn().mockResolvedValue(undefined),
    isFailedTerminalAttempt: vi.fn().mockResolvedValue(true),
  });
  const github = gateway(),
    gitlab = gateway();
  return {
    findUnique,
    github,
    gitlab,
    router: new ReviewRequestedProviderGateway(prisma, github, gitlab),
  };
}
describe("review dispatch provider routing", () => {
  it.each(["github", "gitlab"] as const)(
    "routes every operation to the durable %s repository",
    async (provider) => {
      const f = fixture(provider);
      await f.router.prepare({ intent });
      await f.router.findByRequestIdentity({ intent });
      await f.router.inspectKnownRun({ intent });
      await f.router.inspectRunnerWait({ intent });
      await f.router.cancelKnownRun({ intent });
      expect(await f.router.isFailedTerminalAttempt({ intent })).toBe(true);
      for (const method of [
        "prepare",
        "findByRequestIdentity",
        "inspectKnownRun",
        "inspectRunnerWait",
        "cancelKnownRun",
        "isFailedTerminalAttempt",
      ] as const) {
        expect(f[provider][method]).toHaveBeenCalledOnce();
        expect(
          f[provider === "github" ? "gitlab" : "github"][method],
        ).not.toHaveBeenCalled();
      }
    },
  );
  it.each([
    null,
    {
      workspaceId: "other",
      scmRepositoryIdentityId: "identity",
      provider: "gitlab",
      sourceBaseUrl: "https://gitlab.com",
    },
    {
      workspaceId: "workspace",
      scmRepositoryIdentityId: "other",
      provider: "gitlab",
      sourceBaseUrl: "https://gitlab.com",
    },
    {
      workspaceId: "workspace",
      scmRepositoryIdentityId: "identity",
      provider: "gitlab",
      sourceBaseUrl: "https://attacker.test",
    },
  ])(
    "does not fall back to another provider for a mismatched repository",
    async (row) => {
      const f = fixture("gitlab");
      f.findUnique.mockResolvedValue(row);
      await expect(f.router.prepare({ intent })).rejects.toThrow();
      expect(f.github.prepare).not.toHaveBeenCalled();
      expect(f.gitlab.prepare).not.toHaveBeenCalled();
    },
  );
  it("does not start provider work after cancellation", async () => {
    const f = fixture("gitlab");
    const controller = new AbortController();
    controller.abort();
    await expect(
      f.router.prepare({ intent, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(f.findUnique).not.toHaveBeenCalled();
  });
});
