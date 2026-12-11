import type { createPrismaClient } from "@reviewrouter/platform-db";
import { authModeFor } from "@reviewrouter/features-auth/auth-mode";
import {
  createNativeCentralLifecycleWorker,
  type CentralLifecycleWorker,
} from "./central-lifecycle-worker-runtime";

export interface WorkerIdentityConstruction {
  readonly prisma: ReturnType<typeof createPrismaClient>;
  readonly signal: AbortSignal;
}

/**
 * The one selected worker construction input. The deployment's mode decides
 * the adapter behind the lifecycle port: `identity` loads the central lifecycle
 * worker on demand, so a `native` (self-hosted) deployment never loads Identity
 * modules. A reviewed TEST materialization replaces only this module with the
 * explicit owned public authority and broker construction.
 */
export async function createWorkerIdentityLifecycle(
  input: WorkerIdentityConstruction,
): Promise<CentralLifecycleWorker> {
  if (authModeFor(process.env) === "native")
    return createNativeCentralLifecycleWorker();
  const central = await import("./worker-identity-central-deployment");
  return central.createWorkerIdentityLifecycle(input);
}
