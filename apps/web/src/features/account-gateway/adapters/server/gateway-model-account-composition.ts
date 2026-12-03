import { createHash } from "node:crypto";
import { createManagementClient } from "@agent-teams/account-gateway/http";
import { ProviderAccountError } from "@reviewrouter/features-provider-accounts";
import { accountModelCatalogResponseBytes } from "@reviewrouter/features-provider-accounts/composition";
import {
  accountsServerAdapter,
  accountGatewayProfilesConfiguration,
  accountGatewayUserOwnerRef,
  accountGatewayWorkspaceOwnerRef,
} from "./account-gateway-accounts";
import { getDashboardSignedInActor } from "../../../workspace-access/adapters/server/dashboard-mutations";
import { createGatewayModelAccountOptions } from "./gateway-model-account-options";
import { productionPersonalAccounts } from "../../features/personal/adapters/server/personal-account-composition";
import { getPrisma } from "../../../../platform/database/prisma";
import { createAccountMetadataService } from "../../../account-metadata/adapters/server/account-metadata-service";
import { accountMetadataReader } from "../../../account-metadata/adapters/server/account-metadata-sdk-reader";

/** Model selection also works for organization bindings with sharing disabled.
 * Reuses only the existing deployment management role in that mode. */
export async function productionGatewayModelAccounts(workspaceId: string) {
  const personal = await productionPersonalAccounts();
  if (personal)
    return {
      scope: personal.scope,
      reader: await personal.models(workspaceId),
    };
  const actor = await getDashboardSignedInActor();
  if (!actor?.userId) throw new ProviderAccountError("workspace_forbidden");
  const userId = actor.userId;
  const profiles = await (await accountsServerAdapter()).reviewCatalog();
  const settings = accountGatewayProfilesConfiguration();
  const metadata = createAccountMetadataService({
    prisma: getPrisma(),
    reader: accountMetadataReader({
      role: "management",
      origin: process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_ORIGIN ?? "",
      token: process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_TOKEN ?? "",
    }),
    secret: settings.contextKey,
    ...(settings.operatorWorkspaceId
      ? { operatorWorkspaceId: settings.operatorWorkspaceId }
      : {}),
    ownerRef: (owner) =>
      owner.kind === "user"
        ? accountGatewayUserOwnerRef(owner.userId)
        : accountGatewayWorkspaceOwnerRef(owner.workspaceId),
    authorize: async (authorizationDb) => {
      const current = await getDashboardSignedInActor({
        prisma: authorizationDb,
      });
      if (current?.userId !== userId)
        throw new ProviderAccountError("workspace_forbidden");
      return { userId, workspaceId };
    },
  });
  const reader = createGatewayModelAccountOptions({
    metadata,
    prisma: getPrisma(),
    env: process.env,
    profiles,
    ...(settings.operatorWorkspaceId
      ? { operatorWorkspaceId: settings.operatorWorkspaceId }
      : {}),
    gateway: createManagementClient({
      role: "management",
      origin: process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_ORIGIN ?? "",
      token: process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_TOKEN ?? "",
      timeoutMs: 10000,
      responseBytes: accountModelCatalogResponseBytes,
    }),
    ownerRef: (owner) =>
      owner.kind === "user"
        ? accountGatewayUserOwnerRef(owner.userId)
        : accountGatewayWorkspaceOwnerRef(owner.workspaceId),
    authorizeWorkspace: async () => {
      const current = await getDashboardSignedInActor();
      if (current?.userId !== userId)
        throw new ProviderAccountError("workspace_forbidden");
      return { workspaceId, actor: { userId } };
    },
  });
  return {
    scope: `gateway-model-${createHash("sha256").update(`rr-model-ui-v1\0${userId}`).digest("hex")}`,
    reader,
  };
}
