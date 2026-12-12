export interface IdentityScope {
  readonly authorityId: string;
  readonly authorityIncarnation: string;
  readonly consumerId: string;
}

export interface IdentityCredential {
  readonly clientId: string;
  readonly clientSecret: string;
}

export interface IdentityConnectionConfiguration extends IdentityScope {
  readonly endpoint: string;
  readonly issuer: string;
  /** Only disposable native qualification may select this explicit transport. */
  readonly transportSecurity?: "https" | "loopback-test";
  readonly requestTimeoutMs: number;
}

export interface IdentityTimingPolicy {
  readonly maximumStatusAgeMs: number;
  readonly clockUncertaintyMs: number;
}

export interface IdentitySessionConfiguration
  extends IdentityConnectionConfiguration, IdentityTimingPolicy {
  readonly policyId: string;
  readonly localSessionMaxAgeMs: number;
  readonly maximumLiveSessions: number;
  readonly statusCredential: IdentityCredential;
}

export class IdentityIntegrationFailure extends Error {
  constructor(
    readonly reason:
      | "invalid-configuration"
      | "invalid-evidence"
      | "denied"
      | "unavailable"
      | "capacity",
  ) {
    super(`Identity integration: ${reason}`);
    this.name = "IdentityIntegrationFailure";
  }
}

export function requireConfiguration(condition: boolean): asserts condition {
  if (!condition) throw new IdentityIntegrationFailure("invalid-configuration");
}

export function validIdentifier(value: string, maximum = 128): boolean {
  return (
    value.length > 0 &&
    value.length <= maximum &&
    !/\s/u.test(value) &&
    [...value].every((character) => {
      const code = character.charCodeAt(0);
      return code > 0x1f && code !== 0x7f;
    })
  );
}

export function connectionAddress(
  value: string,
  security: IdentityConnectionConfiguration["transportSecurity"],
): URL {
  let address: URL;
  try {
    address = new URL(value);
  } catch {
    throw new IdentityIntegrationFailure("invalid-configuration");
  }
  const test = security === "loopback-test";
  requireConfiguration(
    address.username === "" &&
      address.password === "" &&
      !value.includes("?") &&
      !value.includes("#") &&
      (test
        ? address.protocol === "http:" &&
          (address.hostname === "127.0.0.1" || address.hostname === "[::1]")
        : address.protocol === "https:"),
  );
  return address;
}

export function validateConnection(
  config: IdentityConnectionConfiguration,
): void {
  requireConfiguration(
    validIdentifier(config.authorityId) &&
      validIdentifier(config.authorityIncarnation) &&
      /^[a-z0-9][a-z0-9._-]{0,127}$/u.test(config.consumerId) &&
      Number.isSafeInteger(config.requestTimeoutMs) &&
      config.requestTimeoutMs > 0 &&
      config.requestTimeoutMs <= 10_000 &&
      (config.transportSecurity === undefined ||
        config.transportSecurity === "https" ||
        config.transportSecurity === "loopback-test"),
  );
  connectionAddress(config.endpoint, config.transportSecurity);
  const issuer = connectionAddress(config.issuer, config.transportSecurity);
  requireConfiguration(!config.issuer.endsWith("/") && issuer.pathname !== "/");
}

export function validateTiming(policy: IdentityTimingPolicy): void {
  requireConfiguration(
    Number.isSafeInteger(policy.maximumStatusAgeMs) &&
      policy.maximumStatusAgeMs > 0 &&
      policy.maximumStatusAgeMs <= 60_000 &&
      Number.isSafeInteger(policy.clockUncertaintyMs) &&
      policy.clockUncertaintyMs >= 0 &&
      policy.clockUncertaintyMs < policy.maximumStatusAgeMs,
  );
}

export function copyCredential(value: IdentityCredential): IdentityCredential {
  requireConfiguration(
    validIdentifier(value.clientId, 256) &&
      value.clientSecret.length > 0 &&
      value.clientSecret.length <= 4_096,
  );
  return Object.freeze({
    clientId: value.clientId,
    clientSecret: value.clientSecret,
  });
}

/** Keycloak account-console pages a consumer may send a signed-in person to. */
export type IdentityAccountSection =
  | "linked-accounts"
  | "signing-in"
  | "device-activity";

/**
 * The hosted Identity page where a signed-in person links or unlinks their own
 * login providers. It is the stock Keycloak account console that Identity
 * provisions with the self-linking profile; the consumer neither reads nor
 * changes login links. The console accepts no safe return address from a
 * consumer, so this is the plain page address.
 */
export function identityAccountManagementUrl(
  issuer: string,
  section: IdentityAccountSection,
): string {
  let address: URL;
  try {
    address = new URL(issuer);
  } catch {
    throw new IdentityIntegrationFailure("invalid-configuration");
  }
  const loopback = ["127.0.0.1", "[::1]", "localhost"].includes(
    address.hostname,
  );
  requireConfiguration(
    (address.protocol === "https:" ||
      (loopback && address.protocol === "http:")) &&
      address.username === "" &&
      address.password === "" &&
      !issuer.includes("?") &&
      !issuer.includes("#") &&
      !issuer.endsWith("/") &&
      address.pathname !== "/",
  );
  return `${issuer}/account/account-security/${section}`;
}
