import * as c from "@agent-teams/account-gateway/contracts";
import {
  createLifecycleV3Client,
  createManagementClient,
} from "@agent-teams/account-gateway/http";
import {
  assertRateLimit,
  PrismaRateLimitStore,
} from "@reviewrouter/features-rate-limits";
import type { AccountProfileView } from "../../../provider-catalog/public";
import { createAccountLimitsService } from "../../features/limits/server";
import { createAccountLifecycleReader } from "../../features/lifecycle/server";
import type { createNativeConnectionConsumerControlClient } from "../../features/native/server";
import {
  accountMetadataReader,
  createAccountMetadataService,
} from "../../../account-metadata/server";
import { getDashboardWorkspaceScope } from "../../../workspace-access/server";
import { freshGitLabPermissionWhere } from "../../../source-connections/server";
import type { getPrisma } from "../../../../platform/database/prisma";
import {
  accountGatewayUserOwnerRef,
  accountGatewayWorkspaceOwnerRef,
  type accountGatewayProfilesConfiguration,
} from "./account-gateway-accounts";
import type { AccountAuthorizationDatabase } from "./personal-account-adapter-contract";
import type { AccountInventoryRead } from "./account-inventory-enrichment";
import type { createPersonalCanonicalAccounts } from "./personal-canonical-accounts";
import { createAccountsOverview } from "./accounts-overview";
import { createGatewayModelAccountOptions } from "./gateway-model-account-options";
import { createGatewayConnectionProbe } from "./gateway-connection-probe";
import { gatewayProbeAccessClient } from "./gateway-probe-access-client";
import {
  accountLimitsReader,
  accountLimitsRefresher,
} from "./account-limits-composition";

/** Compose read-side services using the same live session/workspace authorization. */
export function createPersonalAccountReadServices({
  prisma,
  settings,
  controlSettings,
  control,
  userId,
  authorizeUser,
  workspaceAccess,
  profiles,
  catalogue,
}: {
  readonly prisma: ReturnType<typeof getPrisma>;
  readonly settings: ReturnType<typeof accountGatewayProfilesConfiguration>;
  readonly controlSettings: Readonly<{
    role: "consumer-control";
    origin: string;
    token: string;
    timeoutMs: number;
    responseBytes: number;
  }>;
  readonly control: ReturnType<
    typeof createNativeConnectionConsumerControlClient
  >;
  readonly userId: string;
  readonly authorizeUser: (
    authorizationDb?: AccountAuthorizationDatabase,
  ) => Promise<string>;
  readonly workspaceAccess: (
    workspaceId: string,
    authorizationDb?: AccountAuthorizationDatabase,
  ) => Promise<unknown>;
  readonly profiles: Parameters<
    typeof createPersonalCanonicalAccounts
  >[0]["profiles"];
  readonly catalogue: (
    read?: AccountInventoryRead,
  ) => Promise<AccountProfileView[]>;
}) {
  function limits(workspaceId?: string, management = false) {
    const limitsSettings = management
      ? {
          role: "management" as const,
          origin:
            process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_ORIGIN ?? "",
          token:
            process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_TOKEN ?? "",
        }
      : controlSettings;
    let cachedReader: ReturnType<typeof accountLimitsReader> | undefined;
    const reader = {
      async read(
        target: Parameters<
          import("@reviewrouter/features-provider-accounts").AccountLimitsReader["read"]
        >[0],
        options?: { signal?: AbortSignal },
      ) {
        cachedReader ??= accountLimitsReader(limitsSettings);
        return (await cachedReader).read(target, options);
      },
    };
    return createAccountLimitsService({
      prisma,
      reader,
      refresher: accountLimitsRefresher(limitsSettings),
      secret: settings.contextKey,
      ...(settings.operatorWorkspaceId
        ? { operatorWorkspaceId: settings.operatorWorkspaceId }
        : {}),
      authorize: async () => {
        await authorizeUser();
        if (workspaceId) await workspaceAccess(workspaceId);
        return { userId, ...(workspaceId ? { workspaceId } : {}) };
      },
      ownerRef: (owner) =>
        owner.kind === "user"
          ? accountGatewayUserOwnerRef(owner.userId)
          : accountGatewayWorkspaceOwnerRef(owner.workspaceId),
    });
  }
  function metadata(workspaceId?: string, management = false) {
    const metadataSettings = management
      ? {
          role: "management" as const,
          origin:
            process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_ORIGIN ?? "",
          token:
            process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_TOKEN ?? "",
        }
      : controlSettings;
    return createAccountMetadataService({
      prisma,
      reader: accountMetadataReader(metadataSettings),
      secret: settings.contextKey,
      ...(settings.operatorWorkspaceId
        ? { operatorWorkspaceId: settings.operatorWorkspaceId }
        : {}),
      authorize: async (authorizationDb) => {
        await authorizeUser(authorizationDb);
        if (workspaceId) await workspaceAccess(workspaceId, authorizationDb);
        return { userId, ...(workspaceId ? { workspaceId } : {}) };
      },
      ownerRef: (owner) =>
        owner.kind === "user"
          ? accountGatewayUserOwnerRef(owner.userId)
          : accountGatewayWorkspaceOwnerRef(owner.workspaceId),
    });
  }
  async function reviewProfiles(workspaceId: string) {
    await workspaceAccess(workspaceId);
    const qualified = await catalogue();
    await workspaceAccess(workspaceId);
    return qualified;
  }
  async function models(workspaceId: string) {
    const available = await reviewProfiles(workspaceId);
    return createGatewayModelAccountOptions({
      metadata: metadata(workspaceId),
      prisma,
      env: process.env,
      profiles: available,
      gateway: control,
      ...(settings.operatorWorkspaceId
        ? { operatorWorkspaceId: settings.operatorWorkspaceId }
        : {}),
      ownerRef: (owner) =>
        owner.kind === "user"
          ? accountGatewayUserOwnerRef(owner.userId)
          : accountGatewayWorkspaceOwnerRef(owner.workspaceId),
      authorizeWorkspace: async () => {
        await authorizeUser();
        return { workspaceId, actor: { userId } };
      },
    });
  }
  // Usage rows name repositories, so they follow the dashboard's repository
  // visibility: workspace-wide viewers read unfiltered (null), everyone else
  // only the repositories they can see. The restricted path reads the
  // repository permission cache directly (DB only — never a live GitHub call
  // from a render path); a missing or stale cache fails closed (empty set,
  // usage hidden) together with any read failure.
  async function usageRepositoryVisibility(
    workspaceId: string,
  ): Promise<ReadonlySet<string> | null> {
    const scope = await getDashboardWorkspaceScope();
    if (
      scope.kind === "all" ||
      (scope.kind === "workspace_ids" &&
        scope.workspaceIds.includes(workspaceId))
    )
      return null;
    try {
      const now = new Date();
      const gitLab = await freshGitLabPermissionWhere(prisma, userId, now);
      const rows = await prisma.repositoryPermissionCache.findMany({
        where: {
          userId,
          canManage: true,
          OR: [
            {
              githubInstallationId: { not: null },
              expiresAt: { gt: now },
              repository: { installation: { status: "active" } },
            },
            ...(gitLab
              ? [
                  {
                    ...gitLab,
                    repository: { gitlabInstallation: { status: "active" } },
                  } as const,
                ]
              : []),
          ],
          repository: {
            selected: true,
            archived: false,
            ...(scope.kind === "workspace_ids" && scope.workspaceIds.length > 0
              ? { workspaceId: { notIn: [...scope.workspaceIds] } }
              : {}),
          },
        },
        select: { repositoryId: true },
      });
      return new Set(rows.map((row) => row.repositoryId));
    } catch {
      return new Set<string>();
    }
  }
  async function overview(workspaceId: string) {
    await workspaceAccess(workspaceId);
    const managementSettings = {
      role: "management" as const,
      origin: process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_ORIGIN ?? "",
      token: process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_TOKEN ?? "",
      timeoutMs: 10000,
      responseBytes: 65536,
    };
    const overviewReader = createAccountLifecycleReader({
      contract: "account-lifecycle/v3",
      legacy: createManagementClient(managementSettings),
      lifecycle: createLifecycleV3Client({
        ...managementSettings,
        capability: c.LIFECYCLE_V3_CAPABILITY_CONTRACT,
        clientContract: c.LIFECYCLE_V3_CLIENT_CONTRACT,
      }),
    });
    return createAccountsOverview({
      limits: limits(workspaceId, true),
      metadata: metadata(workspaceId, true),
      prisma,
      cursorSecret: controlSettings.token,
      gateway: overviewReader,
      visibleRepositoryIds: () => usageRepositoryVisibility(workspaceId),
      lifecycleCompatible: overviewReader.writable,
      loadProfiles: catalogue,
      profiles: profiles.map((identity) => ({
        ...identity,
        availability: "deployment_configuration_required",
        canReconnect: false,
      })),
      ...(settings.operatorWorkspaceId
        ? { operatorWorkspaceId: settings.operatorWorkspaceId }
        : {}),
      ownerRef: (owner) =>
        owner.kind === "user"
          ? accountGatewayUserOwnerRef(owner.userId)
          : accountGatewayWorkspaceOwnerRef(owner.workspaceId),
      authorize: async () => {
        await authorizeUser();
        await workspaceAccess(workspaceId);
        return { workspaceId, userId };
      },
    });
  }
  function probe(workspaceId: string) {
    return (
      request: Parameters<ReturnType<typeof createGatewayConnectionProbe>>[0],
      emit: Parameters<ReturnType<typeof createGatewayConnectionProbe>>[1],
      signal: AbortSignal,
    ) =>
      createGatewayConnectionProbe({
        resolve: async (bindingId, model) =>
          (await models(workspaceId)).resolveProbe(bindingId, model),
        admit: async () => {
          await workspaceAccess(workspaceId);
          await assertRateLimit(
            {
              key: `gateway-probe:${workspaceId}:${userId}`,
              limit: 5,
              windowMs: 60000,
            },
            {
              rateLimits: new PrismaRateLimitStore(prisma),
              clock: { now: () => new Date() },
            },
          );
        },
        control: gatewayProbeAccessClient(
          {
            origin:
              process.env.REVIEW_ROUTER_API_URL ??
              process.env.REVIEW_ROUTER_PUBLIC_API_URL ??
              "",
            secret: process.env.AUTH_SECRET ?? "",
          },
          {
            userId,
            workspaceId,
            bindingId: request.bindingId,
            model: request.model,
            nonce: request.nonce,
          },
        ),
        executionOrigin:
          process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_ORIGIN ??
          controlSettings.origin,
        executionControlOrigin:
          process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_CONTROL_ORIGIN ??
          controlSettings.origin,
      })(request, emit, signal);
  }
  return { limits, metadata, models, overview, reviewProfiles, probe };
}
