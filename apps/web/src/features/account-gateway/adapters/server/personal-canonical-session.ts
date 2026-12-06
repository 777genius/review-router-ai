import * as c from "@agent-teams/account-gateway/contracts";
import {
  assertOpaqueReference,
  type ProviderAccountConnection,
} from "@reviewrouter/features-provider-accounts";
import {
  readPersonalCanonicalOperation,
  type PersonalCanonicalReceipt,
} from "@reviewrouter/features-provider-accounts/synchronization";
import { accountCredentialView } from "../../features/native/server";
import {
  lifecycleProjection,
  type AccountLifecycleRead,
} from "../../features/lifecycle/server";
import { operationCompletion } from "../../application/operation-completion";
import { accountGatewayUserOwnerRef } from "./account-gateway-accounts";
import type {
  PersonalAccountDependencies as Dependencies,
  QualifiedProfile,
  PersonalCanonicalOperationView,
} from "./personal-account-adapter-contract";
import type { AccountInventoryRead } from "./account-inventory-enrichment";
import { Denied, operationState } from "./personal-canonical-operation-model";

/** Build an owner-bound scope; every awaited owner read retains the session fence. */
export function createPersonalCanonicalSession(input: Dependencies) {
  const approved = input.profiles.map((profile) => ({
    id: profile.id,
    label: profile.label,
    ...(profile.availability ? { availability: profile.availability } : {}),
    ...(profile.connection ? { connection: profile.connection } : {}),
    ...(profile.provider ? { provider: profile.provider } : {}),
    authKind: profile.authKind,
    ...(profile.oauthMethods
      ? { oauthMethods: [...profile.oauthMethods] }
      : {}),
    canReconnect:
      profile.canReconnect === true &&
      (profile.authKind === "api_key" || profile.connection !== undefined),
    ...(profile.dedicatedBaseURL
      ? { dedicatedBaseURL: profile.dedicatedBaseURL }
      : {}),
  }));
  async function session() {
    const actor = await input.authorizeUser();
    assertOpaqueReference(actor);
    const authorize = async () => {
      if ((await input.authorizeUser()) !== actor) throw new Denied();
    };
    async function checked<T>(call: () => Promise<T>) {
      await authorize();
      const value = await call();
      await authorize();
      return value;
    }
    const ownerRef = accountGatewayUserOwnerRef(actor);
    // Original operation recovery must survive catalog outages. Protocol/model
    // discovery is needed only by display/fresh enrollment, never nonce lookup.
    async function catalogue(
      read?: AccountInventoryRead,
    ): Promise<QualifiedProfile[]> {
      if (input.catalogue) {
        const current = await checked(() => input.catalogue!(read));
        return current.flatMap((profile) => {
          if (profile.connection?.nativeMethods) return [profile];
          const allowed = approved.find(
            (entry) =>
              entry.id === profile.id && entry.authKind === profile.authKind,
          );
          return allowed ? [{ ...profile, authKind: allowed.authKind }] : [];
        });
      }
      const available = (
        await checked(() =>
          read
            ? read((signal) => input.control.profiles({ signal }))
            : input.control.profiles(),
        )
      ).profiles.map((profile) => c.profile.parse(profile));
      return approved.flatMap((profile) => {
        const wire = available.find(
          (row) =>
            row.profileId === profile.id &&
            row.authKinds.includes(profile.authKind),
        );
        return wire
          ? [
              {
                ...profile,
                protocol: wire.protocol,
                models: profile.connection
                  ? wire.modelIds.filter((model) =>
                      profile.connection!.modelSettings.some(
                        (setting) => setting.modelId === model,
                      ),
                    )
                  : [...wire.modelIds],
              },
            ]
          : [];
      });
    }
    const profileFor = (id: string | null) =>
      approved.find((profile) => profile.id === id);
    function personalFor(profile?: QualifiedProfile) {
      const allowed = profile && profileFor(profile.id);
      if (profile && (!allowed || allowed.authKind !== profile.authKind))
        throw new Denied();
      const selected =
        profile && allowed
          ? [{ ...profile, authKind: allowed.authKind }]
          : approved;
      return input.personalAdapterFactory({
        connectionProfiles: selected,
        authorizeUser: async () => {
          await authorize();
          return actor;
        },
        profiles: new Map(
          selected.map((entry) => [
            entry.id,
            entry.authKind === "api_key" ? "api-key-create" : "oauth-begin",
          ]),
        ),
      });
    }
    const personal = personalFor();
    async function get(
      source: ProviderAccountConnection,
      read?: AccountInventoryRead,
    ): Promise<AccountLifecycleRead> {
      const account = input.lifecycleReader
        ? await checked(() =>
            read
              ? read((signal) =>
                  input.lifecycleReader!.get(source.gatewayAccountRef, {
                    signal,
                  }),
                )
              : input.lifecycleReader!.get(source.gatewayAccountRef),
          )
        : c.account.parse(
            await checked(() =>
              read
                ? read((signal) =>
                    input.control.get(source.gatewayAccountRef, { signal }),
                  )
                : input.control.get(source.gatewayAccountRef),
            ),
          );
      if (
        source.owner.kind !== "user" ||
        source.owner.userId !== actor ||
        account.ownerRef !== ownerRef ||
        account.accountRef !== source.gatewayAccountRef ||
        account.profileId !== source.profileRef
      )
        throw new Denied();
      return account;
    }
    const deps = {
      store: input.canonical,
      authorizeOwner: async (user: string) => {
        if (user !== actor) throw new Denied();
        await authorize();
      },
      gateway: {
        get: async (user: string, accountRef: string, profileId: string) => {
          if (user !== actor) throw new Denied();
          const account = c.account.parse(
            await checked(() => input.control.get(accountRef)),
          );
          if (
            account.ownerRef !== ownerRef ||
            account.accountRef !== accountRef ||
            account.profileId !== profileId
          )
            throw new Denied();
          return account;
        },
        operation: async (operationId: string) => {
          const operation = c.operation.parse(
            await checked(() => input.control.operation(operationId)),
          );
          return {
            operationId: operation.operationRef,
            state: operation.state,
            ...(operation.state === "applied" &&
            operation.result?.kind === "account"
              ? { result: operation.result }
              : {}),
          };
        },
      },
    };
    async function project(
      source: ProviderAccountConnection,
      currentProfile?: QualifiedProfile | Dependencies["profiles"][number],
      read?: AccountInventoryRead,
    ) {
      const account = await get(source, read);
      const profile = currentProfile ??
        profileFor(account.profileId) ?? {
          id: account.profileId,
          label: "Provider account",
          protocol: "openai-responses",
          models: [],
          canReconnect: false,
        };
      if (!profile || profile.id !== account.profileId) throw new Denied();
      const current = await checked(() =>
        input.store.findOwnedSource(actor, source.id),
      );
      const synchronized =
        current.metadataRevision === source.metadataRevision &&
        current.pendingSourceOperationId == null &&
        current.state === account.state &&
        current.authorizationEpochMirror === account.authorizationEpoch;
      const pendingAction = current.pendingSourceOperationId
        ? await input.readLifecycleAction?.(
            source.id,
            current.pendingSourceOperationId,
          )
        : null;
      const lifecycle = lifecycleProjection({
        pendingAction: pendingAction ?? undefined,
        owned: true,
        compatible: !!(await (read && input.lifecycleReader
          ? read((signal) => input.lifecycleReader!.writable({ signal })).catch(
              () => false,
            )
          : input.lifecycleReader?.writable())),
        state: account.state,
        pendingOperationId: current.pendingSourceOperationId ?? null,
        synchronized,
        custodyVerified: account.resumeCustody === "verified",
        operationReadable: !!pendingAction,
      });
      return {
        lifecycle: lifecycle.lifecycle,
        isOwnedByViewer: true,
        origin: "personal" as const,
        allowedActions: lifecycle.actions,
        ...(lifecycle.lifecycle.status === "available"
          ? { authorizationEpoch: account.authorizationEpoch }
          : {}),
        connectionId: source.id,
        label: account.displayName,
        profileId: account.profileId,
        profileLabel: profile.label,
        provider: profile.provider,
        ...accountCredentialView(account, profile.authKind),
        connection: profile.connection,
        state: account.state,
        readiness: current.pendingSourceOperationId
          ? ("pending" as const)
          : synchronized
            ? account.state === "active"
              ? ("ready" as const)
              : ("unavailable" as const)
            : ("unknown" as const),
        gatewayRevision: account.metadataRevision,
        mirrorRevision: current.metadataRevision,
        binding: null,
        canManage:
          current.metadataRevision === source.metadataRevision &&
          current.pendingSourceOperationId == null &&
          !["disabled", "suspended", "unknown", "pending"].includes(
            current.state,
          ) &&
          current.state === account.state &&
          current.authorizationEpochMirror === account.authorizationEpoch,
      };
    }
    async function view(
      receipt: PersonalCanonicalReceipt,
      currentProfile?: QualifiedProfile | Dependencies["profiles"][number],
    ): Promise<PersonalCanonicalOperationView> {
      const original = receipt.intent;
      const profile = currentProfile ?? profileFor(receipt.source.profileRef);
      const fencesClear =
        receipt.phase !== "ready" ||
        (
          await checked(() =>
            input.canonical.listFences(actor, original.clientOperationId),
          )
        ).length === 0;
      return {
        nonce: original.clientOperationId,
        state: operationState(receipt.phase),
        ...(profile?.authKind === "oauth" &&
        original.action === "reconnect" &&
        original.credentialImportMethod === undefined
          ? {
              completion: operationCompletion(profile),
              oauthMethod: "browser" as const,
            }
          : {}),
        cleanup: "unresolved",
        // The saved intent remains resumable; submission rechecks current admission.
        ...(receipt.phase === "ready" &&
        fencesClear &&
        original.action === "reconnect" &&
        profile !== undefined
          ? {
              resume: {
                kind: "reconnect" as const,
                connectionId: original.sourceId,
                profileId: profile.id,
                gatewayRevision: original.expectedGatewayRevision,
                mirrorRevision: original.expectedSourceMetadataRevision,
                ...(original.credentialImportMethod
                  ? { credentialImportMethod: original.credentialImportMethod }
                  : {}),
              },
            }
          : {}),
      };
    }
    async function readCanonical(value: string) {
      let original = await checked(() => input.canonical.read(actor, value));
      if (original.phase === "fencing" || original.phase === "ready") {
        try {
          await checked(() => input.deliverFences(actor, value));
        } catch {
          await authorize();
        }
        original = await checked(() => input.canonical.ready(actor, value));
      }
      return original.phase === "submitted" || original.phase === "unknown"
        ? readPersonalCanonicalOperation(actor, value, deps)
        : original;
    }
    return {
      actor,
      authorize,
      checked,
      personal,
      personalFor,
      catalogue,
      profileFor,
      project,
      get,
      deps,
      view,
      readCanonical,
    };
  }
  return { approved, session };
}

export type PersonalCanonicalSession = Awaited<
  ReturnType<ReturnType<typeof createPersonalCanonicalSession>["session"]>
>;
