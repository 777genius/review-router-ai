import type { createPrismaClient } from "@reviewrouter/platform-db";
import { PrismaCentralLifecycleStore } from "@reviewrouter/features-auth/central-session";
import {
  createCentralLifecycleWorker,
  type CentralLifecycleWorker,
} from "../../../apps/worker/src/central-lifecycle-worker-runtime.ts";
import { TestCentralLifecycleAuthority } from "./lifecycle-authority.ts";
import { TestCentralLifecycleDelivery } from "./lifecycle-delivery.ts";
import { lifecycleScope } from "./lifecycle-wire.ts";
import { required } from "./config.ts";

/** Selected only by the closed reviewed TEST source materialization, never a runtime flag. */
export async function createTestWorkerIdentityLifecycle(input: {
  readonly prisma: ReturnType<typeof createPrismaClient>;
  readonly signal: AbortSignal;
}): Promise<CentralLifecycleWorker> {
  const authority = new TestCentralLifecycleAuthority(
    required("RR_R5_STATUS_CLIENT_SECRET"),
  );
  let delivery: TestCentralLifecycleDelivery | undefined;
  try {
    delivery = await TestCentralLifecycleDelivery.create({
      address: required("RR_R5_NATS_URL"),
      user: required("RR_R5_NATS_USER"),
      password: required("RR_R5_NATS_PASSWORD"),
    });
    input.signal.throwIfAborted();
    return createCentralLifecycleWorker({
      authority,
      delivery,
      store: new PrismaCentralLifecycleStore(input.prisma, lifecycleScope),
      signal: input.signal,
    });
  } catch (error) {
    await Promise.allSettled([authority.close(), delivery?.close()]);
    throw error;
  }
}
