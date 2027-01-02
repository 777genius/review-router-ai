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
    externalRepositoryId: "123",
    selected: true,
    archived: false,
    sourceBaseUrl:
      provider === "gitlab" ? "https://gitlab.com" : "https://github.com",
  });
  const findIdentity = vi.fn().mockResolvedValue({
    currentWorkspaceId: "workspace",
    currentRepositoryConnectionId: "repository",
    provider,
    normalizedSourceBaseUrl:
      provider === "gitlab" ? "https://gitlab.com" : "https://github.com",
    externalRepositoryId: "123",
    boundAt: new Date(),
    unboundAt: null,
  });
  const prisma = {
    repositoryConnection: { findUnique },
    scmRepositoryIdentity: { findUnique: findIdentity },
  } as unknown as Pick<
    PrismaClient,
    "repositoryConnection" | "scmRepositoryIdentity"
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
    findIdentity,
    github,
    gitlab,
    router: new ReviewRequestedProviderGateway(prisma, github, gitlab),
    withoutGitlab: new ReviewRequestedProviderGateway(prisma, github),
  };
}
describe("review dispatch provider routing", () => {
  it("retains the prepared submission result and request identity", async () => {
    const f = fixture("gitlab");
    const signal = new AbortController().signal;
    const prepared = await f.router.prepare({ intent, signal });
    expect(await prepared.submit(signal)).toEqual({
      status: ReviewRequestedDispatchSubmissionStatus.Accepted,
      sourceRunId: "1",
      sourceRunAttempt: "1",
    });
    expect(f.gitlab.prepare).toHaveBeenCalledExactlyOnceWith({
      intent,
      signal,
    });
    const submit = (await f.gitlab.prepare.mock.results[0]!.value).submit;
    expect(submit).toHaveBeenCalledExactlyOnceWith(signal);
    expect(f.github.prepare).not.toHaveBeenCalled();
  });
  it("retains the explicit refusal for an unknown SCM", async () => {
    const f = fixture("gitlab");
    f.findUnique.mockResolvedValue({
      ...(await f.findUnique()),
      provider: "unknown",
    });
    f.findIdentity.mockResolvedValue({
      ...(await f.findIdentity()),
      provider: "unknown",
    });
    await expect(f.router.prepare({ intent })).rejects.toThrow(
      "provider_unsupported",
    );
    expect(f.github.prepare).not.toHaveBeenCalled();
    expect(f.gitlab.prepare).not.toHaveBeenCalled();
  });
  it("refuses an unavailable GitLab adapter without falling back to GitHub", async () => {
    const f = fixture("gitlab");
    await expect(f.withoutGitlab.prepare({ intent })).rejects.toThrow(
      "provider_unavailable",
    );
    expect(f.github.prepare).not.toHaveBeenCalled();
  });

  it.each([
    { provider: "unknown" },
    { selected: false },
    { archived: true },
    { sourceBaseUrl: "https://another.example" },
    { externalRepositoryId: "456" },
  ])(
    "refuses unsupported or changed durable repository facts %j",
    async (change) => {
      const f = fixture("gitlab");
      f.findUnique.mockResolvedValue({ ...(await f.findUnique()), ...change });
      await expect(f.router.prepare({ intent })).rejects.toThrow();
      expect(f.github.prepare).not.toHaveBeenCalled();
      expect(f.gitlab.prepare).not.toHaveBeenCalled();
    },
  );

  it.each([
    null,
    { currentWorkspaceId: "other" },
    { currentRepositoryConnectionId: "other" },
    { boundAt: null },
    { unboundAt: new Date() },
  ])("refuses a removed or rebound identity %j", async (change) => {
    const f = fixture("gitlab");
    f.findIdentity.mockResolvedValue(
      change === null ? null : { ...(await f.findIdentity()), ...change },
    );
    await expect(f.router.prepare({ intent })).rejects.toThrow(
      "repository_unavailable",
    );
    expect(f.github.prepare).not.toHaveBeenCalled();
    expect(f.gitlab.prepare).not.toHaveBeenCalled();
  });

  it("rechecks the route before submission after asynchronous preparation", async () => {
    const f = fixture("gitlab");
    const prepared = await f.router.prepare({ intent });
    const submit = (await f.gitlab.prepare.mock.results[0]!.value).submit;
    f.findUnique.mockResolvedValue(null);
    await expect(prepared.submit()).rejects.toThrow("repository_unavailable");
    expect(submit).not.toHaveBeenCalled();
    expect(f.github.prepare).not.toHaveBeenCalled();
  });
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
