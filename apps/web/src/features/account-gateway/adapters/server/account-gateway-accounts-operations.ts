import {
  snapshotAccountCredential,
  snapshotOAuthCompletion,
  oauthCompletionMatchesProfile,
  oauthCompletionCredential,
  oauthMethodFor,
} from "../../features/native/server";
import {
  connectionMethodAllowed,
  type CredentialImportMethod,
} from "../../../provider-catalog/public";
import * as c from "@agent-teams/account-gateway/contracts";
import {
  GatewayError,
  secretSubmission,
} from "@agent-teams/account-gateway/http";
import type { ProviderAccountConnection } from "@reviewrouter/features-provider-accounts";
import {
  canonicalMimoBaseURL,
  suggestedAccountLabel,
} from "../../application/connection-options";
import type {
  AccountIntent,
  AccountOAuthBeginView,
  AccountOAuthCompletion,
  AccountOAuthIntent,
  AccountOAuthReconnectIntent,
  AccountOperationView,
  AccountsResult,
} from "../../application/account-views";
import {
  uuid,
  codexOAuthProfileId,
  claudeOAuthProfileId,
  oauthBeginIntentSchema,
  intentSchema,
} from "./account-gateway-operation-schema";
import { operationRef } from "./account-gateway-operation-identity";
import { Denied, safeFailure } from "./account-gateway-operation-failure";
import type {
  AccountsAdapterDependencies,
  AccountsScope,
} from "./account-gateway-accounts-scope";

export function createAccountsOperations(
  input: AccountsAdapterDependencies,
  scope: AccountsScope,
  nativeConnections: {
    read(
      context: string,
      rawNonce: string,
    ): Promise<AccountsResult<AccountOperationView>>;
  },
) {
  const { gateway } = input;
  const {
    authorize,
    scoped,
    profiles,
    assertCurrentMirror,
    current,
    projectOperation,
  } = scope;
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
  return { mutate, beginOAuth, completeOAuth, pollOAuth, operation };
}
