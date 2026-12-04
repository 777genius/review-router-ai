import { IdentityLifecycleDelivery } from "@reviewrouter/features-auth/identity/delivery";
import {
  CentralLifecycleFailure,
  type CentralLifecycleDeliveryPort,
} from "@reviewrouter/features-auth/central-session";
import {
  lifecycleScope,
  lifecycleStream,
  lifecycleDurable,
} from "./lifecycle-wire.ts";
import { writeLifecycleMarker } from "./lifecycle-markers.ts";

/** Existing ACK-loss scenario decorates the real scoped broker adapter. */
export class TestCentralLifecycleDelivery implements CentralLifecycleDeliveryPort {
  readonly scope = lifecycleScope;
  private withholdFirstEligibilityAcknowledgement = true;

  private constructor(private readonly owner: IdentityLifecycleDelivery) {}

  static async create(input: {
    readonly address: string;
    readonly user: string;
    readonly password: string;
  }): Promise<TestCentralLifecycleDelivery> {
    return new TestCentralLifecycleDelivery(
      await IdentityLifecycleDelivery.create({
        ...input,
        ...lifecycleScope,
        stream: lifecycleStream,
        durable: lifecycleDurable,
        transportSecurity: "loopback-test",
      }),
    );
  }

  async next(signal: AbortSignal) {
    const delivery = await this.owner.next(signal);
    if (delivery === undefined) return undefined;
    let attempted = false;
    return {
      event: delivery.event,
      acknowledgeConfirmed: async (ackSignal: AbortSignal) => {
        if (attempted) throw new CentralLifecycleFailure("delivery-incomplete");
        attempted = true;
        ackSignal.throwIfAborted();
        signal.throwIfAborted();
        if (
          delivery.event.kind === "eligibility-changed" &&
          this.withholdFirstEligibilityAcknowledgement
        ) {
          this.withholdFirstEligibilityAcknowledgement = false;
          await writeLifecycleMarker("ackWithheld");
          throw new CentralLifecycleFailure("delivery-incomplete");
        }
        await delivery.acknowledgeConfirmed(ackSignal);
        await writeLifecycleMarker("ackConfirmed");
      },
    };
  }

  close(): Promise<void> {
    return this.owner.close();
  }
}
