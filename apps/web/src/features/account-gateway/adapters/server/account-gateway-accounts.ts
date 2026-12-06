import {
  createNativeConnectionAdapter,
  createNativeConnectionManagementClient,
} from "../../features/native/server";
import type { GatewayAPIKeyProfileName } from "../../../provider-catalog/public";
import { createHmac, timingSafeEqual } from "node:crypto";
import * as c from "@agent-teams/account-gateway/contracts";
import {
  ProviderAccountError,
  PrismaProviderAccountRepository,
  type AccountLimitsView,
} from "@reviewrouter/features-provider-accounts";
import { PrismaProviderAccountSynchronization } from "@reviewrouter/features-provider-accounts/synchronization";
import { PrismaWorkspaceAccessRepository } from "@reviewrouter/features-auth";
import { readPersonalAccountSharingEnabled } from "@reviewrouter/features-provider-accounts/composition";
import { z } from "zod";
import { canonicalMimoBaseURL } from "../../application/connection-options";
import {
  createAccountMetadataService,
  accountMetadataReader,
} from "../../../account-metadata/server";
import type {
  AccountOperationView,
  AccountsBootstrap,
  AccountsResult,
} from "../../application/account-views";
import { createAccountLimitsService } from "../../features/limits/server";
import { configuredSubscriptionProfiles } from "./account-connection-catalog";
import {
  accountLimitsReader,
  accountLimitsRefresher,
} from "./account-limits-composition";
import {
  codexOAuthProfileId,
  claudeOAuthProfileId,
} from "./account-gateway-operation-schema";
import {
  accountGatewayWorkspaceOwnerRef,
  accountGatewayUserOwnerRef,
  operationRef,
} from "./account-gateway-operation-identity";
import { Denied, safeFailure } from "./account-gateway-operation-failure";
import {
  createAccountsScope,
  type AccountsAdapterDependencies,
} from "./account-gateway-accounts-scope";
import { createAccountsOperations } from "./account-gateway-accounts-operations";
import { createAccountsBindings } from "./account-gateway-accounts-bindings";

export {
  accountGatewayWorkspaceOwnerRef,
  accountGatewayUserOwnerRef,
} from "./account-gateway-operation-identity";

/** Consumer-owned server adapter; authorize must resolve stable session + workspace and live admin.
 * No credential/intent ledger. Actual HTTP effects are performed only by the pinned SDK.
 */
export function createAccountsAdapter(input: AccountsAdapterDependencies) {
  const { gateway } = input;
  const scope = createAccountsScope(input);
  const {
    authorize,
    scoped,
    profiles,
    assertCurrentMirror,
    current,
    projectOperation,
  } = scope;
  const nativeConnections = createNativeConnectionAdapter({
    authorize,
    owner: (scope) => scope.owner,
    operationId: (scope, nonce) => operationRef(scope.owner, nonce),
    client: scoped,
    reauthorize: (context, scope) => scoped(context, scope).reauthorize(),
    profiles: (context, scope) => profiles(scoped(context, scope)),
    async reconnectTarget(context, scope, intent, catalogue) {
      if (!intent.existing) throw new Denied();
      const { prior, account } = await current(
        scope,
        intent.existing.connectionId,
        catalogue,
        scoped(context, scope),
      );
      if (
        prior.metadataRevision !== intent.existing.mirrorRevision ||
        account.metadataRevision !== intent.existing.gatewayRevision
      )
        throw new ProviderAccountError("revision_conflict");
      if (account.state === "tombstoned") throw new Denied();
      return {
        accountRef: account.accountRef,
        profileId: account.profileId,
        metadataRevision: account.metadataRevision,
        assertCurrent: () => assertCurrentMirror(scope, prior),
      };
    },
    project: (context, scope, nonce, operation, catalogue, profileId) =>
      projectOperation(
        scope,
        nonce,
        operation,
        catalogue,
        scoped(context, scope),
        profileId ? { profileId } : undefined,
        true,
      ),
    failure: safeFailure,
  });
  const { list, bind, changeGrant, detach, reconcileFence } =
    createAccountsBindings(input, scope);
  const { mutate, beginOAuth, completeOAuth, pollOAuth, operation } =
    createAccountsOperations(input, scope, nativeConnections);
  async function withMetadata(
    context: string,
    work: Promise<AccountsResult<AccountOperationView>>,
  ) {
    const result = await work;
    if (result.status !== "ok" || !result.value.account || !input.metadata)
      return result;
    try {
      const [account] = await (
        await input.metadata(context)
      ).page([result.value.account]);
      return { ...result, value: { ...result.value, account: account! } };
    } catch {
      return result;
    }
  }
  return {
    async limits(
      context: string,
      connectionId: string,
    ): Promise<AccountsResult<AccountLimitsView>> {
      try {
        await authorize(context);
        if (!input.limits) return { status: "unavailable" };
        return (await input.limits(context)).read(connectionId);
      } catch (error) {
        return safeFailure(error);
      }
    },
    async refreshLimits(
      context: string,
      connectionId: string,
    ): Promise<AccountsResult<AccountLimitsView>> {
      try {
        await authorize(context);
        if (!input.limits) return { status: "unavailable" };
        return (await input.limits(context)).refresh(connectionId);
      } catch (error) {
        return safeFailure(error);
      }
    },
    list,
    /**
     * The deployment's approved profiles with their live models. It holds no
     * account or workspace data, so it needs no Accounts context: a provider
     * selection the caller already authorized validates against it.
     */
    reviewCatalog: () =>
      profiles({
        profiles: () => gateway.profiles(),
        ...(typeof gateway.getProviderConnectionCapabilitiesV3 === "function" &&
        (input.connectionContract ?? "provider-connections/v3") ===
          "provider-connections/v3"
          ? {
              getProviderConnectionCapabilitiesV3: () =>
                gateway.getProviderConnectionCapabilitiesV3(),
            }
          : {}),
        ...(typeof gateway.getProviderConnectionCapabilitiesV2 === "function" &&
        input.connectionContract !== "provider-connections/v1"
          ? {
              getProviderConnectionCapabilitiesV2: () =>
                gateway.getProviderConnectionCapabilitiesV2(),
            }
          : {}),
        ...(gateway.getProviderConnectionCapabilities
          ? {
              getProviderConnectionCapabilities: () =>
                gateway.getProviderConnectionCapabilities(),
            }
          : {}),
      }),
    mutate: (...args: Parameters<typeof mutate>) =>
      withMetadata(args[0], mutate(...args)),
    beginOAuth,
    beginNative: nativeConnections.begin,
    continueNative: (...args: Parameters<typeof nativeConnections.continue>) =>
      withMetadata(args[0], nativeConnections.continue(...args)),
    completeOAuth: (...args: Parameters<typeof completeOAuth>) =>
      withMetadata(args[0], completeOAuth(...args)),
    pollOAuth: (...args: Parameters<typeof pollOAuth>) =>
      withMetadata(args[0], pollOAuth(...args)),
    operation: (...args: Parameters<typeof operation>) =>
      withMetadata(args[0], operation(...args)),
    bind,
    changeGrant,
    detach,
    reconcileFence,
  };
}

// One server-configured origin/management role. Never read a caller URL/token/native ID.
export function accountGatewayProfilesConfiguration() {
  const contextKey =
    process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_ACCOUNTS_CONTEXT_SECRET ?? "";
  if (contextKey.length < 32) throw new Error("accounts_unavailable");
  const apiKeyProfiles = new Map<string, GatewayAPIKeyProfileName>();
  for (const [value, name] of [
    [process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MIMO_PROFILE_ID, "MiMo"],
    [
      process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_OPENROUTER_PROFILE_ID,
      "OpenRouter",
    ],
    [
      process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_NVIDIA_PROFILE_ID,
      "NVIDIA Build",
    ],
  ] as const)
    if (value) {
      c.reference.parse(value);
      // A deployment setting may select only the source-qualified profile.
      if (name === "NVIDIA Build")
        z.literal("nvidia-build-chat-apikey-v1").parse(value);
      if (apiKeyProfiles.has(value)) throw new Error("accounts_unavailable");
      apiKeyProfiles.set(value, name);
    }
  const configuredOAuth =
    process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_CODEX_OAUTH_PROFILE_ID;
  const oauthProfile =
    configuredOAuth === undefined || configuredOAuth === ""
      ? undefined
      : z.literal(codexOAuthProfileId).parse(configuredOAuth);
  const configuredClaude =
    process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_CLAUDE_OAUTH_PROFILE_ID;
  const claudeProfile =
    configuredClaude === undefined || configuredClaude === ""
      ? undefined
      : z.literal(claudeOAuthProfileId).parse(configuredClaude);
  const subscriptionProfileIds = configuredSubscriptionProfiles(
    process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_SUBSCRIPTION_PROFILE_IDS,
  );
  if (
    !apiKeyProfiles.size &&
    !oauthProfile &&
    !claudeProfile &&
    !subscriptionProfileIds.length &&
    !(
      process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_ORIGIN &&
      process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_TOKEN
    )
  )
    throw new Error("accounts_unavailable");
  // Operator pairs this public URL with the exact fixed Gateway service profile.
  // Missing binding preserves legacy ingress; it cannot advertise a URL option.
  const apiKeyProfileBaseURLs = new Map<string, string>();
  const configuredMimoURL =
    process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MIMO_BASE_URL;
  if (configuredMimoURL) {
    const profileId = process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MIMO_PROFILE_ID;
    const baseURL = canonicalMimoBaseURL(configuredMimoURL);
    if (!profileId || !baseURL) throw new Error("accounts_unavailable");
    apiKeyProfileBaseURLs.set(profileId, baseURL);
  }
  return {
    contextKey,
    ...(process.env.ACCOUNT_GATEWAY_OPERATOR_WORKSPACE_ID !== undefined
      ? {
          operatorWorkspaceId: c.reference.parse(
            process.env.ACCOUNT_GATEWAY_OPERATOR_WORKSPACE_ID,
          ),
        }
      : {}),
    apiKeyProfiles,
    apiKeyProfileBaseURLs,
    subscriptionProfileIds,
    ...(oauthProfile ? { codexOAuthProfileId: oauthProfile } : {}),
    ...(claudeProfile ? { claudeOAuthProfileId: claudeProfile } : {}),
  };
}
function configuration() {
  return {
    ...accountGatewayProfilesConfiguration(),
    gateway: createNativeConnectionManagementClient({
      role: "management",
      origin: process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_ORIGIN ?? "",
      token: process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_TOKEN ?? "",
    }),
  };
}
function contextSignature(body: string, key: string) {
  return createHmac("sha256", key)
    .update(`rr-c3-accounts-context-v1\0${body}`)
    .digest("base64url");
}
async function production() {
  const settings = configuration();
  const { getPrisma } = await import("../../../../platform/database/prisma");
  const { assertDashboardWorkspaceAdminAllowed, getDashboardSignedInActor } =
    await import("../../../workspace-access/server");
  const prisma = getPrisma();
  const accounts = new PrismaProviderAccountRepository(
    prisma,
    settings.operatorWorkspaceId,
    readPersonalAccountSharingEnabled(process.env),
  );
  const access = new PrismaWorkspaceAccessRepository(prisma);
  async function authorizeContext(
    context: string,
    authorizationDb?: Pick<
      typeof prisma,
      | "user"
      | "workspace"
      | "workspaceMember"
      | "userExternalIdentity"
      | "centralAccountBinding"
    >,
  ) {
    const [body, signature, extra] = context.split(".");
    if (!body || !signature || extra || !/^[A-Za-z0-9_-]+$/.test(body))
      throw new Denied();
    const expected = Buffer.from(contextSignature(body, settings.contextKey));
    const actual = Buffer.from(signature);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      throw new Denied();
    const saved = z
      .strictObject({ workspaceId: c.reference, userId: c.reference })
      .parse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
    const currentActor = await getDashboardSignedInActor(
      authorizationDb ? { prisma: authorizationDb } : undefined,
    );
    if (!currentActor || currentActor.userId !== saved.userId)
      throw new Denied();
    const workspace = await (authorizationDb ?? prisma).workspace.findUnique({
      where: { id: saved.workspaceId },
      select: { id: true, personalOwnerUserId: true },
    });
    if (!workspace || workspace.personalOwnerUserId !== null)
      throw new Denied();
    const actor = await assertDashboardWorkspaceAdminAllowed(
      workspace.id,
      authorizationDb,
    );
    if (actor.userId !== saved.userId) throw new Denied();
    return {
      workspaceId: workspace.id,
      actor: {
        userId: actor.userId,
        githubUserId: actor.githubUserId ?? "",
        githubLogin: actor.githubLogin ?? "",
      },
    };
  }
  const adapter = createAccountsAdapter({
    ...settings,
    accounts,
    fences: accounts,
    synchronization: new PrismaProviderAccountSynchronization(prisma),
    bindingDependencies: {
      accounts,
      operatorGrants: accounts,
      ...(settings.operatorWorkspaceId
        ? { operatorWorkspaceId: settings.operatorWorkspaceId }
        : {}),
      workspaceAccess: access,
      localAdminGithubLogins: (
        process.env.REVIEW_ROUTER_LOCAL_ADMIN_GITHUB_LOGINS ?? ""
      )
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean),
    },
    authorize: authorizeContext,
    async metadata(context) {
      return createAccountMetadataService({
        prisma,
        secret: settings.contextKey,
        reader: accountMetadataReader({
          role: "management",
          origin:
            process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_ORIGIN ?? "",
          token:
            process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_TOKEN ?? "",
        }),
        ...(settings.operatorWorkspaceId
          ? { operatorWorkspaceId: settings.operatorWorkspaceId }
          : {}),
        ownerRef: (owner) =>
          owner.kind === "user"
            ? accountGatewayUserOwnerRef(owner.userId)
            : accountGatewayWorkspaceOwnerRef(owner.workspaceId),
        authorize: async (authorizationDb) => {
          const current = await authorizeContext(context, authorizationDb);
          return {
            userId: current.actor.userId,
            workspaceId: current.workspaceId,
          };
        },
      });
    },
    async limits(context) {
      const limitsSettings = {
        role: "management" as const,
        origin:
          process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_ORIGIN ?? "",
        token: process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_MANAGEMENT_TOKEN ?? "",
      };
      return createAccountLimitsService({
        prisma,
        secret: settings.contextKey,
        refresher: accountLimitsRefresher(limitsSettings),
        reader: await accountLimitsReader(limitsSettings),
        ...(settings.operatorWorkspaceId
          ? { operatorWorkspaceId: settings.operatorWorkspaceId }
          : {}),
        ownerRef: (owner) =>
          owner.kind === "user"
            ? accountGatewayUserOwnerRef(owner.userId)
            : accountGatewayWorkspaceOwnerRef(owner.workspaceId),
        authorize: async () => {
          const current = await authorizeContext(context);
          return {
            userId: current.actor.userId,
            workspaceId: current.workspaceId,
          };
        },
      });
    },
  });
  return { adapter, settings, assertDashboardWorkspaceAdminAllowed, prisma };
}
export async function loadAccountsBootstrap(
  workspaceId: string,
): Promise<AccountsBootstrap> {
  try {
    const { adapter, settings, assertDashboardWorkspaceAdminAllowed, prisma } =
      await production();
    // RSC's selected Workspace.id is authoritative, never a slug/login-derived owner.
    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, personalOwnerUserId: true },
    });
    if (!workspace || workspace.personalOwnerUserId !== null)
      throw new Denied();
    const actor = await assertDashboardWorkspaceAdminAllowed(
      workspace.id,
    ).catch(() => {
      throw new Denied();
    });
    const body = Buffer.from(
      JSON.stringify({ workspaceId: workspace.id, userId: actor.userId }),
    ).toString("base64url");
    const context = `${body}.${contextSignature(body, settings.contextKey)}`;
    return { context, page: await adapter.list(context) };
  } catch (error) {
    return { context: "", page: safeFailure(error) };
  }
}
export async function accountsServerAdapter() {
  return (await production()).adapter;
}
