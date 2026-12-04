import type { createPrismaClient } from "@reviewrouter/platform-db";
import {
  createNativeCentralLifecycleWorker,
  type CentralLifecycleWorker,
} from "./central-lifecycle-worker-runtime";

export interface WorkerIdentityConstruction {
  readonly prisma: ReturnType<typeof createPrismaClient>;
  readonly signal: AbortSignal;
}

/**
 * This fixed source input keeps the default worker on its existing native composition.
 * A reviewed TEST materialization replaces only this module with the explicit owned
 * public authority and broker construction; no environment selector or setter exists.
 */
export function createWorkerIdentityLifecycle(
  _input: WorkerIdentityConstruction,
): CentralLifecycleWorker | Promise<CentralLifecycleWorker> {
  void _input;
  return createNativeCentralLifecycleWorker();
}

/** Lazy explicit production construction; native startup does not load optional Identity adapters. */
export async function createProductionWorkerIdentityLifecycle(
  input: WorkerIdentityConstruction,
): Promise<CentralLifecycleWorker> {
  const composition = await import("./worker-identity-production");
  return composition.createProductionWorkerIdentityLifecycle(input);
}
