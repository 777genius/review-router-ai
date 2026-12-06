import { describe, expect, it, vi } from "vitest";
import { PrismaRepositoryConnectionRepository } from "@reviewrouter/features-repositories";
import { PrismaWorkflowProvisioningRepository } from "@reviewrouter/features-workflow-provisioning/composition";
import { PrismaWorkflowProvisioningStatusAuthority } from "@reviewrouter/features-workflow-provisioning/composition";
import {
  conflict,
  createProvisioningPrisma,
  identity,
  initialCandidate,
  record,
} from "../../../../../../../../packages/features/workflow-provisioning/src/tests/provisioning-prisma-fixture";

describe("provisioning attempt writers", () => {
  it("records the attempt before work, persists its PR and ignores stale failure/completion", async () => {
    const f = createProvisioningPrisma(null);
    const writer = new PrismaWorkflowProvisioningRepository(f.prisma as never);
    const authority = new PrismaWorkflowProvisioningStatusAuthority(
      f.prisma as never,
    );
    const attempt = await writer.beginAttempt(record);
    expect(f.current()?.status).toBe("not_started");
    await writer.markSetupPullRequestOpen({
      ...record,
      ...attempt,
      pullRequestUrl: initialCandidate.pullRequestUrl,
    });
    expect(
      await authority.markConfigured({
        ...identity,
        setupBranch: attempt.branch,
      }),
    ).toBe(true);
    await writer.markFailed({
      ...record,
      ...attempt,
      errorMessage: "late failure",
    });
    await writer.markSetupPullRequestOpen({
      ...record,
      ...attempt,
      pullRequestUrl: "https://github.com/acme/widget/pull/8",
    });
    expect(f.current()).toMatchObject({
      status: "configured",
      pullRequestUrl: initialCandidate.pullRequestUrl,
    });
  });
  it.each(["markSetupPullRequestOpen", "markFailed"] as const)(
    "reports the final %s update count, even after a matching read",
    async (method) => {
      const f = createProvisioningPrisma(null);
      const writer = new PrismaWorkflowProvisioningRepository(
        f.prisma as never,
      );
      const attempt = await writer.beginAttempt(record);
      f.workflowProvisioning.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(writer[method]({ ...record, ...attempt })).resolves.toBe(
        "superseded",
      );
      expect(f.current()?.status).toBe("not_started");
      await expect(writer[method]({ ...record, ...attempt })).resolves.toBe(
        "applied",
      );
      await expect(writer[method]({ ...record, ...attempt })).resolves.toBe(
        "superseded",
      );
    },
  );
  it("permits an explicit new attempt and fences the previous one", async () => {
    const f = createProvisioningPrisma({
      ...initialCandidate,
      status: "configured",
    });
    const writer = new PrismaWorkflowProvisioningRepository(f.prisma as never);
    const first = await writer.beginAttempt(record);
    const second = await writer.beginAttempt(record);
    expect(first.attemptId).not.toBe(second.attemptId);
    await writer.markFailed({ ...record, ...first, errorMessage: "old" });
    expect(f.current()).toMatchObject({
      attemptId: second.attemptId,
      status: "not_started",
    });
    await writer.markFailed({ ...record, ...second, errorMessage: "new" });
    expect(f.current()).toMatchObject({
      status: "failed",
      errorMessage: "new",
    });
  });
  it("does not erase PR identity when auditing fails after opening", async () => {
    const f = createProvisioningPrisma(null);
    const writer = new PrismaWorkflowProvisioningRepository(f.prisma as never);
    const attempt = await writer.beginAttempt(record);
    await writer.markSetupPullRequestOpen({
      ...record,
      ...attempt,
      pullRequestUrl: initialCandidate.pullRequestUrl,
    });
    await writer.markFailed({
      ...record,
      ...attempt,
      pullRequestUrl: null,
      errorMessage: "audit error",
    });
    expect(f.current()).toMatchObject({
      status: "setup_pr_open",
      pullRequestUrl: initialCandidate.pullRequestUrl,
    });
  });
  it("re-reads after conflict and cannot regress a concurrent confirmation", async () => {
    const f = createProvisioningPrisma(null);
    const writer = new PrismaWorkflowProvisioningRepository(f.prisma as never);
    const attempt = await writer.beginAttempt(record);
    f.workflowProvisioning.updateMany.mockImplementationOnce(async () => {
      f.replace({
        ...f.current()!,
        status: "configured",
        revision: attempt.revision + 1,
        pullRequestUrl: initialCandidate.pullRequestUrl,
      });
      throw conflict();
    });
    await writer.markFailed({ ...record, ...attempt, errorMessage: "old" });
    expect(f.current()?.status).toBe("configured");
    expect(f.workflowProvisioning.findUnique).toHaveBeenCalledTimes(3);
  });
  it("rejects a stale workspace/installation after transfer", async () => {
    const f = createProvisioningPrisma(null);
    const writer = new PrismaWorkflowProvisioningRepository(f.prisma as never);
    const attempt = await writer.beginAttempt(record);
    f.transfer();
    await writer.markFailed({ ...record, ...attempt });
    expect(f.current()?.status).toBe("not_started");
    await expect(writer.beginAttempt(record)).rejects.toThrow(
      "repository_not_found",
    );
  });

  it.each([true, false])(
    "fences a two-workspace transfer idempotently (existing authority: %s)",
    async (hasAuthority) => {
      const f = createProvisioningPrisma(
        hasAuthority ? { ...initialCandidate, status: "configured" } : null,
      );
      let repository = {
        id: record.repositoryId,
        workspaceId: record.workspaceId,
        installationId: record.installationId,
        inventoryGeneration: 0n,
        selected: true,
        scmRepositoryIdentityId: null,
        defaultBranch: "main",
        fullName: "acme/widget",
      };
      const destination = {
        id: "installation_2",
        workspaceId: "workspace_2",
      };
      const repositoryConnection = {
        ...f.repositoryConnection,
        findUnique: vi.fn(async () => ({ ...repository })),
        findMany: vi.fn(async () => [
          { ...repository, githubRepositoryId: 456n },
        ]),
        upsert: vi.fn(),
        updateMany: vi.fn(
          async ({ where, data }: { where: { id?: string }; data: object }) => {
            if (where.id !== repository.id) return { count: 0 };
            repository = { ...repository, ...data };
            return { count: 1 };
          },
        ),
      };
      const tx = {
        $queryRaw: vi.fn(async () => [{ locked: 1 }]),
        gitHubInstallation: { findUnique: vi.fn(async () => destination) },
        repositoryConnection,
        workflowProvisioning: f.workflowProvisioning,
      };
      f.prisma.$transaction.mockImplementation(async (work) => work({ ...tx }));
      const prisma = {
        ...f.prisma,
        repositoryConnection,
        gitHubInstallation: { findUnique: vi.fn(async () => destination) },
      };
      const sync = new PrismaRepositoryConnectionRepository(prisma as never);
      const input = {
        inventoryGeneration: 1n,
        githubInstallationId: "124",
        syncedAt: new Date("2026-09-05T00:00:00Z"),
        repositories: [
          {
            githubRepositoryId: "456",
            owner: "acme",
            name: "widget",
            fullName: "acme/widget",
            defaultBranch: "main",
            visibility: "private" as const,
            archived: false,
            stargazersCount: 0,
          },
        ],
      };

      await expect(sync.syncInstallationRepositories(input)).rejects.toThrow(
        "repository_transfer_reconnect_reselection_required",
      );
      expect(repository).toMatchObject({
        workspaceId: record.workspaceId,
        installationId: record.installationId,
        inventoryGeneration: 1n,
        selected: false,
      });
      expect(repositoryConnection.upsert).not.toHaveBeenCalled();
      const fenced = f.current() ? { ...f.current()! } : null;
      if (hasAuthority) {
        expect(fenced).toMatchObject({
          workspaceId: record.workspaceId,
          installationId: record.installationId,
          status: "not_started",
          pullRequestUrl: null,
          pullRequestHeadSha: null,
          errorMessage: "repository_transfer_reconnect_reselection_required",
        });
        expect(fenced!.attemptId).not.toBe(initialCandidate.attemptId);
      } else {
        expect(fenced).toBeNull();
      }

      await expect(sync.syncInstallationRepositories(input)).rejects.toThrow(
        "repository_transfer_reconnect_reselection_required",
      );
      expect(f.current()).toEqual(fenced);
      expect(f.workflowProvisioning.updateMany).toHaveBeenCalledTimes(
        hasAuthority ? 1 : 0,
      );
      expect(repositoryConnection.upsert).not.toHaveBeenCalled();
      expect(f.prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: "Serializable",
      });
    },
  );
});
