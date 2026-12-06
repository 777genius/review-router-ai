import { createProductionWorkerIdentityLifecycle } from "./worker-identity-production";

/**
 * Select only in an operator-approved deployment revision after R6
 * qualification.
 */
export function createWorkerIdentityLifecycle(
  input: Parameters<typeof createProductionWorkerIdentityLifecycle>[0],
) {
  return createProductionWorkerIdentityLifecycle(input);
}
