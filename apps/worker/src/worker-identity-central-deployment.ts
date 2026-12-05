import type { WorkerIdentityConstruction } from "./worker-identity-deployment";
import { createProductionWorkerIdentityLifecycle } from "./worker-identity-deployment";

/**
 * Select only in an operator-approved deployment revision after R6
 * qualification.
 */
export function createWorkerIdentityLifecycle(
  input: WorkerIdentityConstruction,
) {
  return createProductionWorkerIdentityLifecycle(input);
}
