import {
  snapshotAccountCredential,
  snapshotOAuthCompletion,
  oauthCompletionMatchesProfile,
  oauthCompletionCredential,
  oauthMethodFor,
  createNativeConnectionAdapter,
  createNativeConnectionManagementClient,
} from "../../features/native/server";
import {
  connectionMethodAllowed,
  type CredentialImportMethod,
  gatewayAPIKeyProviderKinds,
  type GatewayAPIKeyProfileName,
  type AccountProfileView,
} from "../../../provider-catalog/public";
import { createHmac, timingSafeEqual } from "node:crypto";
import * as c from "@agent-teams/account-gateway/contracts";
import {
  GatewayError,
  type ManagementClient,
  secretSubmission,
} from "@agent-teams/account-gateway/http";
import {
  bindWorkspaceAccount,
  changeOperatorWorkspaceAccountGrant,
  revokeWorkspaceAccountBinding,
  reconcileWorkspaceBindingFences,
  resolveWorkspaceAccountBinding,
  ProviderAccountError,
  PrismaProviderAccountRepository,
  type ProviderAccountAccountsQueryPort,
  type ProviderAccountConnection,
  type ProviderAccountDependencies,
  type WorkspaceAccountActor,
  type WorkspaceBindingFenceRepositoryPort,
  type ScopedBindingFence,
  type SafeBindingTuple,
  type AccountLimitsView,
} from "@reviewrouter/features-provider-accounts";
import {
  PrismaProviderAccountSynchronization,
  type ProviderAccountSynchronizationPort,
} from "@reviewrouter/features-provider-accounts/synchronization";
import { PrismaWorkspaceAccessRepository } from "@reviewrouter/features-auth";
import { readPersonalAccountSharingEnabled } from "@reviewrouter/features-provider-accounts/composition";
import { z } from "zod";
import {
  canonicalMimoBaseURL,
  suggestedAccountLabel,
} from "../../application/connection-options";
import {
  createAccountMetadataService,
  type AccountMetadataService,
  accountMetadataReader,
} from "../../../account-metadata/server";
import type {
  AccountIntent,
  AccountOAuthBeginView,
  AccountOAuthCompletion,
  AccountOAuthIntent,
  AccountOAuthReconnectIntent,
  AccountOperationView,
  AccountsBootstrap,
  AccountsPage,
  AccountsResult,
  AccountView,
} from "../../application/account-views";
import {
  createAccountLimitsService,
  type AccountLimitsService,
} from "../../features/limits/server";
import {
  connectionProfiles,
  configuredSubscriptionProfiles,
} from "./account-connection-catalog";
import {
  accountLimitsReader,
  accountLimitsRefresher,
} from "./account-limits-composition";
import { operationCompletion } from "../../application/operation-completion";
import {
  uuid,
  mirrorRevision,
  codexOAuthProfileId,
  claudeOAuthProfileId,
  oauthBeginIntentSchema,
  intentSchema,
} from "./account-gateway-operation-schema";
import { hash, operationRef } from "./account-gateway-operation-identity";
import { Denied, safeFailure } from "./account-gateway-operation-failure";

// This module is imported at runtime only by RSC/server actions. Client imports are type-only.
type Authority = { workspaceId: string; actor: WorkspaceAccountActor };

export function accountGatewayWorkspaceOwnerRef(workspaceId: string) {
  return `rrw_${hash(`rr-workspace-owner-v1\0${workspaceId}`)}`;
}
export function accountGatewayUserOwnerRef(userId: string) {
  c.reference.parse(userId);
  return `rru_${hash(`rr-user-owner-v1\0${userId}`)}`;
}

/** Consumer-owned server adapter; authorize must resolve stable session + workspace and live admin.
 * No credential/intent ledger. Actual HTTP effects are performed only by the pinned SDK.
 */
export function createAccountsAdapter(input: {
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
}) {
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
  async function deliverBindingFence(scope: {
    workspaceId: string;
    connectionId: string;
  }) {
    const binding = await accounts.findConnectionBinding(scope);
    if (!binding) return "remote_pending" as const;
    if (!binding.pendingFence)
      return binding.state === "revoked" &&
        binding.fenceAck?.policyRevision === binding.policyRevision
        ? ("remote_applied" as const)
        : ("remote_pending" as const);
    if (!input.fences) return "remote_pending" as const;
    const receipt = (operation: c.Operation, intent: ScopedBindingFence) => {
      const ack = c.acknowledgementOperation.parse(operation);
      return ack.state === "applied" && ack.operationRef === intent.operationId
        ? {
            state: "applied" as const,
            operationId: intent.operationId,
            policySubject: intent.policySubject,
            policyRevision: intent.policyRevision,
          }
        : { state: "unknown" as const };
    };
    const result = await reconcileWorkspaceBindingFences(
      { limit: 1 },
      {
        accounts: {
          listPendingBindingFences: async () => [binding],
          acknowledgeBindingFence: (intent) =>
            input.fences!.acknowledgeBindingFence(intent),
        },
        delivery: {
          submitFence: async (intent) =>
            receipt(
              await gateway.fence({
                operationId: intent.operationId,
                subjectRef: intent.policySubject,
                revision: intent.policyRevision,
              }),
              intent,
            ),
          readFenceOperation: async (intent) =>
            receipt(await gateway.operation(intent.operationId), intent),
        },
      },
    );
    return result.results[0]?.remoteFenceDelivery ?? "remote_pending";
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
  async function list(
    context: string,
    cursor: string | null = null,
  ): Promise<AccountsResult<AccountsPage>> {
    try {
      const savedCursor =
        cursor === null ? undefined : c.reference.parse(cursor);
      const authority = await authorize(context);
      const client = scoped(context, authority);
      const catalogue = await profiles(client);
      const grantCursor = savedCursor?.startsWith("rrgrant_")
        ? savedCursor.slice(8)
        : undefined;
      const page = grantCursor
        ? { accounts: [], nextCursor: null }
        : await client.list({
            ownerRef: authority.owner,
            limit: 25,
            ...(savedCursor ? { cursor: savedCursor } : {}),
          });
      if (page.accounts.length > 25) throw new Denied();
      // Refuse the whole page on an unexpected owner; never project foreign metadata.
      for (const account of page.accounts)
        verified(account, authority, catalogue);
      const rows: AccountView[] = [];
      const operatorBindings = new Map<string, SafeBindingTuple>();
      for (const listed of page.accounts) {
        const prior = await accounts.findOwnedConnectionByGatewayRef({
          workspaceId: authority.workspaceId,
          gatewayAccountRef: listed.accountRef,
        });
        // Re-read after mirror capture; listing is discovery, never synchronization authority.
        const account = verified(
          await client.get(listed.accountRef),
          authority,
          catalogue,
        );
        if (
          account.accountRef !== listed.accountRef ||
          account.profileId !== listed.profileId ||
          account.metadataRevision < listed.metadataRevision ||
          (prior && prior.profileRef !== account.profileId)
        )
          throw new Denied();
        rows.push(
          await view(
            authority,
            account,
            await synchronize(authority, account, prior, null),
            catalogue,
          ),
        );
      }
      let nextCursor = page.nextCursor ?? null;
      const operatorWorkspaceId = bindingDependencies.operatorWorkspaceId;
      if (
        !nextCursor &&
        operatorWorkspaceId &&
        accounts.listOperatorGrantedBindings
      ) {
        const grants = await accounts.listOperatorGrantedBindings({
          workspaceId: authority.workspaceId,
          limit: 25,
          ...(grantCursor ? { afterBindingId: grantCursor } : {}),
        });
        if (grants.length > 25) throw new Denied();
        for (const grant of grants) {
          // Only explicit live bindings discover foreign metadata. Never list the
          // operator owner's accounts or expose its private owner/native identity.
          if (
            grant.connection.owner.kind !== "workspace" ||
            grant.connection.owner.workspaceId !== operatorWorkspaceId
          )
            throw new Denied();
          if (grant.connection.state !== "active") continue;
          let binding: SafeBindingTuple;
          try {
            binding = await resolveWorkspaceAccountBinding(
              {
                workspaceId: authority.workspaceId,
                bindingId: grant.binding.id,
                actor: authority.actor,
              },
              bindingDependencies,
            );
          } catch (error) {
            if (
              error instanceof ProviderAccountError &&
              ["binding_unavailable", "connection_unavailable"].includes(
                error.code,
              )
            )
              continue;
            throw error;
          }
          const operatorAuthority = {
            ...authority,
            workspaceId: operatorWorkspaceId,
            owner: accountGatewayWorkspaceOwnerRef(operatorWorkspaceId),
          };
          const account = verified(
            await client.get(grant.connection.gatewayAccountRef),
            operatorAuthority,
            catalogue,
          );
          if (
            account.accountRef !== grant.connection.gatewayAccountRef ||
            account.profileId !== grant.connection.profileRef
          )
            throw new Denied();
          const mirror = await synchronize(
            operatorAuthority,
            account,
            grant.connection,
            null,
          );
          // GET can discover owner disable while refreshing the safe mirror.
          if (mirror.state !== "active") continue;
          const projected = await view(authority, account, mirror, catalogue);
          if (
            projected.binding?.state === "active" &&
            !projected.binding.fencePending
          ) {
            rows.push(projected);
            operatorBindings.set(projected.connectionId, binding);
          }
        }
        if (grants.length === 25)
          nextCursor = `rrgrant_${grants[24]!.binding.id}`;
      }
      const canGrantOperatorUse = await isOperatorAdmin(authority);
      const enriched = input.limits
        ? await (await input.limits(context)).page(rows)
        : rows;
      const currentRows: AccountView[] = [];
      // Limits may await other owned accounts. Recheck each operator grant's
      // exact binding lifetime before releasing any of its private metadata.
      for (const row of enriched) {
        const original = operatorBindings.get(row.connectionId);
        if (original) {
          try {
            const current = await resolveWorkspaceAccountBinding(
              {
                workspaceId: authority.workspaceId,
                bindingId: original.bindingId,
                actor: authority.actor,
              },
              bindingDependencies,
            );
            if (JSON.stringify(current) !== JSON.stringify(original)) continue;
          } catch (error) {
            if (
              error instanceof ProviderAccountError &&
              ["binding_unavailable", "connection_unavailable"].includes(
                error.code,
              )
            )
              continue;
            throw error;
          }
        }
        currentRows.push(row);
      }
      await client.reauthorize();
      const displayed = input.metadata
        ? await (await input.metadata(context)).page(currentRows)
        : currentRows;
      return {
        status: "ok",
        value: {
          canGrantOperatorUse,
          accounts: displayed,
          profiles: catalogue,
          nextCursor,
        },
      };
    } catch (error) {
      return safeFailure(error);
    }
  }
  async function mutate(
    context: string,
    raw: AccountIntent,
    credential?: string,
  ): Promise<AccountsResult<AccountOperationView>> {
    let entered = false;
    let savedNonce: string | undefined;
    try {
      const intent = intentSchema.parse(raw); // primitive snapshot before ANY await
      const submitted =
        intent.kind === "connect" || intent.kind === "reconnect"
          ? snapshotAccountCredential(
              intent.credentialImportMethod,
              credential!,
            )
          : undefined;
      if (submitted === undefined && credential !== undefined)
        throw new Denied();
      const authority = await authorize(context);
      const id = operationRef(authority.owner, intent.nonce);
      let effectConnection: ProviderAccountConnection | undefined;
      const client = scoped(context, authority, async () => {
        if (effectConnection)
          await assertCurrentMirror(authority, effectConnection);
        entered = true;
        savedNonce = intent.nonce;
      });
      const catalogue = await profiles(client);
      let operation: c.Operation;
      let expected:
        | {
            accountRef?: string;
            profileId: string;
            credentialImportMethod?: CredentialImportMethod;
          }
        | undefined;
      if (intent.kind === "connect") {
        const profile = catalogue.find((p) => p.id === intent.profileId);
        if (
          !profile ||
          !connectionMethodAllowed(
            profile,
            "create",
            intent.credentialImportMethod ? "credential_import" : "api_key",
            intent.credentialImportMethod,
          ) ||
          // Fresh NVIDIA enrollment requires qualified upstream capabilities.
          // Reconnect remains on the separate existing-account path.
          (profile.id === "nvidia-build-chat-apikey-v1" &&
            (profile.provider !== "nvidia" ||
              profile.availability !== "enabled" ||
              profile.connection?.provider !== "nvidia"))
        )
          throw new Denied();
        if (
          intent.baseURL !== undefined &&
          (!profile.dedicatedBaseURL ||
            canonicalMimoBaseURL(intent.baseURL) !== profile.dedicatedBaseURL)
        )
          throw new Denied();
        expected = {
          profileId: intent.profileId,
          ...(intent.credentialImportMethod
            ? { credentialImportMethod: intent.credentialImportMethod }
            : {}),
        };
        operation = await client.connect({
          operationId: id,
          ownerRef: authority.owner,
          profileId: intent.profileId,
          displayName: intent.label || suggestedAccountLabel(profile.label),
          credential: submitted!,
        });
      } else {
        const { prior, account } = await current(
          authority,
          intent.connectionId,
          catalogue,
          client,
        );
        if (
          prior.metadataRevision !== intent.mirrorRevision ||
          account.metadataRevision !== intent.gatewayRevision
        )
          return { status: "conflict" };
        effectConnection = prior;
        await assertCurrentMirror(authority, prior);
        expected = {
          accountRef: account.accountRef,
          profileId: account.profileId,
          ...(intent.kind === "reconnect" && intent.credentialImportMethod
            ? { credentialImportMethod: intent.credentialImportMethod }
            : {}),
        };
        if (account.state === "tombstoned") throw new Denied();
        if (
          intent.kind === "reconnect" &&
          !connectionMethodAllowed(
            catalogue.find((p) => p.id === account.profileId)!,
            "reconnect",
            intent.credentialImportMethod ? "credential_import" : "api_key",
            intent.credentialImportMethod,
          )
        )
          throw new Denied();
        if (intent.kind === "disable") {
          await client.denyForDisable({
            workspaceId: authority.workspaceId,
            connectionId: prior.id,
            expectedMetadataRevision: prior.metadataRevision,
          });
        }
        const revision = {
          operationId: id,
          expectedMetadataRevision: account.metadataRevision,
        };
        operation =
          intent.kind === "rename"
            ? await client.rename(account.accountRef, {
                ...revision,
                displayName: intent.label,
              })
            : intent.kind === "reconnect"
              ? await client.reconnect(account.accountRef, {
                  ...revision,
                  credential: submitted!,
                })
              : await client.disable(account.accountRef, revision);
      }
      const projected = await projectOperation(
        authority,
        intent.nonce,
        operation,
        catalogue,
        client,
        expected,
      );
      return { status: "ok", value: projected };
    } catch (error) {
      // Once POST may have entered, lost ACK/invalid response/mirror failure is readback only.
      if (
        entered &&
        savedNonce &&
        !(
          error instanceof GatewayError &&
          error.code === "safe_error" &&
          error.effect === "not_dispatched"
        )
      ) {
        return {
          status: "ok",
          value: { nonce: savedNonce, state: "unknown", cleanup: "unresolved" },
        };
      }
      return safeFailure(error);
    }
  }
  async function beginOAuth(
    context: string,
    raw: AccountOAuthIntent | AccountOAuthReconnectIntent,
  ): Promise<AccountsResult<AccountOAuthBeginView>> {
    let entered = false;
    let nonce: string | undefined;
    try {
      const intent = oauthBeginIntentSchema.parse(raw); // snapshot before any await
      nonce = intent.nonce;
      const authority = await authorize(context);
      let effectConnection: ProviderAccountConnection | undefined;
      const client = scoped(context, authority, async () => {
        if (effectConnection) {
          await assertCurrentMirror(authority, effectConnection);
          await client.reauthorize();
        }
        entered = true;
      });
      const catalogue = await profiles(client);
      let fresh: c.OAuthBeginResponse;
      let expected: { accountRef?: string; profileId: string };
      if ("connectionId" in intent) {
        const { prior, account } = await current(
          authority,
          intent.connectionId,
          catalogue,
          client,
        );
        if (
          prior.metadataRevision !== intent.mirrorRevision ||
          account.metadataRevision !== intent.gatewayRevision
        )
          return { status: "conflict" };
        // Legacy reads remain available, but ReviewRouter must not reconnect
        // third-party Claude subscription OAuth through the SaaS.
        if (account.profileId === claudeOAuthProfileId) throw new Denied();
        const profile = catalogue.find((p) => p.id === account.profileId);
        if (
          profile?.authKind !== "oauth" ||
          !profile.canReconnect ||
          account.state === "tombstoned"
        )
          throw new Denied();
        effectConnection = prior;
        expected = {
          accountRef: account.accountRef,
          profileId: account.profileId,
        };
        fresh = await client.beginOAuthReconnect(account.accountRef, {
          operationId: operationRef(authority.owner, intent.nonce),
          expectedMetadataRevision: account.metadataRevision,
          method: oauthMethodFor(profile, intent.method, "reconnect"),
        });
      } else {
        // Subscription reviews use the customer's GitHub Secret and official
        // Claude Code CLI; centralized OAuth enrollment is not supported.
        if (intent.profileId === claudeOAuthProfileId) throw new Denied();
        const profile = catalogue.find(
          (p) => p.id === intent.profileId && p.authKind === "oauth",
        );
        if (!profile) throw new Denied();
        expected = { profileId: intent.profileId };
        fresh = await client.beginOAuth({
          operationId: operationRef(authority.owner, intent.nonce),
          ownerRef: authority.owner,
          profileId: intent.profileId,
          displayName: intent.label || suggestedAccountLabel(profile.label),
          method: oauthMethodFor(profile, intent.method),
        });
      }
      const operation = await projectOperation(
        authority,
        intent.nonce,
        fresh.operation,
        catalogue,
        client,
        expected,
      );
      // Pending projection performs no reads. Explicitly recheck the ORIGINAL live
      // workspace/admin after Begin and all awaited projection before releasing its capability.
      await client.reauthorize();
      return {
        status: "ok",
        value: {
          operation,
          ...(fresh.authorizationURL === undefined
            ? {}
            : { authorizationURL: fresh.authorizationURL }),
          ...(fresh.deviceAuthorization === undefined
            ? {}
            : { deviceAuthorization: fresh.deviceAuthorization }),
        },
      };
    } catch (error) {
      // Permission loss/transport loss after entry cannot claim no effect or lose readback.
      if (entered && nonce)
        return {
          status: "ok",
          value: {
            operation: { nonce, state: "unknown", cleanup: "unresolved" },
          },
        };
      return safeFailure(error);
    }
  }
  async function completeOAuth(
    context: string,
    raw: AccountOAuthCompletion,
  ): Promise<AccountsResult<AccountOperationView>> {
    let entered = false;
    let nonce: string | undefined;
    try {
      const intent = snapshotOAuthCompletion(raw);
      nonce = intent.nonce;
      const authority = await authorize(context);
      const client = scoped(context, authority, async () => {
        entered = true;
      });
      const catalogue = await profiles(client);
      // Input grammar is declared by the configured catalog. The Gateway alone
      // resolves the original durable operation's profile before any exchange.
      if (
        !catalogue.some(
          (profile) =>
            profile.authKind === "oauth" &&
            oauthCompletionMatchesProfile(profile, intent),
        )
      )
        throw new Denied();
      const request = secretSubmission.oauthComplete.parse({
        operationId: operationRef(authority.owner, nonce),
        ownerRef: authority.owner,
        ...oauthCompletionCredential(intent),
      });
      const original = await client.operation(request.operationId);
      if (original.operationRef !== request.operationId) throw new Denied();
      // Only the original pending operation can accept explicit completion.
      // Terminal/unknown readback never enters sensitive ingress again.
      const returned =
        original.state === "pending" && original.oauthMethod !== "device_code"
          ? await client.completeOAuth(request)
          : original;
      await client.reauthorize();
      const result = await projectOperation(
        authority,
        nonce,
        returned,
        catalogue,
        client,
      );
      await client.reauthorize();
      return { status: "ok", value: result };
    } catch (error) {
      if (entered && nonce)
        return {
          status: "ok",
          value: { nonce, state: "unknown", cleanup: "unresolved" },
        };
      return safeFailure(error);
    }
  }
  async function pollOAuth(
    context: string,
    rawNonce: string,
  ): Promise<AccountsResult<AccountOperationView>> {
    let entered = false;
    let nonce: string | undefined;
    try {
      nonce = uuid.parse(rawNonce);
      const authority = await authorize(context);
      const client = scoped(context, authority, async () => {
        entered = true;
      });
      const catalogue = await profiles(client);
      if (!catalogue.some((profile) => profile.authKind === "oauth"))
        throw new Denied();
      const operationId = operationRef(authority.owner, nonce);
      const original = await client.operation(operationId);
      if (
        original.operationRef !== operationId ||
        original.oauthMethod !== "device_code"
      )
        throw new Denied();
      const returned =
        original.state === "pending"
          ? await client.pollDeviceOAuth({
              operationId,
              ownerRef: authority.owner,
            })
          : original;
      await client.reauthorize();
      const result = await projectOperation(
        authority,
        nonce,
        returned,
        catalogue,
        client,
        { profileId: codexOAuthProfileId },
      );
      await client.reauthorize();
      return { status: "ok", value: result };
    } catch (error) {
      if (entered && nonce)
        return {
          status: "ok",
          value: {
            nonce,
            state: "unknown",
            oauthMethod: "device_code",
            cleanup: "unresolved",
          },
        };
      return safeFailure(error);
    }
  }
  async function operation(
    context: string,
    rawNonce: string,
  ): Promise<AccountsResult<AccountOperationView>> {
    if (
      typeof gateway.readConnection === "function" &&
      (input.connectionContract ?? "provider-connections/v3") ===
        "provider-connections/v3"
    )
      return nativeConnections.read(context, rawNonce);
    let nonce: string | undefined;
    try {
      nonce = uuid.parse(rawNonce);
      const authority = await authorize(context);
      const client = scoped(context, authority);
      const catalogue = await profiles(client);
      return {
        status: "ok",
        value: await projectOperation(
          authority,
          nonce,
          await client.operation(operationRef(authority.owner, nonce)),
          catalogue,
          client,
        ),
      };
    } catch (error) {
      if (
        nonce &&
        error instanceof GatewayError &&
        error.effect === "effect_unknown"
      )
        return {
          status: "ok",
          value: { nonce, state: "unknown", cleanup: "unresolved" },
        };
      return safeFailure(error);
    }
  }
  async function bind(
    context: string,
    raw: {
      connectionId: string;
      mirrorRevision: number;
      gatewayRevision: number;
      bindingRevision: number;
    },
  ): Promise<AccountsResult<{ label: string }>> {
    try {
      const intent = z
        .strictObject({
          ...existing,
          bindingRevision: z.number().int().min(0).max(2147483646),
        })
        .parse(raw);
      const authority = await authorize(context);
      const client = scoped(context, authority);
      const catalogue = await profiles(client);
      const owned = await accounts.findOwnedConnection({
        workspaceId: authority.workspaceId,
        connectionId: intent.connectionId,
      });
      if (!owned && bindingDependencies.operatorWorkspaceId) {
        const binding = await accounts.findConnectionBinding({
          workspaceId: authority.workspaceId,
          connectionId: intent.connectionId,
        });
        if (!binding || binding.revision !== intent.bindingRevision)
          throw new Denied();
        const selected = await resolveWorkspaceAccountBinding(
          {
            workspaceId: authority.workspaceId,
            bindingId: binding.id,
            actor: authority.actor,
          },
          bindingDependencies,
        );
        if (selected.bindingRevision !== intent.bindingRevision)
          return { status: "conflict" };
        const selection = await accounts.findBinding({
          workspaceId: authority.workspaceId,
          bindingId: binding.id,
        });
        if (!selection) throw new Denied();
        const operatorAuthority = {
          ...authority,
          workspaceId: bindingDependencies.operatorWorkspaceId,
          owner: accountGatewayWorkspaceOwnerRef(
            bindingDependencies.operatorWorkspaceId,
          ),
        };
        const account = verified(
          await client.get(selection.connection.gatewayAccountRef),
          operatorAuthority,
          catalogue,
        );
        if (
          account.accountRef !== selection.connection.gatewayAccountRef ||
          account.state !== "active" ||
          account.profileId !== selection.connection.profileRef
        )
          throw new Denied();
        if (
          account.metadataRevision !== intent.gatewayRevision ||
          selection.connection.metadataRevision !== intent.mirrorRevision
        )
          return { status: "conflict" };
        const live = await resolveWorkspaceAccountBinding(
          {
            workspaceId: authority.workspaceId,
            bindingId: binding.id,
            actor: authority.actor,
          },
          bindingDependencies,
        );
        if (
          live.bindingRevision !== selected.bindingRevision ||
          live.policyRevision !== selected.policyRevision
        )
          return { status: "conflict" };
        return { status: "ok", value: { label: account.displayName } };
      }
      const { prior, account } = await current(
        authority,
        intent.connectionId,
        catalogue,
        client,
      );
      if (
        prior.metadataRevision !== intent.mirrorRevision ||
        account.metadataRevision !== intent.gatewayRevision
      )
        return { status: "conflict" };
      if (account.state !== "active") throw new Denied();
      const mirror = await synchronize(authority, account, prior, null);
      const scope = {
        workspaceId: authority.workspaceId,
        connectionId: mirror.id,
      };
      let binding = await accounts.findConnectionBinding(scope);
      if ((binding?.revision ?? 0) !== intent.bindingRevision)
        return { status: "conflict" };
      if (binding?.pendingFence) throw new Denied();
      if (binding?.state !== "active")
        binding = await bindWorkspaceAccount(
          {
            ...scope,
            actor: authority.actor,
            expectedRevision: intent.bindingRevision,
          },
          bindingDependencies,
        );
      await resolveWorkspaceAccountBinding(
        {
          workspaceId: authority.workspaceId,
          bindingId: binding.id,
          actor: authority.actor,
        },
        bindingDependencies,
      );
      return { status: "ok", value: { label: account.displayName } };
    } catch (error) {
      return safeFailure(error);
    }
  }
  async function changeGrant(
    context: string,
    raw: {
      workspaceId: string;
      connectionId: string;
      expectedRevision: number;
      state: "active" | "revoked";
    },
  ): Promise<
    AccountsResult<{
      bindingId: string;
      revision: number;
      remoteFenceDelivery: "remote_pending" | "remote_applied" | "not_required";
    }>
  > {
    try {
      const intent = z
        .strictObject({
          workspaceId: c.reference,
          connectionId: c.reference,
          expectedRevision: z.number().int().min(0).max(2147483646),
          state: z.enum(["active", "revoked"]),
        })
        .parse(raw);
      const authority = await authorize(context);
      if (!(await isOperatorAdmin(authority))) throw new Denied();
      if (intent.state === "active") {
        // New authority requires a live owned account read. Revocation commits
        // local denial without waiting on Gateway availability or its catalogue.
        const client = scoped(context, authority);
        const { prior, account } = await current(
          authority,
          intent.connectionId,
          await profiles(client),
          client,
        );
        if (account.state !== "active") throw new Denied();
        await synchronize(authority, account, prior, null);
      }
      const binding = await changeOperatorWorkspaceAccountGrant(
        { ...intent, actor: authority.actor },
        bindingDependencies,
      );
      return {
        status: "ok",
        value: {
          bindingId: binding.id,
          revision: binding.revision,
          remoteFenceDelivery: binding.pendingFence
            ? await deliverBindingFence(intent)
            : "not_required",
        },
      };
    } catch (error) {
      return safeFailure(error);
    }
  }
  async function detach(
    context: string,
    raw: { connectionId: string; expectedRevision: number },
  ): Promise<
    AccountsResult<{ remoteFenceDelivery: "remote_pending" | "remote_applied" }>
  > {
    try {
      const intent = z
        .strictObject({
          connectionId: c.reference,
          expectedRevision: mirrorRevision,
        })
        .parse(raw);
      const authority = await authorize(context);
      await revokeWorkspaceAccountBinding(
        {
          ...intent,
          workspaceId: authority.workspaceId,
          actor: authority.actor,
        },
        bindingDependencies,
      );
      return {
        status: "ok",
        value: {
          remoteFenceDelivery: await deliverBindingFence({
            ...intent,
            workspaceId: authority.workspaceId,
          }),
        },
      };
    } catch (error) {
      return safeFailure(error);
    }
  }
  async function reconcileFence(
    context: string,
    raw: { workspaceId: string; connectionId: string },
  ): Promise<
    AccountsResult<{ remoteFenceDelivery: "remote_pending" | "remote_applied" }>
  > {
    try {
      const scope = z
        .strictObject({ workspaceId: c.reference, connectionId: c.reference })
        .parse(raw);
      const authority = await authorize(context);
      if (scope.workspaceId !== authority.workspaceId) {
        if (!(await isOperatorAdmin(authority))) throw new Denied();
        if (
          !(await accounts.findOwnedConnection({
            ...scope,
            workspaceId: authority.workspaceId,
          }))
        )
          throw new Denied();
      }
      const binding = await accounts.findConnectionBinding(scope);
      if (!binding) throw new Denied();
      if (!binding.pendingFence && !binding.fenceAck) throw new Denied();
      return {
        status: "ok",
        value: {
          remoteFenceDelivery: binding.pendingFence
            ? await deliverBindingFence(scope)
            : "remote_applied",
        },
      };
    } catch (error) {
      return safeFailure(error);
    }
  }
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
      "user" | "workspace" | "workspaceMember" | "userExternalIdentity"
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
