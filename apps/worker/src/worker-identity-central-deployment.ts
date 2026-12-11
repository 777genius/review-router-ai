import { createProductionWorkerIdentityLifecycle } from "./worker-identity-production";

/**
 * Central lifecycle worker of an `identity` deployment; loaded only by
 * `worker-identity-deployment.ts`.
 */
export function createWorkerIdentityLifecycle(
  input: Parameters<typeof createProductionWorkerIdentityLifecycle>[0],
) {
  return createProductionWorkerIdentityLifecycle(input);
}
