import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { createPrismaClient } from "@reviewrouter/platform-db";
import type {
  createProductionWorkerIdentityLifecycle as ProductionWorkerIdentityFactory,
} from "../../../apps/worker/src/worker-identity-production.ts";
import type {
  IdentityConnectionConfiguration,
  IdentityCredential,
  IdentityTimingPolicy,
} from "@reviewrouter/features-auth/identity/configuration";
import type { IdentityDeliveryConfiguration } from "@reviewrouter/features-auth/identity/delivery";
import type { CentralLifecycleWorker } from "../../../apps/worker/src/central-lifecycle-worker-runtime.ts";
import { TestCentralClosureAuthority } from "./closure-authority.ts";
import { TestCentralLifecycleAuthority } from "./lifecycle-authority.ts";
import { TestCentralLifecycleDelivery } from "./lifecycle-delivery.ts";
import {
  lifecycleDurable,
  lifecycleScope,
  lifecycleStream,
  lifecycleWorkloadClientId,
} from "./lifecycle-wire.ts";
import {
  clockUncertaintyMilliseconds,
  identityOrigin,
  issuer,
  required,
  terminalClientId,
} from "./config.ts";

/**
 * TEST-only peer binding for the production worker composition. The actual
 * worker process exercises the same Prisma stores, lifecycle/closure scheduling
 * and shutdown ownership; only Identity and NATS peers are controlled loopback
 * fixtures. The production factory rejects these overrides outside NODE_ENV=test.
 */
export async function createTestWorkerIdentityLifecycle(input: {
  readonly prisma: ReturnType<typeof createPrismaClient>;
  readonly signal: AbortSignal;
}): Promise<CentralLifecycleWorker> {
  const connection: IdentityConnectionConfiguration = {
    ...lifecycleScope,
    endpoint: identityOrigin,
    issuer,
    requestTimeoutMs: 5_000,
    transportSecurity: "loopback-test",
  };
  const statusCredential: IdentityCredential = {
    clientId: lifecycleWorkloadClientId,
    clientSecret: required("RR_R5_STATUS_CLIENT_SECRET"),
  };
  const terminalCredential: IdentityCredential = {
    clientId: terminalClientId,
    clientSecret: required("RR_R5_TERMINAL_CLIENT_SECRET"),
  };
  const timing: IdentityTimingPolicy = {
    maximumStatusAgeMs: 60_000,
    clockUncertaintyMs: clockUncertaintyMilliseconds,
  };
  const deliveryConfiguration: IdentityDeliveryConfiguration = {
    ...connection,
    address: required("RR_R5_NATS_URL"),
    user: required("RR_R5_NATS_USER"),
    password: required("RR_R5_NATS_PASSWORD"),
    stream: lifecycleStream,
    durable: lifecycleDurable,
    transportSecurity: "loopback-test",
  };

  const compiledModuleUrl = pathToFileURL(
    join(
      process.cwd(),
      "apps/worker/dist/worker-identity-production.js",
    ),
  ).href;
  const compiledModule = (await import(compiledModuleUrl)) as {
    createProductionWorkerIdentityLifecycle: typeof ProductionWorkerIdentityFactory;
  };
  return compiledModule.createProductionWorkerIdentityLifecycle(input, {
    connection,
    timing,
    statusCredential,
    terminalCredential,
    deliveryConfiguration,
    createAuthority: () =>
      new TestCentralLifecycleAuthority(statusCredential.clientSecret),
    createClosure: () =>
      TestCentralClosureAuthority.create(
        terminalCredential.clientSecret,
        input.signal,
      ),
    createDelivery: () =>
      TestCentralLifecycleDelivery.create({
        address: deliveryConfiguration.address,
        user: deliveryConfiguration.user,
        password: deliveryConfiguration.password,
      }),
  });
}
