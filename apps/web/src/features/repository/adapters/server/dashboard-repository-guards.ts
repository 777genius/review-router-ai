import { scmProviderCapability } from "@reviewrouter/shared/scm";
import { PrismaAuditLogRepository } from "@reviewrouter/features-audit-log/composition";
import {
  assertWorkspaceFeatureEntitlement,
  PrismaEntitlementRepository,
  type EntitlementFeature,
} from "@reviewrouter/features-entitlements";
import type { PrismaClient } from "@reviewrouter/platform-db";
import type { DashboardMutationActor } from "../../../workspace-access/server";
import { sameLocalPrincipal } from "../../../auth/server";

type DashboardRepositoryBase = Readonly<{
  id: string;
  workspaceId: string;
  sourceBaseUrl: string;
  externalRepositoryId: string;
  scmRepositoryIdentityId: string | null;
  scmRepositoryIdentityVersion: number | null;
  updatedAt: Date;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  visibility: string;
  selected: boolean;
  archived: boolean;
}>;

type DashboardInstallation = Readonly<{
  id: string;
  workspaceId: string;
  status: string;
}>;

export type DashboardGitHubRepository = DashboardRepositoryBase &
  Readonly<{
    provider: "github";
    githubRepositoryId: bigint;
    installation: DashboardInstallation &
      Readonly<{ githubInstallationId: bigint }>;
  }>;

export type DashboardGitLabRepository = DashboardRepositoryBase &
  Readonly<{
    provider: "gitlab";
    gitlabInstallationId: string;
    gitlabInstallation: DashboardInstallation &
      Readonly<{
        sourceBaseUrl: string;
        namespacePath: string;
      }>;
    installation: DashboardInstallation;
  }>;

export type DashboardRepository =
  | DashboardGitHubRepository
  | DashboardGitLabRepository;

/** Read the exact workspace and SCM installation binding before authorization. */
export async function loadDashboardRepository(input: {
  readonly prisma: PrismaClient;
  readonly workspaceId: string;
  readonly repositoryId: string;
}): Promise<DashboardRepository> {
  const repository = await input.prisma.repositoryConnection.findUnique({
    where: {
      id: input.repositoryId,
      workspaceId: input.workspaceId,
      retiredAt: null,
    },
    select: {
      id: true,
      workspaceId: true,
      provider: true,
      sourceBaseUrl: true,
      externalRepositoryId: true,
      scmRepositoryIdentityId: true,
      updatedAt: true,
      installationId: true,
      githubRepositoryId: true,
      gitlabInstallationId: true,
      owner: true,
      name: true,
      fullName: true,
      defaultBranch: true,
      visibility: true,
      selected: true,
      archived: true,
      installation: {
        select: {
          id: true,
          workspaceId: true,
          status: true,
          githubInstallationId: true,
        },
      },
      gitlabInstallation: {
        select: {
          id: true,
          workspaceId: true,
          status: true,
          sourceBaseUrl: true,
          namespacePath: true,
        },
      },
    },
  });
  if (!repository || repository.workspaceId !== input.workspaceId) {
    throw new Error("repository_not_found");
  }
  let scmRepositoryIdentityVersion: number | null = null;
  if (repository.scmRepositoryIdentityId) {
    const identity = await input.prisma.scmRepositoryIdentity.findUnique({
      where: { scmRepositoryIdentityId: repository.scmRepositoryIdentityId },
    });
    if (
      !identity ||
      identity.provider !== repository.provider ||
      identity.normalizedSourceBaseUrl !== repository.sourceBaseUrl ||
      identity.externalRepositoryId !== repository.externalRepositoryId ||
      identity.currentWorkspaceId !== repository.workspaceId ||
      identity.currentRepositoryConnectionId !== repository.id ||
      identity.unboundAt !== null
    )
      throw new Error("repository_not_found");
    scmRepositoryIdentityVersion = identity.version;
  }
  if (scmProviderCapability(repository.provider, "installationScopedReview")) {
    if (
      !repository.githubRepositoryId ||
      !repository.installation ||
      repository.installation.id !== repository.installationId ||
      repository.installation.workspaceId !== repository.workspaceId ||
      repository.githubRepositoryId.toString() !==
        repository.externalRepositoryId ||
      repository.sourceBaseUrl !== "https://github.com"
    )
      throw new Error("repository_not_found");
    return {
      ...repository,
      provider: "github",
      githubRepositoryId: repository.githubRepositoryId,
      installation: repository.installation,
      scmRepositoryIdentityVersion,
    };
  }
  if (
    !repository.gitlabInstallation ||
    !repository.gitlabInstallationId ||
    repository.gitlabInstallation.id !== repository.gitlabInstallationId ||
    repository.gitlabInstallation.workspaceId !== repository.workspaceId ||
    repository.gitlabInstallation.sourceBaseUrl !== repository.sourceBaseUrl ||
    repository.gitlabInstallation.namespacePath !== repository.fullName
  )
    throw new Error("repository_not_found");
  return {
    ...repository,
    provider: "gitlab",
    gitlabInstallationId: repository.gitlabInstallationId,
    gitlabInstallation: repository.gitlabInstallation,
    installation: repository.gitlabInstallation,
    scmRepositoryIdentityVersion,
  };
}

/** GitHub secrets and workflows must never accept another SCM provider. */
export async function loadDashboardGitHubRepository(
  input: Parameters<typeof loadDashboardRepository>[0],
): Promise<DashboardGitHubRepository> {
  const repository = await loadDashboardRepository(input);
  if (!scmProviderCapability(repository.provider, "installationScopedReview"))
    throw new Error("repository_not_found");
  return repository as DashboardGitHubRepository;
}

/** Reject authorization results obtained for an earlier repository binding. */
export function assertDashboardRepositoryBindingUnchanged(
  original: DashboardRepository,
  current: DashboardRepository,
): void {
  if (
    original.id !== current.id ||
    original.workspaceId !== current.workspaceId ||
    original.provider !== current.provider ||
    original.sourceBaseUrl !== current.sourceBaseUrl ||
    original.externalRepositoryId !== current.externalRepositoryId ||
    original.installation.id !== current.installation.id ||
    original.scmRepositoryIdentityId !== current.scmRepositoryIdentityId ||
    original.scmRepositoryIdentityVersion !==
      current.scmRepositoryIdentityVersion ||
    original.updatedAt.getTime() !== current.updatedAt.getTime() ||
    original.fullName !== current.fullName ||
    original.defaultBranch !== current.defaultBranch ||
    original.visibility !== current.visibility ||
    original.selected !== current.selected ||
    original.archived !== current.archived ||
    original.installation.status !== current.installation.status ||
    (scmProviderCapability(original.provider, "installationScopedReview") &&
      scmProviderCapability(current.provider, "installationScopedReview") &&
      ((original as DashboardGitHubRepository).githubRepositoryId !==
        (current as DashboardGitHubRepository).githubRepositoryId ||
        (original.installation as { githubInstallationId: bigint })
          .githubInstallationId !==
          (current.installation as { githubInstallationId: bigint })
            .githubInstallationId))
  )
    throw new Error("repository_binding_changed");
}

export function assertRepositoryConfigMutable(input: {
  readonly selected: boolean;
  readonly archived: boolean;
  readonly installation: { readonly status: string };
}): void {
  if (!input.selected) {
    throw new Error("repository_not_selected");
  }
  if (input.archived) {
    throw new Error("repository_archived");
  }
  if (input.installation.status !== "active") {
    throw new Error("installation_not_active");
  }
}

export async function assertDashboardEntitlement(input: {
  readonly prisma: PrismaClient;
  readonly workspaceId: string;
  readonly actor: string;
  readonly feature: EntitlementFeature;
}): Promise<void> {
  await assertWorkspaceFeatureEntitlement(
    {
      workspaceId: input.workspaceId,
      actor: input.actor,
      feature: input.feature,
    },
    {
      entitlements: new PrismaEntitlementRepository(input.prisma),
      auditLog: new PrismaAuditLogRepository(input.prisma),
    },
  );
}

/**
 * A network-bound check ran between two authorizations of one mutation; the
 * write continues only for the same signed-in identity.
 */
export function assertGatewayReviewActorUnchanged(
  original: DashboardMutationActor,
  current: DashboardMutationActor,
): void {
  const grant = (actor: DashboardMutationActor) =>
    actor.accessSource?.source === "repo_manager"
      ? actor.accessSource.gitlabGrant
      : undefined;
  const previousGrant = grant(original);
  const currentGrant = grant(current);
  if (
    previousGrant?.id !== currentGrant?.id ||
    previousGrant?.revision !== currentGrant?.revision ||
    original.userId !== current.userId ||
    original.sourceProvider !== current.sourceProvider ||
    original.externalUserId !== current.externalUserId ||
    original.githubUserId !== current.githubUserId ||
    (original.localPrincipal !== undefined &&
      (current.localPrincipal === undefined ||
        !sameLocalPrincipal(
          original.localPrincipal,
          current.localPrincipal,
        ))) ||
    (original.localPrincipal === undefined &&
      current.localPrincipal !== undefined)
  )
    throw new Error("gateway_review_config_denied");
}
