import {
  connectionProfiles,
  nvidiaProfileId,
} from "./account-connection-catalog";
import {
  directNativeAPIProfiles,
  subscriptionProfileDefinition,
  subscriptionProfileProviders,
  gatewayAPIKeyProviderKinds,
  type AccountProfileView,
} from "../../../provider-catalog/public";
import type { AccountInventoryRead } from "./account-inventory-enrichment";
import { createAccountLifecycleReader } from "../../features/lifecycle/server";
import { createNativeConnectionConsumerControlClient } from "../../features/native/server";
import { createHash } from "node:crypto";
import * as c from "@agent-teams/account-gateway/contracts";
import { createLifecycleV3Client } from "@agent-teams/account-gateway/http";
import {
  PrismaProviderAccountRepository,
  ProviderAccountError,
  reconcileWorkspaceBindingFences,
  type ScopedBindingFence,
} from "@reviewrouter/features-provider-accounts";
import {
  PrismaPersonalAccountOperations,
  PrismaPersonalCanonicalOperations,
} from "@reviewrouter/features-provider-accounts/synchronization";
import {
  accountModelCatalogResponseBytes,
  readPersonalAccountSharingEnabled,
} from "@reviewrouter/features-provider-accounts/composition";
import {
  accountsServerAdapter,
  loadAccountsBootstrap,
  accountGatewayProfilesConfiguration,
  accountGatewayUserOwnerRef,
} from "./account-gateway-accounts";
import { createDisabledPersonalAccountsAdapter } from "./disabled-personal-accounts-adapter";
import { getDashboardSignedInActor } from "../../../workspace-access/server";
import { getPrisma } from "../../../../platform/database/prisma";
import { PrismaPersonalAccountSharingQueries } from "./personal-account-sharing-queries";
import { createPersonalAccountSharingApi } from "./personal-account-sharing";
import { createConnectWorkspaceAttach } from "./personal-connect-attach";
import { createPersonalCanonicalAccounts } from "./personal-canonical-accounts";
import type { AccountAuthorizationDatabase } from "./personal-account-adapter-contract";
import { z } from "zod";
import { createPersonalAccountReadServices } from "./personal-account-read-services";

// A dedicated server-only consumer-control credential is required. Management
// and API run-control credentials are not substituted for this role.
export async function productionPersonalAccounts() {
  if (!readPersonalAccountSharingEnabled(process.env)) return null;
  const actor = await getDashboardSignedInActor();
  if (!actor?.userId) throw new ProviderAccountError("workspace_forbidden");
  const userId = actor.userId;
  async function authorizeUser(authorizationDb?: AccountAuthorizationDatabase) {
    if (!readPersonalAccountSharingEnabled(process.env))
      throw new ProviderAccountError("workspace_forbidden");
    const current = authorizationDb
      ? await getDashboardSignedInActor({ prisma: authorizationDb })
      : await getDashboardSignedInActor();
    if (!current || current.userId !== userId)
      throw new ProviderAccountError("workspace_forbidden");
    return userId;
  }
  async function checked<T>(
    call: () => Promise<T>,
    authorizationDb?: AccountAuthorizationDatabase,
  ): Promise<T> {
    await authorizeUser(authorizationDb);
    const value = await call();
    await authorizeUser(authorizationDb);
    return value;
  }
  const settings = accountGatewayProfilesConfiguration();
  const controlSettings = {
    role: "consumer-control" as const,
    origin:
      process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_PERSONAL_CONTROL_ORIGIN ?? "",
    token:
      process.env.REVIEW_ROUTER_ACCOUNT_GATEWAY_PERSONAL_CONTROL_TOKEN ?? "",
    timeoutMs: 10000,
    responseBytes: accountModelCatalogResponseBytes,
  };
  const control = createNativeConnectionConsumerControlClient(controlSettings);
  const lifecycleReader = createAccountLifecycleReader({
    contract: "account-lifecycle/v3",
    legacy: control,
    lifecycle: createLifecycleV3Client({
      ...controlSettings,
      capability: c.LIFECYCLE_V3_CAPABILITY_CONTRACT,
      clientContract: c.LIFECYCLE_V3_CLIENT_CONTRACT,
    }),
  });
  const prisma = getPrisma();
  const store = new PrismaPersonalAccountOperations(prisma);
  const canonicalStore = new PrismaPersonalCanonicalOperations(prisma);
  const accounts = new PrismaProviderAccountRepository(
    prisma,
    settings.operatorWorkspaceId,
    true,
  );
  const legacyProfiles: Array<
    Parameters<typeof createPersonalCanonicalAccounts>[0]["profiles"][number]
  > = [...settings.apiKeyProfiles].map(([id, name]) => ({
    id,
    label: name,
    provider: gatewayAPIKeyProviderKinds[name],
    authKind: "api_key" as "api_key" | "oauth",
    canReconnect: true,
    ...(name === "NVIDIA Build"
      ? { availability: "deployment_configuration_required" as const }
      : {}),
    ...(settings.apiKeyProfileBaseURLs.has(id)
      ? { dedicatedBaseURL: settings.apiKeyProfileBaseURLs.get(id)! }
      : {}),
  }));
  if (settings.codexOAuthProfileId)
    legacyProfiles.push({
      id: settings.codexOAuthProfileId,
      label: "Codex",
      provider: "codex",
      authKind: "oauth",
      canReconnect: true,
      oauthMethods: ["device_code", "browser"],
    });
  if (settings.claudeOAuthProfileId)
    legacyProfiles.push({
      id: settings.claudeOAuthProfileId,
      label: "Claude",
      provider: "claude",
      authKind: "oauth",
      canReconnect: false,
      oauthMethods: ["browser"],
    });
  const profiles = [...legacyProfiles];
  // Recovery needs only the product's existing identity allowlist. Native
  // presentation, models and methods are obtained lazily for fresh admission.
  for (const profile of [
    { id: nvidiaProfileId, authKind: "api_key" as const },
    ...Object.keys(directNativeAPIProfiles).map((id) => ({
      id,
      authKind: "api_key" as const,
    })),
    ...Object.keys(subscriptionProfileProviders).map((id) => ({
      id,
      authKind: subscriptionProfileDefinition(id)!.authKind,
    })),
  ]) {
    if (!profiles.some((existing) => existing.id === profile.id))
      profiles.push({
        ...profile,
        label: profile.id,
        availability: "deployment_configuration_required",
      });
  }
  let v3: Promise<c.ProviderConnectionCapabilitiesV3> | undefined;
  const connectionCapabilitiesV3 = (read?: AccountInventoryRead) => {
    const request = (signal?: AbortSignal) =>
      (v3 ??= control
        .getProviderConnectionCapabilitiesV3(signal ? { signal } : undefined)
        .then((catalog) => {
          if (signal?.aborted)
            throw new Error("account_inventory_enrichment_unavailable");
          return catalog;
        })
        .catch((error) => {
          v3 = undefined;
          throw error;
        }));
    // Catalogue's outer checked() owns the live session fence. Cache only the
    // actual transport, so a page timeout cannot start an overlapping attempt.
    return read ? read((signal) => request(signal)) : request();
  };
  async function catalogue(
    read?: AccountInventoryRead,
  ): Promise<AccountProfileView[]> {
    return checked(() =>
      connectionProfiles({
        legacy: [],
        capabilitiesV3: () => connectionCapabilitiesV3(read),
      }),
    );
  }
  const ingress = new Map(
    profiles.map((profile) => [
      profile.id,
      profile.authKind === "api_key"
        ? ("api-key-create" as const)
        : ("oauth-begin" as const),
    ]),
  );
  const createAdapter = (authorize: () => Promise<string>) =>
    createDisabledPersonalAccountsAdapter({
      authorizeUser: authorize,
      store,
      control: controlSettings,
      profiles: ingress,
      connectionProfiles: profiles,
    });
  const gateway = {
    async get(actorUserId: string, accountRef: string, profileId: string) {
      if (actorUserId !== userId)
        throw new ProviderAccountError("connection_unavailable");
      const account = await checked(() => control.get(accountRef));
      if (
        account.ownerRef !== accountGatewayUserOwnerRef(userId) ||
        account.accountRef !== accountRef ||
        account.profileId !== profileId
      )
        throw new ProviderAccountError("connection_unavailable");
      return account;
    },
    async operation(operationId: string) {
      const operation = await checked(() => control.operation(operationId));
      return {
        operationId: operation.operationRef,
        state: operation.state,
        ...(operation.state === "applied" &&
        operation.result?.kind === "account"
          ? { result: operation.result }
          : {}),
      };
    },
  };
  function receipt(operation: c.Operation, intent: ScopedBindingFence) {
    const result = c.acknowledgementOperation.parse(operation);
    return result.state === "applied" &&
      result.operationRef === intent.operationId
      ? {
          state: "applied" as const,
          operationId: intent.operationId,
          policySubject: intent.policySubject,
          policyRevision: intent.policyRevision,
        }
      : { state: "unknown" as const };
  }
  const bindingFences = {
    accounts: {
      listPendingBindingFences: (
        request: Parameters<typeof accounts.listPendingBindingFences>[0],
      ) => checked(() => accounts.listPendingBindingFences(request)),
      acknowledgeBindingFence: (intent: ScopedBindingFence) =>
        checked(() => accounts.acknowledgeBindingFence(intent)),
    },
    delivery: {
      submitFence: async (intent: ScopedBindingFence) =>
        receipt(
          await checked(() =>
            control.fence({
              operationId: intent.operationId,
              subjectRef: intent.policySubject,
              revision: intent.policyRevision,
            }),
          ),
          intent,
        ),
      readFenceOperation: async (intent: ScopedBindingFence) =>
        receipt(
          await checked(() => control.operation(intent.operationId)),
          intent,
        ),
    },
  };
  const sharing = createPersonalAccountSharingApi({
    authorizeUser,
    store,
    createAdapter,
    gateway,
    queries: new PrismaPersonalAccountSharingQueries(prisma),
    bindingFences,
    async readBindingAttachOperation(actorUserId, bindingId) {
      if (actorUserId !== userId)
        throw new ProviderAccountError("workspace_forbidden");
      const original = await checked(() =>
        prisma.personalAccountOperation.findFirst({
          where: {
            actorUserId,
            action: "attach",
            phase: "applied",
            resultBindingId: bindingId,
            resultSource: { ownerUserId: actorUserId, ownerWorkspaceId: null },
          },
          select: { clientOperationId: true },
        }),
      );
      if (!original) throw new ProviderAccountError("not_found");
      return checked(() =>
        store.readOperation(actorUserId, original.clientOperationId),
      );
    },
  });
  const { limits, metadata, models, overview, reviewProfiles, probe } =
    createPersonalAccountReadServices({
      prisma,
      settings,
      controlSettings,
      control,
      userId,
      authorizeUser,
      workspaceAccess,
      profiles,
      catalogue,
    });
  const canonical = createPersonalCanonicalAccounts({
    limits: limits(),
    metadata: metadata(),
    authorizeUser,
    store,
    canonical: canonicalStore,
    control,
    lifecycleReader,
    readLifecycleAction: async (sourceId, operationId) => {
      const operation = await checked(() =>
        prisma.personalAccountOperation.findFirst({
          where: {
            id: operationId,
            sourceId,
            action: { in: ["suspend", "resume", "delete"] },
            source: { ownerUserId: userId, ownerWorkspaceId: null },
          },
          select: { action: true },
        }),
      );
      return operation
        ? z.enum(["suspend", "resume", "delete"]).parse(operation.action)
        : null;
    },
    profiles,
    catalogue,
    personalAdapterFactory: ({
      authorizeUser: authorize,
      profiles: allowed,
      connectionProfiles: safeProfiles,
    }) =>
      createDisabledPersonalAccountsAdapter({
        authorizeUser: authorize,
        store,
        profiles: allowed,
        ...(safeProfiles ? { connectionProfiles: safeProfiles } : {}),
        control: controlSettings,
      }),
    async deliverFences(actorUserId, clientOperationId) {
      if (actorUserId !== userId)
        throw new ProviderAccountError("workspace_forbidden");
      const pending = await checked(() =>
        canonicalStore.listFences(actorUserId, clientOperationId),
      );
      if (pending.length)
        await checked(() =>
          reconcileWorkspaceBindingFences(
            { limit: 100, bindingIds: pending.map((row) => row.bindingId) },
            bindingFences,
          ),
        );
    },
  });
  async function workspaceAccess(
    workspaceId: string,
    authorizationDb?: AccountAuthorizationDatabase,
  ) {
    c.reference.parse(workspaceId);
    const workspace = await checked(
      () =>
        (authorizationDb ?? prisma).workspace.findUnique({
          where: { id: workspaceId },
          select: {
            deletionState: true,
            personalOwnerUserId: true,
            members: { where: { userId }, select: { role: true } },
          },
        }),
      authorizationDb,
    );
    if (
      !workspace ||
      workspace.deletionState !== "active" ||
      (workspace.personalOwnerUserId !== null
        ? workspace.personalOwnerUserId !== userId
        : workspace.members.length !== 1)
    )
      throw new ProviderAccountError("workspace_forbidden");
    return {
      personal: workspace.personalOwnerUserId !== null,
      canDetach:
        workspace.personalOwnerUserId === null &&
        (workspace.members[0]?.role === "owner" ||
          workspace.members[0]?.role === "admin"),
    };
  }
  async function detachRecipient(
    workspaceId: string,
    raw: { bindingId: string; expectedBindingRevision: number },
  ) {
    const request = z
      .strictObject({
        bindingId: c.reference,
        expectedBindingRevision: z.number().int().min(1).max(2147483647),
      })
      .parse(raw);
    c.reference.parse(workspaceId);
    const committed = await checked(() =>
      store.detachRecipientBinding({
        actorUserId: userId,
        workspaceId,
        ...request,
      }),
    );
    try {
      await checked(() =>
        reconcileWorkspaceBindingFences(
          { limit: 1, bindingIds: [request.bindingId] },
          bindingFences,
        ),
      );
      return await checked(() =>
        store.detachRecipientBinding({
          actorUserId: userId,
          workspaceId,
          ...request,
        }),
      );
    } catch {
      await authorizeUser();
      return committed;
    }
  }
  async function readWorkspaceDetachment(
    workspaceId: string,
    raw: { bindingId: string; expectedBindingRevision: number },
  ) {
    const request = z
      .strictObject({
        bindingId: c.reference,
        expectedBindingRevision: z.number().int().min(1).max(2147483647),
      })
      .parse(raw);
    const access = await workspaceAccess(workspaceId);
    if (!access.canDetach)
      throw new ProviderAccountError("workspace_forbidden");
    const binding = await checked(() =>
      prisma.workspaceAccountBinding.findFirst({
        where: { id: request.bindingId, workspaceId },
        select: {
          id: true,
          workspaceId: true,
          revision: true,
          state: true,
          policyRevision: true,
          pendingFenceOperationId: true,
          fenceAckOperationId: true,
          fenceAckPolicyRevision: true,
        },
      }),
    );
    if (
      !binding ||
      binding.state !== "revoked" ||
      (binding.revision !== request.expectedBindingRevision + 1 &&
        binding.revision !== request.expectedBindingRevision)
    )
      throw new ProviderAccountError("revision_conflict");
    if (!(await workspaceAccess(workspaceId)).canDetach)
      throw new ProviderAccountError("workspace_forbidden");
    return {
      bindingId: binding.id,
      workspaceId,
      revision: binding.revision,
      state: "revoked" as const,
      localAuthorization: "local_denied" as const,
      remoteFenceDelivery:
        binding.pendingFenceOperationId === null &&
        binding.fenceAckOperationId !== null &&
        binding.fenceAckPolicyRevision === binding.policyRevision
          ? ("remote_applied" as const)
          : ("remote_pending" as const),
    };
  }
  async function detachWorkspaceUse(
    workspaceId: string,
    raw: { bindingId: string; expectedBindingRevision: number },
  ) {
    const request = z
      .strictObject({
        bindingId: c.reference,
        expectedBindingRevision: z.number().int().min(1).max(2147483647),
      })
      .parse(raw);
    if (!(await workspaceAccess(workspaceId)).canDetach)
      throw new ProviderAccountError("workspace_forbidden");
    const binding = await checked(() =>
      prisma.workspaceAccountBinding.findFirst({
        where: { id: request.bindingId, workspaceId },
        select: {
          connectionId: true,
          connection: { select: { ownerUserId: true } },
        },
      }),
    );
    if (!binding) throw new ProviderAccountError("binding_unavailable");
    if (binding.connection.ownerUserId !== null)
      return detachRecipient(workspaceId, request);
    const bootstrap = await loadAccountsBootstrap(workspaceId);
    if (!bootstrap.context)
      throw new ProviderAccountError("workspace_forbidden");
    const result = await (
      await accountsServerAdapter()
    ).detach(bootstrap.context, {
      connectionId: binding.connectionId,
      expectedRevision: request.expectedBindingRevision,
    });
    if (result.status !== "ok")
      throw new ProviderAccountError(
        result.status === "conflict"
          ? "revision_conflict"
          : "binding_unavailable",
      );
    return readWorkspaceDetachment(workspaceId, request);
  }
  const attachConnected = createConnectWorkspaceAttach({
    actorUserId: userId,
    readOperation: (nonce) => checked(() => store.readOperation(userId, nonce)),
    workspaceAccess,
    activeBindingId: async (workspaceId, connectionId) =>
      (
        await checked(() =>
          prisma.workspaceAccountBinding.findFirst({
            where: { workspaceId, connectionId, state: "active" },
            select: { id: true },
          }),
        )
      )?.id ?? null,
    attach: (request) => sharing.attach(request),
  });
  const scope = `personal-${createHash("sha256").update(`rr-personal-ui-v1\0${userId}`).digest("hex")}`;
  return {
    limits,
    sharing,
    canonical,
    scope,
    models,
    probe,
    overview,
    reviewProfiles,
    workspaceAccess,
    attachConnected,
    detachRecipient,
    detachWorkspaceUse,
    readWorkspaceDetachment,
  };
}
