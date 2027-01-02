import type { Prisma } from "@prisma/client";
import type { PrismaClient } from "@reviewrouter/platform-db";
import type {
  GitLabBulkProvisionResult,
  GitLabGroupProject,
} from "@reviewrouter/features-gitlab-integration";

/**
 * Persist one GitLab installation inventory snapshot after provider I/O.
 * This is a Web infrastructure adapter, never part of network provisioning.
 */
export class PrismaGitLabInstallationInventory {
  constructor(private readonly prisma: PrismaClient) {}

  async requestStartedAt(): Promise<Date> {
    // Use one database clock across replicas, not their wall clocks.
    const rows = await this.prisma.$queryRaw<{ requestedAt: Date }[]>`
      SELECT clock_timestamp() AS "requestedAt"
    `;
    const value = rows[0]?.requestedAt;
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
      throw new Error("gitlab_inventory_database_clock_unavailable");
    }
    return value;
  }

  /** Fail closed before any external GitLab mutation when ownership already exists. */
  async assertProjectsNotOwned(input: {
    readonly workspaceId: string;
    readonly sourceBaseUrl: string;
    readonly namespacePath: string;
    readonly projects: readonly Pick<
      GitLabGroupProject,
      "projectId" | "fullName"
    >[];
    readonly expectedInstallationId?: string | undefined;
  }): Promise<void> {
    const projectIds = new Set(
      input.projects.map((project) => project.projectId),
    );
    const projectIdsByName = new Map(
      input.projects.map((project) => [project.fullName, project.projectId]),
    );
    if (
      input.projects.some(
        (project) =>
          projectIdsByName.get(project.fullName) !== project.projectId,
      )
    ) {
      throw new Error("gitlab_repository_full_name_conflict");
    }
    const existing = await this.prisma.repositoryConnection.findMany({
      where: {
        retiredAt: null,
        provider: "gitlab",
        sourceBaseUrl: input.sourceBaseUrl,
        OR: [
          { externalRepositoryId: { in: [...projectIds] } },
          {
            workspaceId: input.workspaceId,
            fullName: { in: [...projectIdsByName.keys()] },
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
    const existingById = existing.filter((row) =>
      projectIds.has(row.externalRepositoryId),
    );
    if (existingById.some((row) => row.workspaceId !== input.workspaceId)) {
      throw new Error("gitlab_repository_already_owned");
    }
    if (
      existingById.some(
        ({ gitlabInstallation }) =>
          gitlabInstallation?.workspaceId !== input.workspaceId ||
          gitlabInstallation.sourceBaseUrl !== input.sourceBaseUrl ||
          (input.expectedInstallationId
            ? gitlabInstallation.id !== input.expectedInstallationId
            : gitlabInstallation.namespacePath !== input.namespacePath),
      )
    ) {
      throw new Error("gitlab_repository_installation_conflict");
    }
    if (input.expectedInstallationId) {
      const target = input.projects[0];
      const installation =
        target && input.projects.length === 1
          ? await this.prisma.gitLabInstallation.findFirst({
              where: {
                id: input.expectedInstallationId,
                workspaceId: input.workspaceId,
                sourceBaseUrl: input.sourceBaseUrl,
                sourceKind: "project",
                status: "active",
                repositories: singleProjectRenameScope(input, target.projectId),
              },
              select: { id: true },
            })
          : null;
      if (!installation)
        throw new Error("gitlab_repository_installation_conflict");
    }
    if (
      existing.some((row) => {
        const requestedId = projectIdsByName.get(row.fullName);
        return (
          row.workspaceId === input.workspaceId &&
          requestedId !== undefined &&
          row.externalRepositoryId !== requestedId
        );
      })
    ) {
      throw new Error("gitlab_repository_full_name_conflict");
    }
  }

  async record(input: {
    readonly workspaceId: string;
    readonly installedByUserId: string;
    readonly sourceBaseUrl: string;
    readonly namespacePath: string;
    readonly sourceKind: "group" | "project";
    readonly renameInstallation?:
      | { readonly id: string; readonly oldNamespacePath: string }
      | undefined;
    readonly requestStartedAt: Date;
    readonly selectedProjects: readonly GitLabGroupProject[];
    readonly provision: GitLabBulkProvisionResult;
    /** Optional database-only completion of a managed publisher receipt. */
    readonly finalize?: (
      tx: Prisma.TransactionClient,
      installationId: string,
    ) => Promise<void>;
  }): Promise<{ readonly installationId: string }> {
    if (!Number.isFinite(input.requestStartedAt.getTime())) {
      throw new Error("gitlab_inventory_request_time_invalid");
    }
    const installationKey = {
      workspaceId: input.workspaceId,
      sourceBaseUrl: input.sourceBaseUrl,
      namespacePath: input.namespacePath,
    };
    if (
      input.renameInstallation &&
      (input.sourceKind !== "project" ||
        input.selectedProjects.length !== 1 ||
        input.selectedProjects[0]?.fullName !== input.namespacePath ||
        input.renameInstallation.oldNamespacePath === input.namespacePath ||
        !input.renameInstallation.oldNamespacePath ||
        !input.renameInstallation.id ||
        !input.finalize)
    ) {
      throw new Error("gitlab_inventory_rename_invalid");
    }
    const lockKey = (namespace: string) =>
      `gitlab-installation-inventory-v1:${JSON.stringify([
        input.workspaceId,
        input.sourceBaseUrl,
        namespace,
      ])}`;
    const lockKeys = [
      ...new Set([
        lockKey(input.namespacePath),
        ...(input.renameInstallation
          ? [lockKey(input.renameInstallation.oldNamespacePath)]
          : []),
      ]),
    ].sort();
    const selectedProjectIds = [
      ...new Set(input.selectedProjects.map((project) => project.projectId)),
    ];
    const successfulProjects = uniqueProjects(input.selectedProjects).filter(
      (project) =>
        input.provision.results.some(
          (result) =>
            result.projectId === project.projectId &&
            result.status === "fulfilled" &&
            result.result.mode !== "skipped",
        ),
    );
    if (input.renameInstallation && successfulProjects.length !== 1)
      throw new Error("gitlab_inventory_rename_invalid");

    return this.prisma.$transaction(
      async (tx) => {
        for (const key of lockKeys) {
          await tx.$queryRaw`
            SELECT 1 AS "locked"
            FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))
          `;
        }
        if (input.renameInstallation) {
          const changed = await tx.gitLabInstallation.updateMany({
            where: {
              id: input.renameInstallation.id,
              workspaceId: input.workspaceId,
              sourceBaseUrl: input.sourceBaseUrl,
              sourceKind: "project",
              status: "active",
              installedByUserId: input.installedByUserId,
              namespacePath: input.renameInstallation.oldNamespacePath,
              repositories: singleProjectRenameScope(
                input,
                successfulProjects[0]!.projectId,
              ),
            },
            data: { namespacePath: input.namespacePath },
          });
          if (changed.count !== 1)
            throw new Error("gitlab_project_setup_changed");
        }
        const previous = await tx.gitLabInstallation.findUnique({
          where: {
            workspaceId_sourceBaseUrl_namespacePath: installationKey,
          },
          select: { lastInstalledAt: true },
        });
        // Older overlapping requests may finish provider I/O after newer
        // requests. Never overwrite a newer committed installation snapshot.
        if (
          previous?.lastInstalledAt &&
          previous.lastInstalledAt > input.requestStartedAt
        ) {
          throw new Error("gitlab_install_superseded");
        }

        const snapshotAt = new Date();
        const installation = await tx.gitLabInstallation.upsert({
          where: {
            workspaceId_sourceBaseUrl_namespacePath: installationKey,
          },
          update: {
            sourceKind: input.sourceKind,
            status:
              successfulProjects.length > 0 ? "active" : "permission_error",
            installedByUserId: input.installedByUserId,
            selectedProjects: input.selectedProjects.length,
            installSummary: sanitizeInstallSummary(input.provision),
            lastInstalledAt: input.requestStartedAt,
          },
          create: {
            ...installationKey,
            sourceKind: input.sourceKind,
            status:
              successfulProjects.length > 0 ? "active" : "permission_error",
            installedByUserId: input.installedByUserId,
            selectedProjects: input.selectedProjects.length,
            installSummary: sanitizeInstallSummary(input.provision),
            lastInstalledAt: input.requestStartedAt,
          },
        });

        const projects = successfulProjects.map((project) => {
          const result = input.provision.results.find(
            (item) =>
              item.projectId === project.projectId &&
              item.status === "fulfilled",
          );
          if (!result || result.status !== "fulfilled") {
            throw new Error("gitlab_inventory_result_missing");
          }
          return {
            externalRepositoryId: project.projectId,
            owner: ownerFromFullName(project.fullName),
            name: project.name,
            fullName: project.fullName,
            defaultBranch: project.defaultBranch || "main",
            visibility: project.visibility ?? "private",
            archived: project.archived,
            setupStatus: setupStatusForProvisionResult(result.result),
          };
        });

        // RepositoryConnection is read-only for runtime roles. The web role may
        // only apply this installation's snapshot through the owner routine of
        // migration 000175_gitlab_inventory_apply (EXECUTE on production comes
        // from deploy/hetzner/db-grants/web-gitlab-inventory.sql); it deselects
        // and upserts GitLab rows of this installation and never moves a row to
        // another workspace or installation.
        let rows: readonly { applied: number }[];
        try {
          rows = await tx.$queryRaw<{ applied: number }[]>`
            SELECT public.rr_gitlab_inventory_apply(
              ${input.workspaceId},
              ${installation.id},
              ${input.sourceBaseUrl},
              (${snapshotAt.toISOString()}::timestamptz AT TIME ZONE 'UTC'),
              ${JSON.stringify(selectedProjectIds)}::jsonb,
              ${JSON.stringify(projects)}::jsonb
            ) AS "applied"
          `;
        } catch (error) {
          throw inventoryRoutineError(error);
        }
        if (rows[0]?.applied !== projects.length) {
          throw new Error("gitlab_inventory_apply_incomplete");
        }

        await input.finalize?.(tx, installation.id);
        return { installationId: installation.id };
      },
      { isolationLevel: "ReadCommitted", timeout: 15_000 },
    );
  }
}

function setupStatusForProvisionResult(result: {
  readonly mode:
    | "ci_config_path"
    | "setup_merge_request"
    | "already_configured"
    | "skipped";
}): "configured" | "setup_pr_open" | "needs_attention" {
  if (result.mode === "ci_config_path" || result.mode === "already_configured")
    return "configured";
  if (result.mode === "setup_merge_request") return "setup_pr_open";
  return "needs_attention";
}

function sanitizeInstallSummary(provision: GitLabBulkProvisionResult) {
  return {
    protocolVersion: provision.protocolVersion,
    requested: provision.requested,
    succeeded: provision.succeeded,
    failed: provision.failed,
    sharedVariablesConfigured: provision.sharedVariablesConfigured,
    results: provision.results,
  };
}

function uniqueProjects(
  projects: readonly GitLabGroupProject[],
): readonly GitLabGroupProject[] {
  const seen = new Set<string>();
  return projects.filter((project) => {
    if (seen.has(project.projectId)) return false;
    seen.add(project.projectId);
    return true;
  });
}

// SQLSTATEs raised by rr_gitlab_inventory_apply for expected ownership races.
const inventoryRoutineConflicts: Readonly<Record<string, string>> = {
  RRGL1: "gitlab_repository_already_owned",
  RRGL2: "gitlab_repository_installation_conflict",
  RRGL3: "gitlab_repository_full_name_conflict",
};

function inventoryRoutineError(error: unknown): unknown {
  const failure = postgresFailure(error);
  if (!failure) return error;
  const conflict = inventoryRoutineConflicts[failure.sqlState];
  if (conflict) return new Error(conflict, { cause: error });
  // Deployment order problems: the routine or its web grant is not installed.
  if (failure.sqlState === "42883") {
    return new Error("gitlab_inventory_database_function_missing", {
      cause: error,
    });
  }
  if (
    failure.sqlState === "42501" &&
    failure.message.startsWith(
      "permission denied for function rr_gitlab_inventory_apply",
    )
  ) {
    return new Error("gitlab_inventory_database_grant_missing", {
      cause: error,
    });
  }
  return error;
}

function postgresFailure(
  error: unknown,
): { readonly sqlState: string; readonly message: string } | undefined {
  if (!error || typeof error !== "object" || !("meta" in error)) return;
  const meta = error.meta;
  if (!meta || typeof meta !== "object" || !("driverAdapterError" in meta))
    return;
  const adapter = meta.driverAdapterError;
  if (!adapter || typeof adapter !== "object" || !("cause" in adapter)) return;
  const cause = adapter.cause;
  if (!cause || typeof cause !== "object") return;
  const sqlState =
    "originalCode" in cause && typeof cause.originalCode === "string"
      ? cause.originalCode
      : undefined;
  if (!sqlState) return;
  const message =
    "originalMessage" in cause && typeof cause.originalMessage === "string"
      ? cause.originalMessage
      : "";
  return { sqlState, message };
}

function ownerFromFullName(fullName: string): string {
  const index = fullName.lastIndexOf("/");
  if (index <= 0) return fullName;
  return fullName.slice(0, index);
}

// Basic group fallback can place several projects on a project-scoped
// installation. Match the complete scope before provider I/O and at commit.
function singleProjectRenameScope(
  input: { readonly workspaceId: string; readonly sourceBaseUrl: string },
  projectId: string,
): Prisma.RepositoryConnectionListRelationFilter {
  const project = {
    provider: "gitlab" as const,
    workspaceId: input.workspaceId,
    sourceBaseUrl: input.sourceBaseUrl,
    externalRepositoryId: projectId,
  };
  return {
    some: { ...project, selected: true, retiredAt: null },
    every: project,
  };
}
