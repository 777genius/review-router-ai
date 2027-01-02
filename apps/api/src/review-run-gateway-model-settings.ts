import { effectiveGatewayReasoningEffort } from "@reviewrouter/features-review-providers";
import { codexOAuthGatewayProfileRef } from "@reviewrouter/shared";
import { createHash } from "node:crypto";
import { z } from "zod";
import * as c from "@agent-teams/account-gateway/contracts";
import type { ConsumerControlClient } from "@agent-teams/account-gateway/http";
import {
  selectBinding,
  type PrismaProviderAccountRepository,
} from "@reviewrouter/features-provider-accounts";
import {
  canonicalJson,
  getReviewRunGatewayAllocation,
  getReviewRunReviewer,
  parseReviewRunRuntimeSnapshot,
  parseReviewRunAdmissionSnapshot,
  type ReviewRunAuthorization,
} from "@reviewrouter/features-review-run-control";
import { parseReviewConfigurationStrict } from "@reviewrouter/features-review-config/review-configuration";
import { gatewayProfileMatchesCapturedNativeContext } from "./review-run-gateway-model-qualification";
import type { NativeGatewayRelayPolicySource } from "./native-gateway-relay-policy";

export const gatewayModelSettingsRuntimeEnvKey =
  "REVIEW_ROUTER_GATEWAY_MODEL_SETTINGS_JSON";
export const codexOAuthModelSettingsProfile = codexOAuthGatewayProfileRef;
const efforts = [
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
] as const;
const effort = z.enum(efforts);
const settingsSchema = z.strictObject({
  model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/),
  reasoning: z
    .strictObject({ allowed: z.array(effort).min(1).max(7), default: effort })
    .nullable(),
});
export type SelectedGatewayModelSettings = z.infer<typeof settingsSchema>;
export type ReadSelectedGatewayModelSettings = (request: {
  readonly authorization: ReviewRunAuthorization;
  readonly signal: AbortSignal;
  readonly executionAuthorizationEpoch?: number;
  readonly reviewerId?: string;
}) => Promise<{
  readonly authorizationEpoch: number;
  readonly settings: SelectedGatewayModelSettings | undefined;
}>;
/** Deterministic, bounded, selected-only public projection. */
export function serializeSelectedGatewayModelSettings(
  raw: SelectedGatewayModelSettings,
  model: string,
  profileRef = codexOAuthModelSettingsProfile,
): string {
  const value = settingsSchema.parse(raw);
  if (value.model !== model)
    throw new Error("gateway_model_settings_unavailable");
  const reasoning = value.reasoning;
  const effectiveEffort = (effort: string) =>
    effectiveGatewayReasoningEffort(profileRef, effort)!;
  if (
    reasoning &&
    (new Set(reasoning.allowed).size !== reasoning.allowed.length ||
      !reasoning.allowed.some(
        (allowed) =>
          effectiveEffort(allowed) === effectiveEffort(reasoning.default),
      ))
  )
    throw new Error("invalid_model_reasoning");
  const allowed = reasoning
    ? new Set(reasoning.allowed.map(effectiveEffort))
    : null;
  const result = canonicalJson({
    model,
    reasoning: reasoning
      ? {
          allowed: efforts.filter((value) => allowed!.has(value)),
          default: effectiveEffort(reasoning.default),
        }
      : null,
  });
  if (Buffer.byteLength(result) > 2048)
    throw new Error("gateway_model_settings_unavailable");
  return result;
}

/** Read-only private adapter. Enrollment anchors and saved policy stay immutable. */
type GatewayModelSettingsReaderInput = {
  readonly accounts: Pick<PrismaProviderAccountRepository, "findBinding">;
  readonly control: Pick<ConsumerControlClient, "get" | "readAccountModels"> &
    Partial<Pick<ConsumerControlClient, "readAccountModelsV2">>;
  readonly profiles: readonly c.Profile[];
  readonly nativePolicySource?: NativeGatewayRelayPolicySource | undefined;
  readonly operatorWorkspaceId?: string;
};

export function createReviewRunGatewayModelSettingsReader(
  input: GatewayModelSettingsReaderInput,
): ReadSelectedGatewayModelSettings {
  const read = createGatewayModelSettingsReaders(input);
  return async (request) => (await read(request, false)).result;
}

/** Request-local evidence, not authorization or a reusable catalog cache. */
export type QualifiedGatewayCatalogObservation = Readonly<{
  authorizationId: string;
  snapshotHash: string;
  reviewerId: string;
  accountRef: string;
  profileRef: string;
  sourceId: string;
  authorizationEpoch: number;
  model: string;
  expiresAt: number;
}>;

/** Capture before acquiring DB locks. Check against locked server facts before use. */
export function createQualifiedGatewayCatalogReader(
  input: GatewayModelSettingsReaderInput,
) {
  const read = createGatewayModelSettingsReaders(input);
  const issued = new WeakSet<QualifiedGatewayCatalogObservation>();
  return Object.freeze({
    async observe(request: Parameters<ReadSelectedGatewayModelSettings>[0]) {
      const value = await read(request, true);
      if (!value.observation)
        throw new Error("gateway_model_settings_unavailable");
      issued.add(value.observation);
      return value.observation;
    },
    /** Caller supplies max(fresh database clock, application clock) while holding the relevant locks. */
    matches(
      observation: QualifiedGatewayCatalogObservation,
      expected: Omit<QualifiedGatewayCatalogObservation, "expiresAt">,
      now: number,
    ): boolean {
      return (
        issued.has(observation) &&
        Number.isFinite(now) &&
        now < observation.expiresAt &&
        (
          [
            "authorizationId",
            "snapshotHash",
            "reviewerId",
            "accountRef",
            "profileRef",
            "sourceId",
            "authorizationEpoch",
            "model",
          ] as const
        ).every((key) => observation[key] === expected[key])
      );
    },
  });
}

function createGatewayModelSettingsReaders(
  input: GatewayModelSettingsReaderInput,
) {
  const { accounts, control, operatorWorkspaceId } = input;
  const profiles = new Map(
    (input.nativePolicySource ? [] : input.profiles).map((profile) => [
      profile.profileId,
      c.profile.parse(profile),
    ]),
  );
  return async (
    {
      authorization: requestAuthorization,
      signal,
      executionAuthorizationEpoch,
      reviewerId,
    }: Parameters<ReadSelectedGatewayModelSettings>[0],
    qualified: boolean,
  ): Promise<{
    result: Awaited<ReturnType<ReadSelectedGatewayModelSettings>>;
    observation?: QualifiedGatewayCatalogObservation;
  }> => {
    // Copy the fields read across awaits; callers may hold a mutable object.
    // Leave the legacy reader untouched.
    const authorization = qualified
      ? {
          ...requestAuthorization,
          maxExpiresAt: new Date(requestAuthorization.maxExpiresAt.getTime()),
        }
      : requestAuthorization;
    const workspaceId = authorization.workspaceId;
    const snapshot = qualified
      ? parseReviewRunAdmissionSnapshot(
          authorization.runtimeSnapshotCanonicalJson,
        )
      : parseReviewRunRuntimeSnapshot(
          authorization.runtimeSnapshotCanonicalJson,
        );
    if (
      qualified &&
      (!input.nativePolicySource ||
        !reviewerId ||
        snapshot?.snapshotVersion !== 4)
    )
      throw new Error("gateway_model_settings_unavailable");
    const reviewer =
      snapshot?.snapshotVersion === 4 && reviewerId !== undefined
        ? getReviewRunReviewer(snapshot, reviewerId)
        : null;
    const gateway =
      snapshot?.snapshotVersion === 4
        ? reviewer &&
          getReviewRunGatewayAllocation(
            snapshot,
            reviewer.transport.allocationId,
          )
        : snapshot?.gateway;
    if (
      !snapshot ||
      !gateway ||
      (snapshot.snapshotVersion === 3 && reviewerId !== undefined) ||
      snapshot.deadline !== authorization.maxExpiresAt.toISOString()
    )
      throw new Error("gateway_model_settings_unavailable");
    const config = parseReviewConfigurationStrict(
      JSON.parse(snapshot.configurationCanonicalJson),
    );
    const providerIndex =
      snapshot.snapshotVersion === 4
        ? reviewer!.providerIndex
        : snapshot.gateway!.providerIndex;
    const provider = config.providers[providerIndex];
    const observation = await input.nativePolicySource?.read();
    const nativeProfile = observation?.policy.profiles.find(
      (entry) => entry.profile.profileId === gateway.profileRef,
    )?.profile;
    const profile = input.nativePolicySource
      ? nativeProfile
      : profiles.get(gateway.profileRef);
    const discoverySource =
      nativeProfile?.modelPolicy?.sourceId ??
      profile?.authKinds
        .map((authKind) =>
          c.accountModelDiscoverySource({
            profileId: profile.profileId,
            protocol: profile.protocol,
            authKind,
          }),
        )
        .find((source) => source !== undefined);
    if (
      provider?.authMode !== "codex_account_gateway" ||
      provider.gatewayBindingId !== gateway.bindingId ||
      provider.gatewayProfileRef !== gateway.profileRef ||
      !profile ||
      profile.protocol !== "openai-responses" ||
      !discoverySource ||
      (input.nativePolicySource &&
        (!observation ||
          !input.nativePolicySource.isFresh(observation) ||
          !gatewayProfileMatchesCapturedNativeContext(
            profile,
            gateway.nativeContext,
          )))
    )
      throw new Error("gateway_model_settings_unavailable");
    async function selected() {
      if (signal.aborted) throw new Error("gateway_model_settings_unavailable");
      const row = await accounts.findBinding({
        workspaceId,
        bindingId: gateway!.bindingId,
      });
      const tuple = selectBinding(
        workspaceId,
        gateway!.bindingId,
        row,
        operatorWorkspaceId,
      );
      if (
        !row ||
        tuple.connectionId !== gateway!.connectionId ||
        tuple.gatewayAccountRef !== gateway!.permittedAccountRef ||
        tuple.profileRef !== gateway!.profileRef ||
        tuple.bindingRevision !== gateway!.bindingRevision ||
        tuple.policySubject !== gateway!.policySubject ||
        tuple.policyRevision !== gateway!.policyRevision ||
        tuple.expectedAuthorizationEpoch !== gateway!.expectedAuthorizationEpoch
      )
        throw new Error("gateway_model_settings_unavailable");
      const localCanonical = canonicalJson(row);
      const owner = row.connection.owner;
      const ownerRef = `${owner.kind === "user" ? "rru" : "rrw"}_${createHash(
        "sha256",
      )
        .update(
          owner.kind === "user"
            ? `rr-user-owner-v1\0${owner.userId}`
            : `rr-workspace-owner-v1\0${owner.workspaceId}`,
        )
        .digest("hex")}`;
      const account = c.account.parse(
        await control.get(tuple.gatewayAccountRef, { signal }),
      );
      if (
        account.accountRef !== tuple.gatewayAccountRef ||
        account.profileId !== gateway!.profileRef ||
        account.ownerRef !== ownerRef ||
        account.state !== "active" ||
        (gateway!.expectedAuthorizationEpoch !== undefined &&
          account.authorizationEpoch !== gateway!.expectedAuthorizationEpoch) ||
        (executionAuthorizationEpoch !== undefined &&
          account.authorizationEpoch !== executionAuthorizationEpoch)
      )
        throw new Error("gateway_model_settings_unavailable");
      const after = await accounts.findBinding({
        workspaceId,
        bindingId: gateway!.bindingId,
      });
      if (canonicalJson(after) !== localCanonical || signal.aborted)
        throw new Error("gateway_model_settings_unavailable");
      return {
        tuple,
        ownerRef,
        authorizationEpoch: account.authorizationEpoch,
        metadataRevision: row.connection.metadataRevision,
        gatewayRevision: account.metadataRevision,
      };
    }
    const before = await selected();
    const request = {
      ownerRef: before.ownerRef,
      accountRef: gateway.permittedAccountRef,
      profileId: gateway.profileRef,
      expectedAuthorizationEpoch: before.authorizationEpoch,
    };
    if (nativeProfile && !control.readAccountModelsV2)
      throw new Error("gateway_model_settings_unavailable");
    const models = nativeProfile
      ? c.accountModelsV2.parse(
          await control.readAccountModelsV2!(request, { signal }),
        )
      : c.accountModels.parse(
          await control.readAccountModels(request, { signal }),
        );
    if (
      canonicalJson(before) !== canonicalJson(await selected()) ||
      signal.aborted ||
      (observation && !input.nativePolicySource!.isFresh(observation))
    )
      throw new Error("gateway_model_settings_unavailable");
    if (
      models.status === "unavailable" &&
      profile.modelIds.includes(provider.model) &&
      (!nativeProfile ||
        nativeProfile.modelPolicy?.unavailableFallback === "qualified_anchor")
    ) {
      if (qualified) throw new Error("gateway_model_settings_unavailable");
      return {
        result: {
          authorizationEpoch: before.authorizationEpoch,
          settings: undefined,
        },
      };
    }
    if (
      models.status !== "snapshot" ||
      ("sourceId" in models ? models.sourceId : models.source) !==
        discoverySource ||
      ("profileId" in models && models.profileId !== gateway.profileRef) ||
      Date.parse(models.fetchedAt) > Date.now() ||
      Date.parse(models.expiresAt) <= Date.now()
    )
      throw new Error("gateway_model_settings_unavailable");
    const selectedModel = models.models.find(
      (row) => row.modelId === provider.model,
    );
    if (!selectedModel) throw new Error("gateway_model_settings_unavailable");
    const settings = JSON.parse(
      serializeSelectedGatewayModelSettings(
        { model: provider.model, reasoning: selectedModel.reasoning },
        provider.model,
        gateway.profileRef,
      ),
    ) as SelectedGatewayModelSettings;
    const savedEffort = provider.reasoningEffort;
    if (
      settings.reasoning === null
        ? savedEffort !== undefined
        : savedEffort !== undefined &&
          !settings.reasoning.allowed.includes(
            effectiveGatewayReasoningEffort(
              gateway.profileRef,
              savedEffort,
            ) as (typeof efforts)[number],
          )
    )
      throw new Error("gateway_model_settings_unavailable");
    const result = { authorizationEpoch: before.authorizationEpoch, settings };
    if (!qualified) return { result };
    if (
      !observation ||
      !reviewerId ||
      !discoverySource ||
      !authorization.runtimeSnapshotCanonicalJson
    )
      throw new Error("gateway_model_settings_unavailable");
    const expiresAt = Math.min(
      Date.parse(models.expiresAt),
      observation.expiresAt,
    );
    if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt)
      throw new Error("gateway_model_settings_unavailable");
    return {
      result,
      observation: Object.freeze({
        authorizationId: authorization.authorizationId,
        snapshotHash: createHash("sha256")
          .update(authorization.runtimeSnapshotCanonicalJson)
          .digest("hex"),
        reviewerId,
        accountRef: gateway.permittedAccountRef,
        profileRef: gateway.profileRef,
        sourceId: discoverySource,
        authorizationEpoch: before.authorizationEpoch,
        model: provider.model,
        expiresAt,
      }),
    };
  };
}
