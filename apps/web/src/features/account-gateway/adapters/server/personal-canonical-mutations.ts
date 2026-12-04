import type * as c from "@agent-teams/account-gateway/contracts";
import { secretSubmission } from "@agent-teams/account-gateway/http";
import { z } from "zod";
import {
  ProviderAccountError,
  type PersonalAccountOperationStore,
} from "@reviewrouter/features-provider-accounts";
import {
  beginPersonalCanonicalOperation,
  submitPersonalCanonicalOperation,
  type PersonalCanonicalReceipt,
} from "@reviewrouter/features-provider-accounts/synchronization";
import {
  snapshotAccountCredential,
  type snapshotOAuthCompletion,
  oauthCompletionMatchesProfile,
} from "../../features/native/server";
import { connectionMethodAllowed } from "../../../provider-catalog/public";
import {
  canonicalMimoBaseURL,
  suggestedAccountLabel,
} from "../../application/connection-options";
import { operationCompletion } from "../../application/operation-completion";
import type { AccountOperationView } from "../../application/account-views";
import { accountGatewayUserOwnerRef } from "./account-gateway-accounts";
import type {
  PersonalAccountDependencies as Dependencies,
  PersonalAdapter,
  QualifiedProfile,
} from "./personal-account-adapter-contract";
import {
  Denied,
  type existing,
  type fresh,
  operationState,
} from "./personal-canonical-operation-model";
import type {
  createPersonalCanonicalSession,
  PersonalCanonicalSession as Session,
} from "./personal-canonical-session";

/** Owner-scoped canonical mutation and connect operations. */
export function createPersonalCanonicalMutations(
  input: Dependencies,
  approved: ReturnType<typeof createPersonalCanonicalSession>["approved"],
) {
  async function mutation(
    scope: Session,
    request: z.infer<typeof existing>,
    credential: string | undefined,
    retain: () => void,
    oauthHandoff?: (value: c.OAuthBeginResponse) => void,
  ) {
    const action = request.kind === "disable" ? "retire" : request.kind;
    let currentCatalogue: Promise<QualifiedProfile[]> | undefined;
    const profileForMutation = async (id: string | null) =>
      action === "reconnect" && input.catalogue
        ? (await (currentCatalogue ??= scope.catalogue())).find(
            (profile) => profile.id === id,
          )
        : scope.profileFor(id);
    if (
      (request.credentialImportMethod !== undefined &&
        (action !== "reconnect" || oauthHandoff)) ||
      (action === "rename") !== (request.label !== undefined)
    )
      throw new z.ZodError([]);
    let original: PersonalCanonicalReceipt | undefined;
    try {
      original = await scope.checked(() =>
        input.canonical.read(scope.actor, request.nonce),
      );
    } catch (error) {
      if (
        !(error instanceof ProviderAccountError) ||
        error.code !== "not_found"
      )
        throw error;
    }
    if (original) {
      if (
        original.intent.action !== action ||
        original.intent.sourceId !== request.connectionId ||
        (original.intent.action === "reconnect" &&
          original.intent.credentialImportMethod !==
            request.credentialImportMethod) ||
        original.intent.expectedSourceMetadataRevision !==
          request.mirrorRevision ||
        (action === "rename" &&
          (original.intent.action !== "rename" ||
            original.intent.displayName !== request.label)) ||
        (request.profileId !== undefined &&
          request.profileId !== original.source.profileRef)
      )
        throw new ProviderAccountError("operation_conflict");
    } else {
      if (
        oauthHandoff &&
        !input.catalogue &&
        !approved.some(
          (profile) => profile.authKind === "oauth" && profile.canReconnect,
        )
      )
        throw new ProviderAccountError("invalid_input");
      const source = await scope.checked(() =>
        input.store.findOwnedSource(scope.actor, request.connectionId),
      );
      if (source.metadataRevision !== request.mirrorRevision)
        throw new ProviderAccountError("revision_conflict");
      const account = await scope.get(source);
      const profile = await profileForMutation(source.profileRef);
      if (
        action === "reconnect" &&
        profile?.availability === "deployment_configuration_required"
      )
        throw new Denied();
      if (oauthHandoff && profile?.authKind !== "oauth") throw new Denied();
      if (
        request.profileId !== undefined &&
        request.profileId !== source.profileRef
      )
        throw new ProviderAccountError("operation_conflict");
      if (
        action === "reconnect" &&
        (!profile ||
          !connectionMethodAllowed(
            profile,
            "reconnect",
            request.credentialImportMethod
              ? "credential_import"
              : oauthHandoff
                ? "browser"
                : "api_key",
            request.credentialImportMethod,
          ))
      )
        throw new Denied();
      const personalWorkspaceId = await scope.checked(() =>
        input.store.resolvePersonalWorkspace(scope.actor),
      );
      retain();
      original = await beginPersonalCanonicalOperation(
        {
          actorUserId: scope.actor,
          clientOperationId: request.nonce,
          personalWorkspaceId,
          sourceId: source.id,
          expectedSourceMetadataRevision: request.mirrorRevision,
          expectedGatewayRevision: account.metadataRevision,
          expectedAuthorizationEpoch: account.authorizationEpoch,
          ...(action === "rename"
            ? { action, displayName: request.label! }
            : action === "reconnect"
              ? {
                  action,
                  ...(request.credentialImportMethod
                    ? { credentialImportMethod: request.credentialImportMethod }
                    : {}),
                }
              : { action }),
        },
        scope.deps,
      );
    }
    retain();
    if (
      ["submitted", "unknown", "applied", "rejected"].includes(original.phase)
    )
      return scope.view(await scope.readCanonical(request.nonce));
    const currentProfile = await profileForMutation(original.source.profileRef);
    if (
      action === "reconnect" &&
      currentProfile?.availability === "deployment_configuration_required"
    )
      throw new Denied();
    if (
      action === "reconnect" &&
      (!currentProfile ||
        !connectionMethodAllowed(
          currentProfile,
          "reconnect",
          request.credentialImportMethod
            ? "credential_import"
            : oauthHandoff
              ? "browser"
              : "api_key",
          request.credentialImportMethod,
        ))
    )
      throw new Denied();
    if (original.phase === "fencing" || original.phase === "ready") {
      try {
        await scope.checked(() =>
          input.deliverFences(scope.actor, request.nonce),
        );
      } catch {
        await scope.authorize();
        return scope.view(original, currentProfile);
      }
      await scope.checked(() =>
        input.canonical.ready(scope.actor, request.nonce),
      );
    }
    if (action === "reconnect" && credential === undefined && !oauthHandoff)
      return scope.view(
        await scope.readCanonical(request.nonce),
        currentProfile,
      );
    const result = await submitPersonalCanonicalOperation(
      scope.actor,
      request.nonce,
      scope.deps,
      async (command) => {
        const revision = {
          operationId: command.operationId,
          expectedMetadataRevision: command.expectedMetadataRevision,
        };
        if (command.action === "rename")
          await input.control.rename(command.accountRef, {
            ...revision,
            displayName: command.displayName!,
          });
        else if (command.action === "reconnect") {
          if (oauthHandoff) {
            if (!input.control.beginOAuthReconnect) throw new Denied();
            oauthHandoff(
              await input.control.beginOAuthReconnect(command.accountRef, {
                ...revision,
                method: "browser",
              }),
            );
          } else
            await input.control.reconnect(command.accountRef, {
              ...revision,
              credential: snapshotAccountCredential(
                request.credentialImportMethod,
                credential!,
              ),
            });
        } else await input.control.disable(command.accountRef, revision);
      },
    );
    return scope.view(result, currentProfile);
  }
  async function completeCanonicalOAuth(
    scope: Session,
    request: ReturnType<typeof snapshotOAuthCompletion>,
    retain: () => void,
  ) {
    const original = await scope.checked(() =>
      input.canonical.read(scope.actor, request.nonce),
    );
    const profile = scope.profileFor(original.source.profileRef);
    if (
      original.intent.action !== "reconnect" ||
      original.intent.credentialImportMethod !== undefined ||
      profile?.authKind !== "oauth" ||
      !input.control.completeOAuth
    )
      throw new Denied();
    if (
      operationCompletion(profile).inputKind !== "none" &&
      !oauthCompletionMatchesProfile(profile, request)
    )
      throw new Denied();
    if (["submitted", "unknown"].includes(original.phase)) {
      const operation = await scope.checked(() =>
        input.control.operation(original.id),
      );
      if (
        operation.operationRef !== original.id ||
        operation.oauthMethod === "device_code"
      )
        throw new Denied();
      if (operation.state === "pending") {
        // This continues the original, owner-bound browser operation. Native
        // validates its saved flow; current discovery is not a recovery gate.
        retain();
        await scope.checked(() =>
          input.control.completeOAuth!(
            secretSubmission.oauthComplete.parse({
              operationId: original.id,
              ownerRef: accountGatewayUserOwnerRef(scope.actor),
              ...("callbackURL" in request
                ? { callbackURL: request.callbackURL }
                : { authorizationCode: request.authorizationCode }),
            }),
          ),
        );
      }
    }
    return scope.view(await scope.readCanonical(request.nonce), profile);
  }
  async function connect(
    scope: Session,
    request: z.infer<typeof fresh>,
    credential: string | undefined,
    retain: () => void,
  ) {
    // A committed nonce is recoverable even when live profile discovery fails.
    // Check its immutable intent before any fresh enrollment prerequisite.
    let original:
      | Awaited<ReturnType<PersonalAccountOperationStore["readOperation"]>>
      | undefined;
    try {
      original = await scope.checked(() =>
        input.store.readOperation(scope.actor, request.nonce),
      );
    } catch (error) {
      if (
        !(error instanceof ProviderAccountError) ||
        error.code !== "not_found"
      )
        throw error;
    }
    if (original) {
      const intent = original.intent;
      if (
        intent.action !== "connect" ||
        intent.profileId !== request.profileId ||
        (request.label !== undefined && intent.displayName !== request.label) ||
        intent.ingress !==
          (request.credentialImportMethod
            ? "credential-import"
            : credential === undefined
              ? "oauth-begin"
              : "api-key-create") ||
        intent.credentialImportMethod !== request.credentialImportMethod ||
        (request.method !== undefined &&
          (intent.method ?? "browser") !== request.method)
      )
        throw new ProviderAccountError("operation_conflict");
      if (
        request.baseURL !== undefined &&
        !canonicalMimoBaseURL(request.baseURL)
      )
        throw new z.ZodError([]);
      retain();
      if (original.phase !== "reserved")
        return { operation: await scope.personal.operation(request.nonce) };
      // A positively unentered reservation may still use C2's single claim.
      // Preserve its original default label if configuration copy has changed.
      request = {
        ...request,
        label: intent.displayName,
        ...(intent.method ? { method: intent.method } : {}),
        ...(intent.credentialImportMethod
          ? { credentialImportMethod: intent.credentialImportMethod }
          : {}),
      };
    }
    const profile = (await scope.catalogue()).find(
      (profile) => profile.id === request.profileId,
    );
    if (
      !profile ||
      profile.availability === "deployment_configuration_required" ||
      // Fresh trial enrollment needs the qualified upstream capability.
      // Keep this identity in ingress for existing-account lifecycle/reconnect.
      (profile.id === "nvidia-build-chat-apikey-v1" &&
        (profile.provider !== "nvidia" ||
          profile.availability !== "enabled" ||
          profile.connection?.provider !== "nvidia")) ||
      !connectionMethodAllowed(
        profile,
        "create",
        request.credentialImportMethod
          ? "credential_import"
          : credential !== undefined
            ? "api_key"
            : (request.method ?? profile.oauthMethods?.[0] ?? "browser"),
        request.credentialImportMethod,
      )
    )
      throw new Denied();
    if (
      credential === undefined &&
      profile.oauthMethods &&
      !profile.oauthMethods.includes(request.method ?? profile.oauthMethods[0]!)
    )
      throw new Denied();
    if (request.baseURL !== undefined) {
      const baseURL = canonicalMimoBaseURL(request.baseURL);
      if (!baseURL || baseURL !== profile.dedicatedBaseURL)
        throw new z.ZodError([]);
    }
    const method = request.method ?? profile.oauthMethods?.[0];
    retain();
    return scope.personalFor(profile).connect(
      {
        nonce: request.nonce,
        profileId: profile.id,
        label: request.label ?? suggestedAccountLabel(profile.label),
        ...(request.credentialImportMethod
          ? { credentialImportMethod: request.credentialImportMethod }
          : {}),
        ...(profile.authKind === "oauth" &&
        !request.credentialImportMethod &&
        method !== undefined
          ? { method }
          : {}),
      },
      credential,
    );
  }
  async function projectConnectResult(
    scope: Session,
    value: string,
    result: Awaited<ReturnType<PersonalAdapter["operation"]>>,
  ): Promise<AccountOperationView> {
    const receipt: AccountOperationView = {
      nonce: value,
      ...(result.completion ? { completion: result.completion } : {}),
      state: operationState(result.phase),
      ...(result.oauthMethod ? { oauthMethod: result.oauthMethod } : {}),
      cleanup: "unresolved",
    };
    const sourceId = result.sourceId;
    if (result.phase !== "applied" || !sourceId) return receipt;
    try {
      const source = await scope.checked(() =>
        input.store.findOwnedSource(scope.actor, sourceId),
      );
      if (source.id !== sourceId) throw new Denied();
      const account = await scope.project(source);
      await scope.authorize();
      const displayed = input.metadata
        ? (await input.metadata.page([account]))[0]!
        : account;
      return { ...receipt, account: displayed };
    } catch (error) {
      // Optional identity metadata cannot undo an already applied operation.
      // A current owner/session denial must still escape without reflecting it.
      await scope.authorize();
      if (
        error instanceof Denied ||
        (error instanceof ProviderAccountError &&
          error.code === "workspace_forbidden")
      )
        throw error;
      return receipt;
    }
  }
  return { mutation, completeCanonicalOAuth, connect, projectConnectResult };
}
