import { describe, expect, it, vi } from "vitest";
import { LiveReviewPublicationLifecycleStatus } from "@reviewrouter/features-review-publishing/v2";
import { createScmPublicationLifecycleRouter } from "./review-publication-lifecycle-routing";

const scope = {
  workspaceId: "workspace",
  repositoryConnectionId: "repository",
  scmRepositoryIdentityId: "identity",
  pullRequestNumber: 42,
};
function fixture(provider: string | null, gitlabAvailable = true) {
  const github = {
    resolve: vi.fn(async () => ({
      status: LiveReviewPublicationLifecycleStatus.Missing as const,
    })),
  };
  const gitlab = {
    resolve: vi.fn(async () => ({
      status: LiveReviewPublicationLifecycleStatus.Missing as const,
    })),
  };
  return {
    github,
    gitlab,
    router: createScmPublicationLifecycleRouter({
      provider: async () => provider,
      github,
      ...(gitlabAvailable ? { gitlab } : {}),
    }),
  };
}
describe("SCM publication lifecycle routing", () => {
  it.each([null, "unknown"])(
    "fails closed for unavailable repository provider %s",
    async (provider) => {
      const f = fixture(provider);
      expect(await f.router.resolve(scope)).toEqual({
        status: LiveReviewPublicationLifecycleStatus.Unavailable,
      });
      expect(f.github.resolve).not.toHaveBeenCalled();
      expect(f.gitlab.resolve).not.toHaveBeenCalled();
    },
  );
  it("does not use GitHub when the GitLab adapter is unavailable", async () => {
    const f = fixture("gitlab", false);
    expect(await f.router.resolve(scope)).toEqual({
      status: LiveReviewPublicationLifecycleStatus.Unavailable,
    });
    expect(f.github.resolve).not.toHaveBeenCalled();
  });
  it.each(["github", "gitlab"] as const)(
    "uses only the durable %s binding",
    async (provider) => {
      const f = fixture(provider);
      await f.router.resolve(scope);
      expect(f[provider].resolve).toHaveBeenCalledExactlyOnceWith(scope);
      expect(
        f[provider === "github" ? "gitlab" : "github"].resolve,
      ).not.toHaveBeenCalled();
    },
  );
  it("does not try the other SCM after an adapter failure", async () => {
    const f = fixture("gitlab");
    f.gitlab.resolve.mockRejectedValueOnce(new Error("access_revoked"));
    await expect(f.router.resolve(scope)).rejects.toThrow("access_revoked");
    expect(f.github.resolve).not.toHaveBeenCalled();
  });
});
