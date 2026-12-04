import { createIdentityLifecycleAuthority } from "@reviewrouter/features-auth/identity/lifecycle";
import type {
  CentralAccountReference,
  CentralLifecycleAuthorityPort,
} from "@reviewrouter/features-auth/central-session";
import {
  authorityId,
  consumerId,
  incarnation,
  identityOrigin,
  issuer,
  clockUncertaintyMilliseconds,
} from "./config.ts";
import { lifecycleScope, lifecycleWorkloadClientId } from "./lifecycle-wire.ts";
import { writeLifecycleMarker } from "./lifecycle-markers.ts";

/** TEST construction and observation only; HTTP and lifecycle mapping are the real adapter. */
export class TestCentralLifecycleAuthority implements CentralLifecycleAuthorityPort {
  readonly scope = lifecycleScope;
  private readonly owner;

  constructor(secret: string) {
    this.owner = createIdentityLifecycleAuthority({
      endpoint: identityOrigin,
      issuer,
      transportSecurity: "loopback-test",
      requestTimeoutMs: 5_000,
      authorityId,
      authorityIncarnation: incarnation,
      consumerId,
      maximumStatusAgeMs: 60_000,
      clockUncertaintyMs: clockUncertaintyMilliseconds,
      statusCredential: {
        clientId: lifecycleWorkloadClientId,
        clientSecret: secret,
      },
    });
  }

  async getAccountStatus(
    reference: CentralAccountReference,
    signal: AbortSignal,
  ) {
    await writeLifecycleMarker("statusRequest");
    return this.owner.getAccountStatus(reference, signal);
  }

  close(): Promise<void> {
    return this.owner.close();
  }
}
