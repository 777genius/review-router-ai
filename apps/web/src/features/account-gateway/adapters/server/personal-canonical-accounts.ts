import {
  personalCanonicalNonce as nonce,
  type PersonalAccountDependencies as Dependencies,
} from "./personal-account-adapter-contract";
import {
  snapshotAccountCredential,
  snapshotOAuthCompletion,
  snapshotNativeConnectionRequest,
} from "../../features/native/server";
import { createPersonalNativeConnections } from "./personal-native-connections";
import { readPersonalAccountInventory } from "./personal-account-inventory";
import { snapshotNativeConnectionInputs } from "../../../provider-catalog/public";
import type * as c from "@agent-teams/account-gateway/contracts";
import { z } from "zod";
import { ProviderAccountError } from "@reviewrouter/features-provider-accounts";
import type {
  AccountIntent,
  AccountOAuthIntent,
  AccountOAuthReconnectIntent,
  AccountOAuthCompletion,
  AccountsPage,
  AccountsResult,
} from "../../application/account-views";
import type { AccountNativeConnectionIntent } from "../../features/native/public";
import {
  Denied,
  existing,
  fresh,
  unknown,
} from "./personal-canonical-operation-model";
import {
  createPersonalCanonicalSession,
  type PersonalCanonicalSession as Session,
} from "./personal-canonical-session";
import { createPersonalCanonicalMutations } from "./personal-canonical-mutations";

/** Disabled composition only. Display context never supplies identity or permissions. */
export function createPersonalCanonicalAccounts(input: Dependencies) {
  const nativeConnections = createPersonalNativeConnections(input);
  const { approved, session } = createPersonalCanonicalSession(input);
  const { mutation, completeCanonicalOAuth, connect, projectConnectResult } =
    createPersonalCanonicalMutations(input, approved);
  async function safe<T>(
    work: (scope: Session, retain: () => void) => Promise<T>,
    uncertain?: () => T,
    diagnoseInventory = false,
  ): Promise<AccountsResult<T>> {
    let retained = false;
    let stage: "session" | "inventory" | "reauthorize" = "session";
    try {
      const scope = await session();
      stage = "inventory";
      const result = await work(scope, () => {
        retained = true;
      });
      stage = "reauthorize";
      await scope.authorize();
      return { status: "ok", value: result };
    } catch (error) {
      // Once an operation may be committed/entered, preserve only its caller's
      // nonce. A lost session must not reflect owner data or discard readback.
      if (
        error instanceof ProviderAccountError &&
        ["operation_conflict", "revision_conflict"].includes(error.code)
      )
        return { status: "conflict" };
      if (
        error instanceof z.ZodError ||
        (error instanceof ProviderAccountError &&
          error.code === "invalid_input")
      )
        return { status: "invalid" };
      if (retained && uncertain) return { status: "ok", value: uncertain() };
      if (diagnoseInventory && !(error instanceof Denied))
        console.warn("personal_account_inventory_unavailable", { stage });
      return { status: error instanceof Denied ? "denied" : "unavailable" };
    }
  }
  return {
    async listGatewayAccounts(
      _context: string,
      cursor: string | null,
    ): Promise<AccountsResult<AccountsPage>> {
      return safe(
        (scope) =>
          readPersonalAccountInventory(
            input,
            scope,
            cursor,
            (error) => error instanceof Denied,
          ),
        undefined,
        true,
      );
    },
    async mutateGatewayAccount(_context: string, raw: AccountIntent) {
      let request: z.infer<typeof existing>;
      try {
        request = existing.parse(raw);
        if (request.kind === "reconnect") return { status: "invalid" as const };
      } catch {
        return { status: "invalid" as const };
      }
      return safe(
        (scope, retain) => mutation(scope, request, undefined, retain),
        () => unknown(request.nonce),
      );
    },
    async submitGatewayApiKey(
      _context: string,
      raw: AccountIntent,
      key: string,
    ) {
      const credential = key;
      let request: z.infer<typeof fresh> | z.infer<typeof existing>;
      try {
        request =
          raw.kind === "connect"
            ? fresh.parse({
                nonce: raw.nonce,
                profileId: raw.profileId,
                ...(raw.label !== undefined ? { label: raw.label } : {}),
                ...(raw.baseURL !== undefined ? { baseURL: raw.baseURL } : {}),
                ...(raw.credentialImportMethod !== undefined
                  ? { credentialImportMethod: raw.credentialImportMethod }
                  : {}),
              })
            : existing.parse(raw);
        if ("kind" in request && request.kind !== "reconnect")
          return { status: "invalid" as const };
        snapshotAccountCredential(request.credentialImportMethod, credential);
      } catch {
        return { status: "invalid" as const };
      }
      return safe(
        async (scope, retain) =>
          "kind" in request
            ? mutation(scope, request, credential, retain)
            : projectConnectResult(
                scope,
                request.nonce,
                (await connect(scope, request, credential, retain)).operation,
              ),
        () => unknown(request.nonce),
      );
    },
    async readGatewayOperation(_context: string, raw: string) {
      let value: string;
      try {
        value = nonce.parse(raw);
      } catch {
        return { status: "invalid" as const };
      }
      return safe(async (scope) => {
        const operation = await scope.checked(() =>
          input.store.readOperation(scope.actor, value),
        );
        if (
          (operation.intent.action === "connect" ||
            operation.intent.action === "reconnect") &&
          operation.intent.nativeConnection
        )
          return nativeConnections.read(scope, value);
        if (["rename", "reconnect", "retire"].includes(operation.intent.action))
          return scope.view(await scope.readCanonical(value));
        if (operation.intent.action !== "connect") throw new Denied();
        const result = await scope.personal.operation(value);
        return projectConnectResult(scope, value, result);
      });
    },
    async beginGatewayNativeConnection(
      _context: string,
      raw: AccountNativeConnectionIntent,
      values: Record<string, string>,
    ) {
      let request: AccountNativeConnectionIntent;
      let inputFields: Record<string, string>;
      try {
        request = snapshotNativeConnectionRequest(raw);
        nonce.parse(request.nonce);
        inputFields = snapshotNativeConnectionInputs(values);
      } catch {
        return { status: "invalid" as const };
      }
      return safe(
        (scope, retain) =>
          nativeConnections.begin(scope, request, inputFields, retain),
        () => ({ operation: unknown(request.nonce) }),
      );
    },
    async continueGatewayNativeConnection(
      _context: string,
      raw: string,
      values?: Record<string, string>,
    ) {
      let value: string;
      let inputFields: Record<string, string> | undefined;
      try {
        value = nonce.parse(raw);
        inputFields =
          values === undefined
            ? undefined
            : snapshotNativeConnectionInputs(values);
      } catch {
        return { status: "invalid" as const };
      }
      return safe(
        (scope, retain) =>
          nativeConnections.continue(scope, value, inputFields, retain),
        () => unknown(value),
      );
    },
    async beginGatewayOAuth(
      _context: string,
      raw: AccountOAuthIntent | AccountOAuthReconnectIntent,
    ) {
      let request: z.infer<typeof fresh> | z.infer<typeof existing>;
      try {
        if ("connectionId" in raw) {
          if (raw.method !== undefined && raw.method !== "browser")
            return { status: "invalid" as const };
          const reconnect = { ...raw };
          delete reconnect.method;
          request = existing.parse({ ...reconnect, kind: "reconnect" });
        } else request = fresh.parse(raw);
      } catch {
        return { status: "invalid" as const };
      }
      return safe(
        async (scope, retain) => {
          if ("kind" in request) {
            let handoff: c.OAuthBeginResponse | undefined;
            const operation = await mutation(
              scope,
              request,
              undefined,
              retain,
              (value) => {
                handoff = value;
              },
            );
            return {
              operation,
              ...(handoff?.authorizationURL
                ? { authorizationURL: handoff.authorizationURL }
                : {}),
            };
          }
          const result = await connect(scope, request, undefined, retain);
          return {
            operation: await projectConnectResult(
              scope,
              request.nonce,
              result.operation,
            ),
            ...(result.authorizationURL !== undefined
              ? { authorizationURL: result.authorizationURL }
              : {}),
            ...(result.deviceAuthorization !== undefined
              ? { deviceAuthorization: result.deviceAuthorization }
              : {}),
          };
        },
        () => ({ operation: unknown(request.nonce) }),
      );
    },
    async completeGatewayOAuth(_context: string, raw: AccountOAuthCompletion) {
      let request: ReturnType<typeof snapshotOAuthCompletion>;
      try {
        request = snapshotOAuthCompletion(raw);
      } catch {
        return { status: "invalid" as const };
      }
      return safe(
        async (scope, retain) => {
          // The shared journal owns the action discriminator. The canonical
          // reader deliberately rejects connect rows rather than returning absence.
          const original = await scope.checked(() =>
            input.store.readOperation(scope.actor, request.nonce),
          );
          if (original.intent.action === "reconnect")
            return completeCanonicalOAuth(scope, request, retain);
          if (original.intent.action !== "connect") throw new Denied();
          retain();
          const result = await scope.personal.completeOAuth(request);
          return projectConnectResult(scope, request.nonce, result);
        },
        () => unknown(request.nonce),
      );
    },
    async pollGatewayOAuth(_context: string, rawNonce: string) {
      let value: string;
      try {
        value = nonce.parse(rawNonce);
      } catch {
        return { status: "invalid" as const };
      }
      return safe(
        async (scope, retain) => {
          retain();
          const result = await scope.personal.pollOAuth(value);
          return projectConnectResult(scope, value, result);
        },
        () => unknown(value),
      );
    },
  };
}
