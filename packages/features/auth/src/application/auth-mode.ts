/**
 * Sign-in mode of one deployment, shared by the Web and worker composition
 * roots. Hosted SaaS configures shared Identity (`identity`, the primary mode);
 * self-hosted configures none of its inputs and keeps the supported `native`
 * sign-in. Two modes per deployment, never two sign-in paths for one
 * user and never a fallback from one mode to the other: once `identity` is
 * selected, each process requires its complete validated input set and a
 * partial set fails startup.
 */
export type AuthMode = "identity" | "native";

/** Operator inputs read by the production Identity Web and worker compositions. */
export const identityDeploymentInputs = Object.freeze([
  "IDENTITY_ENDPOINT",
  "IDENTITY_ISSUER",
  "IDENTITY_AUTHORITY_ID",
  "IDENTITY_AUTHORITY_INCARNATION",
  "IDENTITY_CONSUMER_ID",
  "IDENTITY_ACCEPTED_POLICY_ID",
  "IDENTITY_REQUEST_TIMEOUT_MS",
  "IDENTITY_MAXIMUM_STATUS_AGE_MS",
  "IDENTITY_CLOCK_UNCERTAINTY_MS",
  "IDENTITY_LOCAL_SESSION_MAX_AGE_MS",
  "IDENTITY_MAXIMUM_LIVE_SESSIONS",
  "IDENTITY_WEB_CLIENT_ID",
  "IDENTITY_WEB_CLIENT_SECRET",
  "IDENTITY_WEB_STATUS_CLIENT_ID",
  "IDENTITY_WEB_STATUS_CLIENT_SECRET",
  "IDENTITY_GITHUB_BROKER_HINT",
  "IDENTITY_GITLAB_BROKER_HINT",
  "IDENTITY_ACCOUNT_CREATION",
  "IDENTITY_SESSION_COOKIE",
  "IDENTITY_SESSION_MAX_AGE_SECONDS",
  "IDENTITY_PERSISTENT_SIGN_IN",
  "IDENTITY_WORKER_STATUS_CLIENT_ID",
  "IDENTITY_WORKER_STATUS_CLIENT_SECRET",
  "IDENTITY_TERMINAL_CLIENT_ID",
  "IDENTITY_TERMINAL_CLIENT_SECRET",
  "IDENTITY_LIFECYCLE_NATS_URL",
  "IDENTITY_LIFECYCLE_NATS_USER",
  "IDENTITY_LIFECYCLE_NATS_PASSWORD",
  "IDENTITY_LIFECYCLE_NATS_STREAM",
  "IDENTITY_LIFECYCLE_NATS_DURABLE",
] as const);

/** `identity` when any Identity input has a non-blank value, otherwise `native`. */
export function authModeFor(
  environment: Readonly<Record<string, string | undefined>>,
): AuthMode {
  return identityDeploymentInputs.some(
    (name) => (environment[name]?.trim() ?? "") !== "",
  )
    ? "identity"
    : "native";
}
