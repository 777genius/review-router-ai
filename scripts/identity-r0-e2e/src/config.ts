import assert from "node:assert/strict";

export const identitySource = "ed146e36afdaef38582f248f886c2e08bc07218a";
export const origin = "http://127.0.0.1:18184";
export const issuer = "http://127.0.0.1:18080/realms/identity-r0-test";
export const identityOrigin = "http://127.0.0.1:18183";
export const consumerId = "review-router-r0";
export const clientId = "review-router-r0-bff";
export const authorityId = "identity-r0";
export const terminalClientId = "review-router-r0-terminal";
export const incarnation = "keycloak-test-v1";
export const policyId = "review-router-r0-ordinary";
export const sessionCookie = "rr-r0-session";
export const localSessionMilliseconds = 20_000;
export const clockUncertaintyMilliseconds = 2_000;

export type ActualHostScope = "identity";

/** This delivery qualifies Identity; deferred providers are not executable profiles. */
export function actualHostScope(value: string | undefined): ActualHostScope {
  const scope = value ?? "identity";
  assert.ok(scope === "identity");
  return scope;
}

/** NATS omits the zero inactive_threshold of a durable in ConsumerInfo. */
export function isInactiveThresholdDisabled(value: unknown): boolean {
  return value === undefined || value === 0;
}

export function required(name: string): string {
  const value = process.env[name];
  assert.ok(value !== undefined && value.length > 0, `R0 requires ${name}`);
  return value;
}

export function databaseUrl(name: string, databaseName: string): string {
  const value = required(name);
  const url = new URL(value);
  assert.ok(
    ["postgres:", "postgresql:"].includes(url.protocol) &&
      ["127.0.0.1", "[::1]"].includes(url.hostname) &&
      url.pathname === `/${databaseName}` &&
      url.search === "" &&
      url.hash === "",
    "R0 only admits its isolated loopback PostgreSQL databases",
  );
  return value;
}
