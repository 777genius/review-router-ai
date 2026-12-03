import { AccountDiagnosisError } from "../../../../application/account-diagnosis";
import { diagnoseAccountGatewayFailure } from "../../../../adapters/server/account-gateway-diagnosis";
import type {
  AccountLimitsReader,
  AccountLimitsRefresher,
  AccountLimitsSourceResult,
  SubscriptionLimitsProvider,
} from "@reviewrouter/features-provider-accounts";
import {
  createAccountLimitsClient,
  createAccountLimitsRefreshClient,
  createAccountLimitsV2Client,
  createAccountLimitsV3Client,
  createConsumerControlClient,
  createManagementClient,
  GatewayError,
  type ConsumerControlConfig,
} from "@agent-teams/account-gateway/http";
import {
  createAccountLimits,
  createGatewayAccountLimitsReader,
} from "@reviewrouter/features-provider-accounts/composition";
import type {
  AccountLimitsV2,
  AccountLimitsV3,
} from "@agent-teams/account-gateway/contracts";

const subscriptionProviders = new Set<string>([
  "kimi",
  "glm",
  "minimax",
  "grok",
]);
/** Translate the validated SDK wire into the feature's observation vocabulary. */
export function subscriptionLimitsObservation(
  result: AccountLimitsV2,
  expectedProvider: SubscriptionLimitsProvider,
): AccountLimitsSourceResult {
  if (result.status !== "snapshot") return result;
  if (
    result.windows.some(
      (window) =>
        !subscriptionProviders.has(window.provider) ||
        window.provider !== expectedProvider,
    )
  )
    return { status: "unavailable", reason: "invalid_snapshot" };
  return {
    status: "snapshot",
    physicalGeneration: result.physicalGeneration,
    principalVersion: result.principalVersion,
    revision: result.revision,
    scope: result.scope,
    windows: result.windows.map((window) => ({
      id: window.id,
      family: window.provider as SubscriptionLimitsProvider,
      dimension: window.dimension,
      unit: window.unit,
      basis:
        window.period.kind === "duration"
          ? "duration"
          : window.period.kind === "monthly_billing_cycle"
            ? "billing_cycle"
            : "unknown",
      durationSeconds:
        window.period.kind === "duration"
          ? window.period.durationSeconds
          : null,
      usedPercent: window.usedPercent,
      observedAt: window.observedAt,
      resetAt: window.resetAt,
    })),
  };
}

/** Provider identity comes from the mounted profile; window semantics stay closed. */
function nativeLimitsObservation(
  result: AccountLimitsV2 | AccountLimitsV3,
  expectedProvider: string,
): AccountLimitsSourceResult {
  if (result.status !== "snapshot") return result;
  if (result.windows.some((window) => window.provider !== expectedProvider))
    return { status: "unavailable", reason: "invalid_snapshot" };
  return {
    status: "snapshot",
    physicalGeneration: result.physicalGeneration,
    principalVersion: result.principalVersion,
    revision: result.revision,
    scope: result.scope,
    windows: result.windows.map((window) => ({
      id: window.id,
      family: "native",
      providerId: window.provider,
      dimension: window.dimension,
      unit: window.unit,
      basis:
        window.period.kind === "duration"
          ? "duration"
          : window.period.kind === "monthly_billing_cycle"
            ? "billing_cycle"
            : "unknown",
      durationSeconds:
        window.period.kind === "duration"
          ? window.period.durationSeconds
          : null,
      usedPercent: window.usedPercent,
      observedAt: window.observedAt,
      resetAt: window.resetAt,
    })),
  };
}

/** Capability negotiation fails closed; this client never invokes legacy quota handlers. */
export async function accountLimitsReader(
  settings:
    | ConsumerControlConfig
    | {
        role: "management";
        origin: string;
        token: string;
      },
  discoveryContract:
    | "provider-connections/v1"
    | "provider-connections/v3" = "provider-connections/v3",
): Promise<AccountLimitsReader> {
  try {
    const legacy = createGatewayAccountLimitsReader(
      createAccountLimitsClient({
        ...settings,
        timeoutMs: 3000,
        responseBytes: 262144,
      }),
    );
    const v2 = createAccountLimitsV2Client({
      ...settings,
      contract: "account-limits/v2",
      timeoutMs: 3000,
      responseBytes: 262144,
    });
    const v3 = createAccountLimitsV3Client({
      ...settings,
      contract: "account-limits/v3",
      timeoutMs: 3000,
      responseBytes: 262144,
    });
    const discovery =
      settings.role === "management"
        ? createManagementClient({
            ...settings,
            timeoutMs: 3000,
            responseBytes: 262144,
          })
        : createConsumerControlClient({
            ...settings,
            timeoutMs: 3000,
            responseBytes: 262144,
          });
    let contracts:
      | Promise<ReadonlyMap<string, { contract: string; provider: string }>>
      | undefined;
    const genericReader = (
      version: "account-limits/v2" | "account-limits/v3",
    ) => {
      const client = version === "account-limits/v3" ? v3 : v2;
      return createGatewayAccountLimitsReader(
        {
          getAccountLimitsCapabilities: (options) =>
            client.getAccountLimitsCapabilities(options),
          readAccountLimits: async (target, options) => {
            const profile = (await contracts)?.get(target.profileId);
            return profile
              ? nativeLimitsObservation(
                  await client.readAccountLimits(target, options),
                  profile.provider,
                )
              : { status: "unsupported", reason: "unsupported_profile" };
          },
        },
        version,
      );
    };
    const versioned = {
      "account-limits/v2": genericReader("account-limits/v2"),
      "account-limits/v3": genericReader("account-limits/v3"),
    };
    const reader: AccountLimitsReader = {
      async read(target, options) {
        try {
          if (options?.signal?.aborted)
            return { status: "unavailable", reason: "source_unavailable" };
          contracts ??= (
            discoveryContract === "provider-connections/v3"
              ? discovery
                  .getProviderConnectionCapabilitiesV3(options)
                  .then((value) =>
                    value.capabilities.map((item) => ({
                      id: item.profileId,
                      provider: item.provider.id,
                      contract: item.limitsContract,
                      availability: item.availability,
                    })),
                  )
              : discovery
                  .getProviderConnectionCapabilities(options)
                  .then((value) =>
                    value.capabilities.map((item) => ({
                      id: item.profileId,
                      provider: item.provider.identity,
                      contract: item.limitsContract,
                      availability: item.availability,
                    })),
                  )
          )
            .then(
              (value) =>
                new Map(
                  value
                    .filter((item) => item.availability === "enabled")
                    .map((item) => [
                      item.id,
                      { contract: item.contract, provider: item.provider },
                    ]),
                ),
            )
            .catch((error) => {
              // A transient discovery outage must not poison subsequent reads.
              contracts = undefined;
              throw error;
            });
          const contract = (await contracts).get(target.profileId)?.contract;
          if (contract === "account-limits/v1")
            return legacy.read(target, options);
          if (
            contract === "account-limits/v2" ||
            contract === "account-limits/v3"
          )
            return versioned[contract].read(target, options);
          return { status: "unsupported", reason: "unsupported_profile" };
        } catch (error) {
          if (
            error instanceof GatewayError &&
            error.diagnostic &&
            ["forbidden", "not_found", "conflict", "unauthenticated"].includes(
              error.diagnostic.code,
            )
          )
            return { status: "unknown", reason: "generation_changed" };
          return { status: "unavailable", reason: "source_unavailable" };
        }
      },
    };
    return (await createAccountLimits({ reader })).reader;
  } catch {
    // Optional quota support cannot hide authorized inventory if configuration,
    // SDK capability construction or composition is unavailable.
    return {
      read: async () => ({
        status: "unavailable",
        reason: "source_unavailable",
      }),
    };
  }
}

/** How long a Gateway refresh capability answer is reused before rechecking. */
export const REFRESH_DISCOVERY_TTL_MS = 600_000;
type RefreshDiscovery = {
  checkedAt: number;
  profiles?: ReadonlySet<string>;
  pending?: Promise<ReadonlySet<string>> | undefined;
};
// Shared by every request of this process. Cached reads give discovery only
// 250 ms, so a cold per-request call could silently drop the refresh action.
const refreshDiscoveries = new Map<string, RefreshDiscovery>();

function discoverRefreshProfiles(
  key: string,
  load: () => Promise<ReadonlySet<string>>,
  now = Date.now(),
): Promise<ReadonlySet<string>> {
  let entry = refreshDiscoveries.get(key);
  if (!entry) refreshDiscoveries.set(key, (entry = { checkedAt: 0 }));
  if (!entry.pending && now - entry.checkedAt >= REFRESH_DISCOVERY_TTL_MS) {
    const current = entry;
    current.checkedAt = now;
    // A synchronous throw (e.g. invalid settings) must reject, not escape.
    current.pending = Promise.resolve()
      .then(load)
      .then((profiles) => (current.profiles = profiles))
      .catch((error) => {
        // Failed discovery is not evidence of an unsupported profile: never
        // cache it, so the next read asks again.
        current.checkedAt = 0;
        throw error;
      })
      .finally(() => {
        current.pending = undefined;
      });
    // A known answer keeps serving while it is rechecked in the background.
    current.pending.catch(() => undefined);
  }
  return entry.profiles ? Promise.resolve(entry.profiles) : entry.pending!;
}

/** Separate explicit effect; cached readers never gain refresh side effects. */
export function accountLimitsRefresher(
  settings:
    | ConsumerControlConfig
    | { role: "management"; origin: string; token: string },
): AccountLimitsRefresher {
  let client: ReturnType<typeof createAccountLimitsRefreshClient> | undefined;
  const getClient = () =>
    (client ??= createAccountLimitsRefreshClient({
      ...settings,
      timeoutMs: 10000,
      responseBytes: 262144,
    }));
  return {
    async supports(profileId) {
      const profiles = await discoverRefreshProfiles(
        `${settings.role}\0${settings.origin}`,
        () =>
          getClient()
            .getAccountLimitsRefreshCapabilities()
            .then(
              (value) =>
                new Set(
                  value.contract === "account-limits-refresh/v1" &&
                    value.quotaOnlyRefresh
                    ? value.profileIds
                    : [],
                ),
            ),
      );
      return profiles.has(profileId);
    },
    async refresh(target) {
      try {
        return await getClient().refreshAccountLimits(target);
      } catch (error) {
        if (
          error instanceof GatewayError &&
          error.diagnostic &&
          ["forbidden", "not_found", "conflict", "unauthenticated"].includes(
            error.diagnostic.code,
          )
        )
          return { status: "unknown", reason: "generation_changed" };
        throw new AccountDiagnosisError(diagnoseAccountGatewayFailure(error));
      }
    },
  };
}
