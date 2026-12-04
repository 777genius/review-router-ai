import type { createPrismaClient } from "@reviewrouter/platform-db";
import {
  composeCentralIdentityLifecycleWorker,
} from "../../../../apps/worker/src/worker-identity-production.ts";
import type {
  IdentityConnectionConfiguration,
  IdentityDeliveryConfiguration,
} from "@reviewrouter/features-auth/identity";
import type { CentralLifecycleWorker } from "../../../../apps/worker/src/central-lifecycle-worker-runtime.ts";
import { TestCentralClosureAuthority } from "./closure-authority.ts";
import { TestCentralLifecycleAuthority } from "./lifecycle-authority.ts";
import { TestCentralLifecycleDelivery } from "./lifecycle-delivery.ts";
import {
  lifecycleDurable,
  lifecycleScope,
  lifecycleStream,
} from "./lifecycle-wire.ts";
import {
  identityOrigin,
  issuer,
  required,
} from "./config.ts";

/**
 * TEST-only input adapter: the same production worker composition is wired with
 * controlled loopback peers and the existing ACK-loss decorator. The worker
 * implementation, Prisma stores, maintenance lifecycle and close ownership are
 * the production factory's own code.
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
  const statusSecret = required("RR_R5_STATUS_CLIENT_SECRET");
  const terminalSecret = required("RR_R5_TERMINAL_CLIENT_SECRET");
  const deliveryConfiguration: IdentityDeliveryConfiguration = {
    ...connection,
    address: required("RR_R5_NATS_URL"),
    user: required("RR_R5_NATS_USER"),
    password: required("RR_R5_NATS_PASSWORD"),
    stream: lifecycleStream,
    durable: lifecycleDurable,
    transportSecurity: "loopback-test",
  };

  return composeCentralIdentityLifecycleWorker(input, {
    connection,
    createAuthority: () => new TestCentralLifecycleAuthority(statusSecret),
    createClosure: () =>
      TestCentralClosureAuthority.create(terminalSecret, input.signal),
    createDelivery: () =>
      TestCentralLifecycleDelivery.create({
        address: deliveryConfiguration.address,
        user: deliveryConfiguration.user,
        password: deliveryConfiguration.password,
      }),
  });
}
