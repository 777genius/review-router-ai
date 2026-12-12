import type { createPrismaClient } from "@reviewrouter/platform-db";
import type { CentralLifecycleWorker } from "./central-lifecycle-worker-runtime";

export interface WorkerIdentityConstruction {
  readonly prisma: ReturnType<typeof createPrismaClient>;
  readonly signal: AbortSignal;
}

/** Port of the Identity worker module that this selector loads on demand. */
export interface IdentityWorkerModule {
  createWorkerIdentityLifecycle(
    input: WorkerIdentityConstruction,
  ): Promise<CentralLifecycleWorker>;
}
