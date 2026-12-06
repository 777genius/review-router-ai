import { createIdentityClosureAuthority } from "@reviewrouter/features-auth/identity/closure";
import type {
  CentralClosureAuthorityPort,
  CentralClosureReference,
} from "@reviewrouter/features-auth/central-session";
import {
  authorityId,
  consumerId,
  incarnation,
  identityOrigin,
  issuer,
  terminalClientId,
} from "./config.ts";

/** TEST configuration only; all grants and public closure calls use the actual adapter. */
export class TestCentralClosureAuthority implements CentralClosureAuthorityPort {
  readonly authorityId = authorityId;
  readonly authorityIncarnation = incarnation;
  private readonly owner;

  private constructor(secret: string, endpoint: string) {
    this.owner = createIdentityClosureAuthority({
      endpoint,
      issuer,
      transportSecurity: "loopback-test",
      requestTimeoutMs: 5_000,
      authorityId,
      authorityIncarnation: incarnation,
      consumerId,
      terminalCredential: { clientId: terminalClientId, clientSecret: secret },
    });
  }

  static async create(
    secret: string,
    signal: AbortSignal,
    endpoint = identityOrigin,
  ): Promise<TestCentralClosureAuthority> {
    signal.throwIfAborted();
    return new TestCentralClosureAuthority(secret, endpoint);
  }

  listPending(afterAccountId: string, signal: AbortSignal) {
    return this.owner.listPending(afterAccountId, signal);
  }
  listRepairRequired(signal: AbortSignal) {
    return this.owner.listRepairRequired("", signal);
  }
  reportRepairRequired(
    reference: CentralClosureReference,
    signal: AbortSignal,
  ) {
    return this.owner.reportRepairRequired(reference, signal);
  }
  close(): Promise<void> {
    return this.owner.close();
  }
}
