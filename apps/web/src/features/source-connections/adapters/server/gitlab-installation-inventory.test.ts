import { describe, expect, it, vi } from "vitest";
import type {
  GitLabBulkProvisionResult,
  GitLabGroupProject,
} from "@reviewrouter/features-gitlab-integration";
import { PrismaGitLabInstallationInventory } from "./gitlab-installation-inventory";

const started = new Date("2026-10-31T10:00:00.000Z");

function project(id: string): GitLabGroupProject {
  return {
    projectId: id,
    fullName: `team/repository-${id}`,
    name: `repository-${id}`,
    defaultBranch: "main",
    webUrl: null,
    visibility: "private",
    archived: false,
  };
}

function provision(): GitLabBulkProvisionResult {
  return {
    protocolVersion: 1,
    requested: 2,
    succeeded: 1,
    failed: 1,
    sharedVariablesConfigured: 0,
    results: [
      {
        projectId: "101",
        status: "fulfilled",
        result: {
          mode: "ci_config_path",
          ciConfigPath: ".gitlab/reviewrouter.yml",
          variablesConfigured: 3,
        },
      },
      {
        projectId: "102",
        status: "rejected",
        error: { code: "gitlab_api_error_403", retryable: false },
      },
    ],
  };
}

/** Prisma 7 + adapter-pg shape of a PostgreSQL error from a raw query. */
function postgresFailure(sqlState: string, message: string) {
  return Object.assign(new Error(`Raw query failed. Code: ${sqlState}`), {
    code: "P2010",
    meta: {
      driverAdapterError: {
        name: "DriverAdapterError",
        cause: {
          originalCode: sqlState,
          originalMessage: message,
          kind: "postgres",
        },
      },
    },
  });
}

function fakePrisma() {
  // Arguments of rr_gitlab_inventory_apply, in bind order.
  const routine =
    vi.fn<(values: readonly unknown[]) => Promise<{ applied: number }[]>>();
  routine.mockResolvedValue([{ applied: 1 }]);
  // No RepositoryConnection delegate: the web role has no table writes, so
  // any direct write would fail here as it fails in production.
  const tx = {
    $queryRaw: vi.fn(
      async (strings: TemplateStringsArray, ...values: unknown[]) =>
        strings.join("?").includes("rr_gitlab_inventory_apply")
          ? routine(values)
          : [],
    ),
    gitLabInstallation: {
      findUnique: vi.fn(
        async (): Promise<{ lastInstalledAt: Date | null } | null> => null,
      ),
      upsert: vi.fn(async () => ({ id: "installation_1" })),
    },
  };
  const prisma = {
    $queryRaw: vi.fn(async () => [{ requestedAt: started }]),
    $transaction: vi.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    ),
  };
  return {
    tx,
    routine,
    prisma,
    inventory: new PrismaGitLabInstallationInventory(prisma as never),
  };
}

function input() {
  return {
    workspaceId: "workspace_1",
    installedByUserId: "user_1",
    sourceBaseUrl: "https://gitlab.com",
    namespacePath: "team",
    sourceKind: "group" as const,
    requestStartedAt: started,
    selectedProjects: [project("101"), project("102")],
    provision: provision(),
  };
}

describe("PrismaGitLabInstallationInventory", () => {
  it("checks foreign ownership on the exact issuer and project list", async () => {
    const f = fakePrisma();
    const findMany = vi.fn().mockResolvedValue([
      {
        externalRepositoryId: "101",
        fullName: "team/repository-101",
        workspaceId: "other",
        gitlabInstallation: { namespacePath: "team" },
      },
    ]);
    const inventory = new PrismaGitLabInstallationInventory({
      ...f.prisma,
      repositoryConnection: { findMany },
    } as never);
    await expect(
      inventory.assertProjectsNotOwned({
        workspaceId: "workspace_1",
        sourceBaseUrl: "https://gitlab.example",
        namespacePath: "team",
        projects: [project("101"), project("101"), project("102")],
      }),
    ).rejects.toThrow("gitlab_repository_already_owned");
    expect(findMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        retiredAt: null,
        provider: "gitlab",
        sourceBaseUrl: "https://gitlab.example",
        OR: [
          { externalRepositoryId: { in: ["101", "102"] } },
          {
            workspaceId: "workspace_1",
            fullName: { in: ["team/repository-101", "team/repository-102"] },
          },
        ],
      },
      select: {
        externalRepositoryId: true,
        fullName: true,
        workspaceId: true,
        gitlabInstallation: {
          select: {
            id: true,
            workspaceId: true,
            sourceBaseUrl: true,
            namespacePath: true,
          },
        },
      },
    });
  });

  it("rejects an existing same-workspace path owned by a different project ID", async () => {
    const f = fakePrisma();
    const findMany = vi.fn().mockResolvedValue([
      {
        externalRepositoryId: "999",
        fullName: "team/repository-101",
        workspaceId: "workspace_1",
        gitlabInstallation: null,
      },
    ]);
    const inventory = new PrismaGitLabInstallationInventory({
      ...f.prisma,
      repositoryConnection: { findMany },
    } as never);
    await expect(
      inventory.assertProjectsNotOwned({
        workspaceId: "workspace_1",
        sourceBaseUrl: "https://gitlab.com",
        namespacePath: "team",
        projects: [project("101")],
      }),
    ).rejects.toThrow("gitlab_repository_full_name_conflict");
  });

  it("uses database time for concurrent request ordering", async () => {
    const f = fakePrisma();
    await expect(f.inventory.requestStartedAt()).resolves.toEqual(started);
    expect(f.prisma.$queryRaw).toHaveBeenCalledOnce();
  });

  it("applies the snapshot through the owner routine in the summary transaction", async () => {
    const f = fakePrisma();
    await expect(
      f.inventory.record({
        ...input(),
        selectedProjects: [project("101"), project("102"), project("101")],
      }),
    ).resolves.toEqual({ installationId: "installation_1" });
    expect(f.prisma.$transaction).toHaveBeenCalledOnce();
    expect(f.tx.gitLabInstallation.upsert).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        create: expect.objectContaining({
          workspaceId: "workspace_1",
          sourceBaseUrl: "https://gitlab.com",
          lastInstalledAt: started,
        }),
        update: expect.objectContaining({ status: "active" }),
      }),
    );
    expect(f.routine).toHaveBeenCalledOnce();
    const [workspaceId, installationId, sourceBaseUrl, , selected, projects] =
      f.routine.mock.calls[0]![0];
    expect([workspaceId, installationId, sourceBaseUrl]).toEqual([
      "workspace_1",
      "installation_1",
      "https://gitlab.com",
    ]);
    // Every selected id bounds deselection; only provisioned projects are
    // written, with exactly the columns the routine accepts.
    expect(JSON.parse(selected as string)).toEqual(["101", "102"]);
    expect(JSON.parse(projects as string)).toEqual([
      {
        externalRepositoryId: "101",
        owner: "team",
        name: "repository-101",
        fullName: "team/repository-101",
        defaultBranch: "main",
        visibility: "private",
        archived: false,
        setupStatus: "configured",
      },
    ]);
  });

  it("never creates an ownership claim for read-only skipped provisioning", async () => {
    const f = fakePrisma();
    f.routine.mockResolvedValueOnce([{ applied: 0 }]);
    const original = input();
    await f.inventory.record({
      ...original,
      selectedProjects: [project("101")],
      provision: {
        ...original.provision,
        requested: 1,
        succeeded: 1,
        failed: 0,
        results: [
          {
            projectId: "101",
            status: "fulfilled",
            result: {
              mode: "skipped",
              reason: "project_settings_permission_missing",
              lintErrors: [],
            },
          },
        ],
      },
    });
    expect(JSON.parse(f.routine.mock.calls[0]![0][5] as string)).toEqual([]);
    expect(f.tx.gitLabInstallation.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ status: "permission_error" }),
        update: expect.objectContaining({ status: "permission_error" }),
      }),
    );
  });

  it.each([
    [
      "RRGL1",
      "gitlab_repository_already_owned",
      "gitlab_repository_already_owned",
    ],
    [
      "RRGL2",
      "gitlab_repository_installation_conflict",
      "gitlab_repository_installation_conflict",
    ],
    [
      "RRGL3",
      "gitlab_repository_full_name_conflict",
      "gitlab_repository_full_name_conflict",
    ],
    [
      "42883",
      "function public.rr_gitlab_inventory_apply(unknown) does not exist",
      "gitlab_inventory_database_function_missing",
    ],
    [
      "42501",
      "permission denied for function rr_gitlab_inventory_apply",
      "gitlab_inventory_database_grant_missing",
    ],
  ])(
    "maps routine SQLSTATE %s to a stable code",
    async (sqlState, message, code) => {
      const f = fakePrisma();
      const failure = postgresFailure(sqlState, message);
      f.routine.mockRejectedValueOnce(failure);
      const rejection = f.inventory.record(input());
      await expect(rejection).rejects.toThrow(new Error(code));
      await expect(rejection).rejects.toHaveProperty("cause", failure);
    },
  );

  it("does not disguise other database failures as conflicts", async () => {
    const f = fakePrisma();
    const failure = postgresFailure(
      "42501",
      "gitlab_inventory_installation_forbidden",
    );
    f.routine.mockRejectedValueOnce(failure);
    await expect(f.inventory.record(input())).rejects.toBe(failure);
  });

  it("fails when the routine applied a different number of projects", async () => {
    const f = fakePrisma();
    f.routine.mockResolvedValueOnce([{ applied: 0 }]);
    await expect(f.inventory.record(input())).rejects.toThrow(
      "gitlab_inventory_apply_incomplete",
    );
  });

  it("rejects an older overlapping request before changing the snapshot", async () => {
    const f = fakePrisma();
    f.tx.gitLabInstallation.findUnique.mockResolvedValueOnce({
      lastInstalledAt: new Date(started.getTime() + 1000),
    });
    await expect(f.inventory.record(input())).rejects.toThrow(
      "gitlab_install_superseded",
    );
    expect(f.tx.gitLabInstallation.upsert).not.toHaveBeenCalled();
    expect(f.routine).not.toHaveBeenCalled();
  });
});
