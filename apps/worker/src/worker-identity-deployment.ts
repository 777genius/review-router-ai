import { authModeFor } from "@reviewrouter/features-auth/auth-mode";
import {
  createNativeCentralLifecycleWorker,
  type CentralLifecycleWorker,
} from "./central-lifecycle-worker-runtime";
import type {
  IdentityWorkerModule,
  WorkerIdentityConstruction,
} from "./worker-identity-deployment-contract";

export type {
  IdentityWorkerModule,
  WorkerIdentityConstruction,
} from "./worker-identity-deployment-contract";

/**
 * Computed on purpose: TypeScript does not follow a non-literal specifier, so
 * programs that compile `worker.ts` (the modular qualification also checks
 * library declarations) do not pull in the Identity broker client. The module
 * is type-checked on its own, and its unit test pins it to the shared port.
 */
const identityWorkerModule = "./worker-identity-central-deployment.js";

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
  const central = (await import(identityWorkerModule)) as IdentityWorkerModule;
  return central.createWorkerIdentityLifecycle(input);
}
