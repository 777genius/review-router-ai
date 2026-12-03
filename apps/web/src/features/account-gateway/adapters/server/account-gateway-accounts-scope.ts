import {
  type CredentialImportMethod,
  gatewayAPIKeyProviderKinds,
  type GatewayAPIKeyProfileName,
  type AccountProfileView,
} from "../../../provider-catalog/public";
import * as c from "@agent-teams/account-gateway/contracts";
import {
  type ManagementClient,
  secretSubmission,
} from "@agent-teams/account-gateway/http";
import {
  ProviderAccountError,
  type ProviderAccountAccountsQueryPort,
  type ProviderAccountConnection,
  type ProviderAccountDependencies,
  type WorkspaceAccountActor,
  type WorkspaceBindingFenceRepositoryPort,
} from "@reviewrouter/features-provider-accounts";
import type { ProviderAccountSynchronizationPort } from "@reviewrouter/features-provider-accounts/synchronization";
import { z } from "zod";
import { canonicalMimoBaseURL } from "../../application/connection-options";
import type { AccountMetadataService } from "../../../account-metadata/server";
import type {
  AccountOperationView,
  AccountView,
} from "../../application/account-views";
import type { AccountLimitsService } from "../../features/limits/server";
import { connectionProfiles } from "./account-connection-catalog";
import { operationCompletion } from "../../application/operation-completion";
import {
  label,
  codexOAuthProfileId,
  claudeOAuthProfileId,
} from "./account-gateway-operation-schema";
import {
  accountGatewayWorkspaceOwnerRef,
  hash,
  operationRef,
} from "./account-gateway-operation-identity";
import { Denied } from "./account-gateway-operation-failure";

type Authority = { workspaceId: string; actor: WorkspaceAccountActor };

export type AccountsAdapterDependencies = {
  limits?(context: string): Promise<AccountLimitsService>;
  metadata?(context: string): Promise<AccountMetadataService>;
  authorize(context: string): Promise<Authority>;
  gateway: ManagementClient;
  /** Explicit legacy consumer compatibility; production declares v3. */
  connectionContract?:
    | "provider-connections/v1"
    | "provider-connections/v2"
    | "provider-connections/v3";
  accounts: ProviderAccountAccountsQueryPort;
  synchronization: ProviderAccountSynchronizationPort;
  bindingDependencies: ProviderAccountDependencies;
  fences?: WorkspaceBindingFenceRepositoryPort;
  apiKeyProfiles: ReadonlyMap<string, GatewayAPIKeyProfileName>;
  apiKeyProfileBaseURLs?: ReadonlyMap<string, string>;
  codexOAuthProfileId?: typeof codexOAuthProfileId;
  claudeOAuthProfileId?: typeof claudeOAuthProfileId;
};

export function createAccountsScope(input: AccountsAdapterDependencies) {
  const { gateway, accounts, synchronization, bindingDependencies } = input;
  const approved = new Map<
    string,
    Required<
      Pick<
        AccountProfileView,
        "label" | "authKind" | "canReconnect" | "provider"
      >
    > &
      Pick<AccountProfileView, "dedicatedBaseURL" | "oauthMethods">
  >(
    [...input.apiKeyProfiles].map(([id, name]) => [
      id,
      {
        label: name,
        provider: gatewayAPIKeyProviderKinds[name],
        authKind: "api_key",
        canReconnect: true,
      },
    ]),
  );
  for (const [id, raw] of input.apiKeyProfileBaseURLs ?? []) {
    const configured = approved.get(id);
    const baseURL = canonicalMimoBaseURL(raw);
    if (configured?.label !== "MiMo" || !baseURL)
      throw new Error("accounts_unavailable");
    configured.dedicatedBaseURL = baseURL;
  }
  if (input.codexOAuthProfileId !== undefined) {
    z.literal(codexOAuthProfileId).parse(input.codexOAuthProfileId);
    if (approved.has(codexOAuthProfileId))
      throw new Error("accounts_unavailable");
    approved.set(codexOAuthProfileId, {
      label: "Codex",
      provider: "codex",
      authKind: "oauth",
      canReconnect: true,
      oauthMethods: ["device_code", "browser"],
    });
  }
  if (input.claudeOAuthProfileId !== undefined) {
    z.literal(claudeOAuthProfileId).parse(input.claudeOAuthProfileId);
    if (approved.has(claudeOAuthProfileId))
      throw new Error("accounts_unavailable");
    approved.set(claudeOAuthProfileId, {
      label: "Claude",
      provider: "claude",
      authKind: "oauth",
      canReconnect: true,
      oauthMethods: ["browser"],
    });
  }
  async function authorize(context: string) {
    try {
      const authority = await input.authorize(
        z.string().min(1).max(2048).parse(context),
      );
      return {
        workspaceId: authority.workspaceId,
        actor: { ...authority.actor },
        owner: accountGatewayWorkspaceOwnerRef(authority.workspaceId),
      };
    } catch {
      throw new Denied();
    }
  }
  async function isOperatorAdmin(
    authority: Awaited<ReturnType<typeof authorize>>,
  ) {
    if (authority.workspaceId !== bindingDependencies.operatorWorkspaceId)
      return false;
    const role = authority.actor.userId
      ? await bindingDependencies.workspaceAccess.findWorkspaceRoleByUserId({
          workspaceId: authority.workspaceId,
          userId: authority.actor.userId,
        })
      : await bindingDependencies.workspaceAccess.findWorkspaceRoleByGitHubUserId(
          {
            workspaceId: authority.workspaceId,
            githubUserId: authority.actor.githubUserId,
          },
        );
    return role === "owner" || role === "admin";
  }
  function scoped(
    context: string,
    authority: Awaited<ReturnType<typeof authorize>>,
    onEnter?: () => Promise<void>,
  ) {
    async function checked<T>(
      call: () => Promise<T>,
      mutation = false,
    ): Promise<T> {
      const live = await authorize(context);
      if (
        live.workspaceId !== authority.workspaceId ||
        live.actor.userId !== authority.actor.userId ||
        live.actor.githubUserId !== authority.actor.githubUserId
      )
        throw new Denied();
      if (mutation) await onEnter?.();
      return call();
    }
    return {
      profiles: () => checked(() => gateway.profiles()),
      beginConnection: (
        request: Parameters<ManagementClient["beginConnection"]>[0],
      ) => checked(() => gateway.beginConnection(request), true),
      reconnectConnection: (
        accountRef: string,
        request: Parameters<ManagementClient["reconnectConnection"]>[1],
      ) =>
        checked(() => gateway.reconnectConnection(accountRef, request), true),
      submitConnection: (
        request: Parameters<ManagementClient["submitConnection"]>[0],
      ) => checked(() => gateway.submitConnection(request), true),
      pollConnection: (
        request: Parameters<ManagementClient["pollConnection"]>[0],
      ) => checked(() => gateway.pollConnection(request), true),
      readConnection: (operationId: string) =>
        checked(() => gateway.readConnection(operationId)),
      ...(typeof gateway.getProviderConnectionCapabilitiesV3 === "function" &&
      (input.connectionContract ?? "provider-connections/v3") ===
        "provider-connections/v3"
        ? {
            getProviderConnectionCapabilitiesV3: () =>
              checked(() => gateway.getProviderConnectionCapabilitiesV3()),
          }
        : {}),
      ...(typeof gateway.getProviderConnectionCapabilitiesV2 === "function" &&
      input.connectionContract !== "provider-connections/v1"
        ? {
            getProviderConnectionCapabilitiesV2: () =>
              checked(() => gateway.getProviderConnectionCapabilitiesV2()),
          }
        : {}),
      ...(gateway.getProviderConnectionCapabilities
        ? {
            getProviderConnectionCapabilities: () =>
              checked(() => gateway.getProviderConnectionCapabilities()),
          }
        : {}),
      list: (query: c.ListQuery) => checked(() => gateway.list(query)),
      get: (ref: string) => checked(() => gateway.get(ref)),
      connect: (request: Parameters<ManagementClient["connect"]>[0]) =>
        checked(() => gateway.connect(request), true),
      beginOAuth: (request: c.OAuthBegin) =>
        checked(() => gateway.beginOAuth(request), true),
      beginOAuthReconnect: (ref: string, request: c.OAuthReconnect) =>
        checked(() => gateway.beginOAuthReconnect(ref, request), true),
      completeOAuth: (request: secretSubmission.OAuthComplete) =>
        checked(() => gateway.completeOAuth(request), true),
      pollDeviceOAuth: (
        request: Parameters<ManagementClient["pollDeviceOAuth"]>[0],
      ) => checked(() => gateway.pollDeviceOAuth(request), true),
      reauthorize: () => checked(async () => undefined),
      rename: (ref: string, request: c.Rename) =>
        checked(() => gateway.rename(ref, request), true),
      reconnect: (
        ref: string,
        request: Parameters<ManagementClient["reconnect"]>[1],
      ) => checked(() => gateway.reconnect(ref, request), true),
      disable: (ref: string, request: c.Disable) =>
        checked(() => gateway.disable(ref, request), true),
      denyForDisable: (
        request: Parameters<
          ProviderAccountAccountsQueryPort["denyOwnedConnectionForDisable"]
        >[0],
      ) => checked(() => accounts.denyOwnedConnectionForDisable(request)),
      operation: (ref: string) => checked(() => gateway.operation(ref)),
    };
  }
  type ScopedClient = ReturnType<typeof scoped>;
  async function profiles(
    client: Pick<ScopedClient, "profiles"> &
      Partial<
        Pick<
          ScopedClient,
          | "getProviderConnectionCapabilities"
          | "getProviderConnectionCapabilitiesV2"
          | "getProviderConnectionCapabilitiesV3"
          | "reauthorize"
        >
      >,
  ): Promise<AccountProfileView[]> {
    if (client.getProviderConnectionCapabilitiesV3) {
      const result = await connectionProfiles({
        legacy: [],
        capabilitiesV3: client.getProviderConnectionCapabilitiesV3,
      });
      await client.reauthorize?.();
      return result;
    }
    const catalogue = await client.profiles();
    const legacy = catalogue.profiles
      .filter((p) => {
        const configured = approved.get(p.profileId);
        return (
          configured &&
          p.authKinds.includes(configured.authKind) &&
          (!configured.dedicatedBaseURL || p.protocol === "openai-responses") &&
          (configured.authKind !== "oauth" || p.protocol === "openai-responses")
        );
      })
      .map((p) => ({
        id: p.profileId,
        ...approved.get(p.profileId)!,
        protocol: p.protocol,
        models: [...p.modelIds],
      }));
    const result = await connectionProfiles({
      legacy,
      ...(client.getProviderConnectionCapabilitiesV3
        ? { capabilitiesV3: client.getProviderConnectionCapabilitiesV3 }
        : {}),
      ...(client.getProviderConnectionCapabilitiesV2
        ? { capabilitiesV2: client.getProviderConnectionCapabilitiesV2 }
        : {}),
      ...(client.getProviderConnectionCapabilities
        ? { capabilities: client.getProviderConnectionCapabilities }
        : {}),
    });
    await client.reauthorize?.();
    return result;
  }
  function verified(
    account: c.Account,
    authority: Awaited<ReturnType<typeof authorize>>,
    catalogue: AccountProfileView[],
  ) {
    if (
      account.ownerRef !== authority.owner ||
      !catalogue.some((p) => p.id === account.profileId)
    )
      throw new Denied();
    // The C1 mirror has a stricter friendly-label bound than the wire catalogue.
    label.parse(account.displayName);
    return account;
  }
  async function synchronize(
    authority: Awaited<ReturnType<typeof authorize>>,
    account: c.Account,
    prior: ProviderAccountConnection | null,
    op: string | null,
  ) {
    const metadata = {
      authorizationEpoch: account.authorizationEpoch,
      gatewayOperationRef: op ?? prior?.gatewayOperationRef ?? null,
      profileRef: account.profileId,
      displayName: account.displayName,
      state:
        account.state === "active"
          ? ("active" as const)
          : account.state === "staging"
            ? ("pending" as const)
            : account.state === "disabled" || account.state === "tombstoned"
              ? ("disabled" as const)
              : ("quarantined" as const),
    };
    if (!prior)
      return synchronization.recordWorkspaceConnection({
        id: `agc_${hash(`${authority.owner}\0${account.accountRef}`).slice(0, 60)}`,
        workspaceId: authority.workspaceId,
        gatewayAccountRef: account.accountRef,
        ...metadata,
      });
    if (
      prior.gatewayAccountRef !== account.accountRef ||
      prior.owner.kind !== "workspace" ||
      prior.owner.workspaceId !== authority.workspaceId
    )
      throw new Denied();
    if (
      prior.displayName === metadata.displayName &&
      prior.profileRef === metadata.profileRef &&
      prior.state === metadata.state &&
      prior.gatewayOperationRef === metadata.gatewayOperationRef &&
      prior.authorizationEpochMirror === metadata.authorizationEpoch
    )
      return prior;
    // Capture prior BEFORE gateway GET. A delayed response cannot overwrite a newer mirror CAS.
    return synchronization.synchronizeMetadata({
      workspaceId: authority.workspaceId,
      connectionId: prior.id,
      expectedRevision: prior.metadataRevision,
      ...metadata,
    });
  }
  async function view(
    authority: Awaited<ReturnType<typeof authorize>>,
    account: c.Account,
    mirror: ProviderAccountConnection,
    catalogue: AccountProfileView[],
  ): Promise<AccountView> {
    const profile = catalogue.find(
      (profile) => profile.id === account.profileId,
    );
    if (!profile) throw new Denied();
    const binding = await accounts.findConnectionBinding({
      workspaceId: authority.workspaceId,
      connectionId: mirror.id,
    });
    return {
      canManage:
        mirror.owner.kind === "workspace" &&
        mirror.owner.workspaceId === authority.workspaceId,
      connectionId: mirror.id,
      label: account.displayName,
      profileId: account.profileId,
      profileLabel: profile.label,
      provider: profile.provider,
      connection: profile.connection,
      ...(profile.authKind ? { authKind: profile.authKind } : {}),
      state: account.state,
      gatewayRevision: account.metadataRevision,
      mirrorRevision: mirror.metadataRevision,
      binding: binding
        ? {
            id: binding.id,
            revision: binding.revision,
            state: binding.state,
            fencePending: binding.pendingFence !== null,
          }
        : null,
    };
  }
  async function assertCurrentMirror(
    authority: Awaited<ReturnType<typeof authorize>>,
    prior: ProviderAccountConnection,
  ) {
    const live = await accounts.findOwnedConnection({
      workspaceId: authority.workspaceId,
      connectionId: prior.id,
    });
    if (!live || live.gatewayAccountRef !== prior.gatewayAccountRef)
      throw new Denied();
    if (live.metadataRevision !== prior.metadataRevision)
      throw new ProviderAccountError("revision_conflict");
  }
  async function current(
    authority: Awaited<ReturnType<typeof authorize>>,
    connectionId: string,
    catalogue: AccountProfileView[],
    client: ScopedClient,
  ) {
    const prior = await accounts.findOwnedConnection({
      workspaceId: authority.workspaceId,
      connectionId,
    });
    if (!prior) throw new Denied();
    const account = verified(
      await client.get(prior.gatewayAccountRef),
      authority,
      catalogue,
    );
    if (
      account.accountRef !== prior.gatewayAccountRef ||
      account.profileId !== prior.profileRef
    )
      throw new Denied();
    return { prior, account };
  }
  async function projectOperation(
    authority: Awaited<ReturnType<typeof authorize>>,
    nonce: string,
    operation: c.Operation,
    catalogue: AccountProfileView[],
    client: ScopedClient,
    expected?: {
      accountRef?: string;
      profileId: string;
      credentialImportMethod?: CredentialImportMethod;
    },
    recovery = false,
  ) {
    if (operation.operationRef !== operationRef(authority.owner, nonce))
      throw new Denied();
    const result: AccountOperationView = {
      nonce,
      state: operation.state,
      ...(operation.oauthMethod ? { oauthMethod: operation.oauthMethod } : {}),
      cleanup: "unresolved",
    };
    const profile = expected
      ? catalogue.find((row) => row.id === expected.profileId)
      : undefined;
    if (
      profile?.authKind === "oauth" &&
      expected?.credentialImportMethod === undefined &&
      operation.oauthMethod !== "device_code"
    )
      result.completion = operationCompletion(profile);
    if (operation.state !== "applied") return result;
    if (operation.result?.kind !== "account") throw new Denied();
    const returned = operation.result;
    if (expected?.accountRef && expected.accountRef !== returned.accountRef)
      throw new Denied();
    const prior = await accounts.findOwnedConnectionByGatewayRef({
      workspaceId: authority.workspaceId,
      gatewayAccountRef: returned.accountRef,
    });
    const remote = await client.get(returned.accountRef);
    // Recovery is bound to the authorized durable operation and its account result.
    // It does not need current discovery and never authorizes a new enrollment.
    if (recovery && catalogue.length === 0)
      catalogue = [
        {
          id: remote.profileId,
          label: approved.get(remote.profileId)?.label ?? "Provider account",
          protocol: "openai-responses",
          models: [],
          canReconnect: false,
        },
      ];
    const account = verified(remote, authority, catalogue);
    if (
      account.accountRef !== returned.accountRef ||
      account.metadataRevision < returned.metadataRevision ||
      account.authorizationEpoch < returned.authorizationEpoch ||
      (expected && expected.profileId !== account.profileId) ||
      (prior && prior.profileRef !== account.profileId)
    )
      throw new Denied();
    result.account = await view(
      authority,
      account,
      await synchronize(authority, account, prior, operation.operationRef),
      catalogue,
    );
    return result;
  }
  return {
    authorize,
    isOperatorAdmin,
    scoped,
    profiles,
    verified,
    synchronize,
    view,
    assertCurrentMirror,
    current,
    projectOperation,
  };
}

export type AccountsScope = ReturnType<typeof createAccountsScope>;
