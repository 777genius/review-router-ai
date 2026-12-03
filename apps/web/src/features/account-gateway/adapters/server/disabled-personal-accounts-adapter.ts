import {
  snapshotAccountCredential,
  snapshotOAuthCompletion,
  oauthCompletionMatchesProfile,
  oauthCompletionCredential,
} from "../../features/native/server";
import {
  connectionMethodAllowed,
  type CredentialImportMethod,
  type AccountProfileView,
} from "../../../provider-catalog/public";
import * as c from "@agent-teams/account-gateway/contracts";
import {
  createConsumerControlClient,
  type ConsumerControlConfig,
  secretSubmission,
} from "@agent-teams/account-gateway/http";
import {
  ProviderAccountError,
  type PersonalAccountOperationStore,
  type PersonalOperationResult,
} from "@reviewrouter/features-provider-accounts";
import {
  connectPersonalAccount,
  readPersonalAccountOperation,
  attachPersonalAccount,
  snapshotPersonalIntent,
  personalOperationId,
  personalIntentDigest,
  type PersonalAccountIntent,
} from "@reviewrouter/features-provider-accounts/synchronization";
import { z } from "zod";
import type {
  AccountOAuthBeginView,
  AccountOAuthCompletion,
} from "../../application/account-views";
import { connectionProfiles } from "./account-connection-catalog";
import { operationCompletion } from "../../application/operation-completion";
import {
  uuid,
  mirrorRevision,
  claudeOAuthProfileId,
  personalConnectIntentSchema,
} from "./account-gateway-operation-schema";
import { hash } from "./account-gateway-operation-identity";
import { Denied } from "./account-gateway-operation-failure";
import { accountGatewayUserOwnerRef } from "./account-gateway-accounts";

/** Disabled internal composition/test seam. No public action/API calls this factory. */
export function createDisabledPersonalAccountsAdapter(input: {
  authorizeUser(): Promise<string>;
  store: PersonalAccountOperationStore;
  control: ConsumerControlConfig;
  profiles: ReadonlyMap<string, "api-key-create" | "oauth-begin">;
  connectionProfiles?: readonly Pick<
    AccountProfileView,
    | "id"
    | "label"
    | "connection"
    | "oauthMethods"
    | "authKind"
    | "availability"
    | "canReconnect"
  >[];
}) {
  const client = createConsumerControlClient(input.control);
  const profiles = new Map(input.profiles);
  for (const [profileId, ingress] of profiles) {
    c.reference.parse(profileId);
    z.enum(["api-key-create", "oauth-begin"]).parse(ingress);
  }
  const gateway = {
    async get(actorUserId: string, accountRef: string, profileId: string) {
      const account = await client.get(accountRef);
      if (
        account.accountRef !== accountRef ||
        account.ownerRef !== accountGatewayUserOwnerRef(actorUserId) ||
        account.profileId !== profileId ||
        !profiles.has(profileId)
      )
        throw new ProviderAccountError("connection_unavailable");
      return account;
    },
    async operation(operationId: string) {
      const operation = await client.operation(operationId);
      return {
        operationId: operation.operationRef,
        state: operation.state,
        ...(operation.state === "applied" &&
        operation.result?.kind === "account"
          ? {
              result: {
                accountRef: operation.result.accountRef,
                metadataRevision: operation.result.metadataRevision,
                authorizationEpoch: operation.result.authorizationEpoch,
              },
            }
          : {}),
      };
    },
  };
  const dependenciesFor = (actorUserId: string) => ({
    store: input.store,
    gateway,
    async authorizeOwner(expectedActor: string) {
      if (
        expectedActor !== actorUserId ||
        (await input.authorizeUser()) !== actorUserId
      )
        throw new ProviderAccountError("connection_unavailable");
    },
  });
  const completionFor = (result: PersonalOperationResult) => {
    if (
      result.intent.action !== "connect" ||
      result.intent.ingress !== "oauth-begin" ||
      !input.connectionProfiles
    )
      return {};
    const profileId = result.intent.profileId;
    const profile = input.connectionProfiles.find(
      (row) => row.id === profileId,
    );
    return {
      completion: operationCompletion(
        profile ?? { id: profileId, label: profileId },
      ),
    };
  };
  const view = (result: PersonalOperationResult) => ({
    operationId: result.id,
    phase: result.phase,
    sourceId: result.source?.id ?? null,
    bindingId: result.binding?.id ?? null,
    available: result.available,
    ...completionFor(result),
    ...(result.intent.action === "connect" &&
    result.intent.method === "device_code"
      ? { oauthMethod: "device_code" as const }
      : {}),
    state:
      result.intent.action === "connect"
        ? (result.source?.state ?? "pending")
        : (result.binding?.state ?? "revoked"),
  });
  const selection = z.strictObject({
    nonce: uuid,
    sourceId: c.reference,
    targetWorkspaceId: c.reference,
    expectedSourceMetadataRevision: mirrorRevision,
    expectedGatewayRevision: c.revision.refine((v) => v > 0),
  });
  async function finishOAuth(
    rawNonce: string,
    completion?: AccountOAuthCompletion,
  ) {
    try {
      const safe = completion
        ? snapshotOAuthCompletion(completion)
        : { nonce: uuid.parse(rawNonce) };
      const actorUserId = await input.authorizeUser();
      const original = await input.store.readOperation(actorUserId, safe.nonce);
      if (original.intent.action !== "connect") throw new Denied();
      const savedIntent = original.intent;
      const originalProfile = input.connectionProfiles?.find(
        (profile) => profile.id === savedIntent.profileId,
      ) ?? { id: savedIntent.profileId, label: savedIntent.profileId };
      if (
        original.id !== personalOperationId(actorUserId, safe.nonce) ||
        savedIntent.actorUserId !== actorUserId ||
        savedIntent.clientOperationId !== safe.nonce ||
        savedIntent.ingress !== "oauth-begin" ||
        profiles.get(savedIntent.profileId) !== "oauth-begin" ||
        (completion && !oauthCompletionMatchesProfile(originalProfile, safe)) ||
        (completion
          ? savedIntent.method === "device_code"
          : savedIntent.method !== "device_code")
      )
        throw new Denied();
      async function reauthorize() {
        if ((await input.authorizeUser()) !== actorUserId) throw new Denied();
        // The store also checks the live original personal ownership scope.
        const live = await input.store.readOperation(actorUserId, safe.nonce);
        if (
          live.id !== original.id ||
          personalIntentDigest(live.intent) !==
            personalIntentDigest(original.intent) ||
          (await input.authorizeUser()) !== actorUserId
        )
          throw new Denied();
      }
      async function checked<T>(call: () => Promise<T>): Promise<T> {
        await reauthorize();
        const result = await call();
        await reauthorize();
        return result;
      }
      await reauthorize();
      if (["reserved", "applied", "rejected"].includes(original.phase))
        return view(original);
      const request = {
        operationId: original.id,
        ownerRef: accountGatewayUserOwnerRef(actorUserId),
      };
      const receipt = await checked(() => client.operation(original.id));
      if (
        receipt.operationRef !== original.id ||
        (completion && receipt.oauthMethod === "device_code")
      )
        throw new Denied();
      if (receipt.state === "pending") {
        if (completion)
          await checked(() =>
            client.completeOAuth(
              secretSubmission.oauthComplete.parse({
                ...request,
                ...oauthCompletionCredential(
                  safe as ReturnType<typeof snapshotOAuthCompletion>,
                ),
              }),
            ),
          );
        else {
          if (receipt.oauthMethod !== "device_code") throw new Denied();
          await checked(() => client.pollDeviceOAuth(request));
        }
      }
      return view(
        await checked(() =>
          readPersonalAccountOperation(
            actorUserId,
            safe.nonce,
            dependenciesFor(actorUserId),
          ),
        ),
      );
    } catch {
      // No callback, SDK diagnostic or transport error escapes this seam.
      throw new ProviderAccountError("connection_unavailable");
    }
  }
  return {
    async list(raw: { limit?: number; afterSourceId?: string } = {}) {
      const page = z
        .strictObject({
          limit: z.number().int().min(1).max(100).default(25),
          afterSourceId: c.reference.optional(),
        })
        .parse(raw);
      const actorUserId = await input.authorizeUser();
      const rows = await input.store.listOwnedSources({
        actorUserId,
        limit: page.limit + 1,
        ...(page.afterSourceId === undefined
          ? {}
          : { afterSourceId: page.afterSourceId }),
      });
      if ((await input.authorizeUser()) !== actorUserId)
        throw new ProviderAccountError("connection_unavailable");
      const sources = rows.slice(0, page.limit).map((source) => ({
        sourceId: source.id,
        label: source.displayName,
        profileId: source.profileRef,
        state: source.state,
        metadataRevision: source.metadataRevision,
        sourceOperationPending: source.sourceOperationPending,
      }));
      return {
        sources,
        nextCursor:
          rows.length > page.limit ? (sources.at(-1)?.sourceId ?? null) : null,
      };
    },
    async revoke(
      raw: z.input<typeof selection> & {
        bindingId: string;
        expectedBindingRevision: number;
      },
    ) {
      const safe = selection
        .extend({
          bindingId: c.reference,
          expectedBindingRevision: mirrorRevision,
        })
        .parse(raw);
      const actorUserId = await input.authorizeUser();
      // This seam is source-owner only, regardless of an actor's local admin
      // rights. Local denial must work without a Gateway read or target role.
      await input.store.findOwnedSource(actorUserId, safe.sourceId);
      const personalWorkspaceId =
        await input.store.resolvePersonalWorkspace(actorUserId);
      if ((await input.authorizeUser()) !== actorUserId)
        throw new ProviderAccountError("connection_unavailable");
      const result = await input.store.revoke({
        ...safe,
        action: "revoke",
        actorUserId,
        personalWorkspaceId,
        clientOperationId: safe.nonce,
      });
      if ((await input.authorizeUser()) !== actorUserId)
        throw new ProviderAccountError("connection_unavailable");
      const binding = result.binding;
      const acknowledged =
        binding?.state === "revoked" &&
        binding.pendingFence === null &&
        binding.fenceAck?.operationId === result.id &&
        binding.fenceAck.policyRevision === binding.policyRevision;
      return {
        operation: view(result),
        remoteFenceDelivery: acknowledged ? "remote_applied" : "remote_pending",
      };
    },
    async connect(
      raw: {
        nonce: string;
        profileId: string;
        label: string;
        method?: "device_code" | "browser";
        credentialImportMethod?: CredentialImportMethod;
      },
      credential?: string,
    ) {
      const safe = personalConnectIntentSchema.parse(raw);
      if (safe.credentialImportMethod && safe.method)
        throw new ProviderAccountError("invalid_input");
      const submitted =
        credential !== undefined
          ? snapshotAccountCredential(safe.credentialImportMethod, credential)
          : undefined;
      // Personal enrollment is a separate entry point from workspace OAuth.
      if (safe.profileId === claudeOAuthProfileId)
        throw new ProviderAccountError("invalid_input");
      const actorUserId = await input.authorizeUser();
      const configuredIngress = profiles.get(safe.profileId);
      const ingress = safe.credentialImportMethod
        ? "credential-import"
        : configuredIngress;
      if (!ingress || !configuredIngress)
        throw new ProviderAccountError("invalid_input");
      const selectedProfile: Pick<
        AccountProfileView,
        | "id"
        | "authKind"
        | "connection"
        | "oauthMethods"
        | "availability"
        | "canReconnect"
      > = {
        id: safe.profileId,
        authKind: configuredIngress === "api-key-create" ? "api_key" : "oauth",
        ...input.connectionProfiles?.find(
          (profile) => profile.id === safe.profileId,
        ),
      };
      if (
        (ingress === "oauth-begin") !== (submitted === undefined) ||
        !connectionMethodAllowed(
          selectedProfile,
          "create",
          safe.credentialImportMethod
            ? "credential_import"
            : ingress === "api-key-create"
              ? "api_key"
              : (safe.method ?? selectedProfile.oauthMethods?.[0] ?? "browser"),
          safe.credentialImportMethod,
        )
      )
        throw new ProviderAccountError("invalid_input");
      const completionKind = operationCompletion(
        input.connectionProfiles?.find((p) => p.id === safe.profileId) ?? {
          id: safe.profileId,
          label: safe.profileId,
        },
      ).inputKind;
      const configuredMethods = input.connectionProfiles?.find(
        (p) => p.id === safe.profileId,
      )?.oauthMethods;
      if (
        ingress === "oauth-begin" &&
        configuredMethods &&
        !configuredMethods.includes(safe.method ?? configuredMethods[0]!)
      )
        throw new ProviderAccountError("invalid_input");
      if (
        ingress === "oauth-begin" &&
        completionKind === "authorization_code" &&
        safe.method === "device_code"
      )
        throw new ProviderAccountError("invalid_input");
      const personalWorkspaceId =
        await input.store.resolvePersonalWorkspace(actorUserId);
      const intent = snapshotPersonalIntent({
        action: "connect",
        actorUserId,
        personalWorkspaceId,
        clientOperationId: safe.nonce,
        proposedSourceId: `rrps_${hash(JSON.stringify([actorUserId, safe.nonce]))}`,
        profileId: safe.profileId,
        displayName: safe.label,
        ingress,
        ...(safe.credentialImportMethod
          ? { credentialImportMethod: safe.credentialImportMethod }
          : {}),
        ...(ingress === "oauth-begin" && safe.profileId === claudeOAuthProfileId
          ? { method: "browser" as const }
          : safe.method
            ? { method: safe.method }
            : {}),
      }) as PersonalAccountIntent & { action: "connect" };
      let authorizationURL: string | undefined;
      let deviceAuthorization: AccountOAuthBeginView["deviceAuthorization"];
      const result = await connectPersonalAccount(
        intent,
        dependenciesFor(actorUserId),
        async () => {
          // Only the committed CAS winner reaches this closure once.
          const original = {
            operationId: personalOperationId(actorUserId, safe.nonce),
            ownerRef: accountGatewayUserOwnerRef(actorUserId),
            profileId: intent.profileId,
            displayName: intent.displayName,
          };
          if (intent.ingress !== "oauth-begin")
            await client.connect({
              ...original,
              credential: submitted!,
            });
          else {
            const fresh = await client.beginOAuth({
              ...original,
              ...(intent.method ? { method: intent.method } : {}),
            });
            authorizationURL = fresh.authorizationURL;
            deviceAuthorization = fresh.deviceAuthorization;
          }
        },
      );
      if ((await input.authorizeUser()) !== actorUserId)
        throw new ProviderAccountError("connection_unavailable");
      return {
        operation: view(result),
        ...(authorizationURL !== undefined ? { authorizationURL } : {}),
        ...(deviceAuthorization !== undefined ? { deviceAuthorization } : {}),
      };
    },
    async operation(nonce: string) {
      const clientOperationId = uuid.parse(nonce);
      const actorUserId = await input.authorizeUser();
      return view(
        await readPersonalAccountOperation(
          actorUserId,
          clientOperationId,
          dependenciesFor(actorUserId),
        ),
      );
    },
    async completeOAuth(raw: AccountOAuthCompletion) {
      return finishOAuth("", raw);
    },
    async pollOAuth(rawNonce: string) {
      return finishOAuth(rawNonce);
    },
    async attach(
      raw: z.input<typeof selection> & {
        predecessorBindingId: string | null;
        expectedPredecessorRevision: number | null;
      },
    ) {
      const safe = selection
        .extend({
          predecessorBindingId: c.reference.nullable(),
          expectedPredecessorRevision: mirrorRevision.nullable(),
        })
        .parse(raw);
      const actorUserId = await input.authorizeUser();
      const personalWorkspaceId =
        await input.store.resolvePersonalWorkspace(actorUserId);
      return view(
        await attachPersonalAccount(
          {
            ...safe,
            action: "attach",
            actorUserId,
            personalWorkspaceId,
            clientOperationId: safe.nonce,
          },
          dependenciesFor(actorUserId),
        ),
      );
    },
  };
}
