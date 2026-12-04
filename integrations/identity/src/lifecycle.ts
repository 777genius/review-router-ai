import {
  CentralLifecycleFailure,
  observeCentralLifecycleStatus,
  type CentralAccountReference,
  type CentralLifecycleAuthorityPort,
  type CentralLifecycleObservation,
} from "@reviewrouter/features-auth/central-session";
import {
  copyCredential,
  IdentityIntegrationFailure,
  validateTiming,
  type IdentityConnectionConfiguration,
  type IdentityCredential,
  type IdentityTimingPolicy,
} from "./configuration.ts";
import { IdentityHttp } from "./http.ts";
import { accountIdPattern, decodeStatus } from "./wire.ts";

export interface IdentityLifecycleConfiguration
  extends IdentityConnectionConfiguration, IdentityTimingPolicy {
  readonly statusCredential: IdentityCredential;
}

export class IdentityLifecycleAuthority implements CentralLifecycleAuthorityPort {
  readonly scope;
  private readonly http: IdentityHttp;
  private readonly credential: IdentityCredential;
  private readonly timing: IdentityTimingPolicy;

  constructor(config: IdentityLifecycleConfiguration) {
    validateTiming(config);
    this.scope = Object.freeze({
      authorityId: config.authorityId,
      authorityIncarnation: config.authorityIncarnation,
      consumerId: config.consumerId,
    });
    this.credential = copyCredential(config.statusCredential);
    this.timing = Object.freeze({
      maximumStatusAgeMs: config.maximumStatusAgeMs,
      clockUncertaintyMs: config.clockUncertaintyMs,
    });
    this.http = new IdentityHttp(config);
  }

  async getAccountStatus(
    reference: CentralAccountReference,
    signal: AbortSignal,
  ): Promise<CentralLifecycleObservation> {
    if (
      reference.authorityId !== this.scope.authorityId ||
      reference.authorityIncarnation !== this.scope.authorityIncarnation ||
      !accountIdPattern.test(reference.accountId)
    )
      throw new CentralLifecycleFailure("scope-conflict");
    const accountId = reference.accountId;
    const requestStarted = performance.now();
    try {
      const response = await this.http.run(async (active) => {
        const token = await this.http.credential(
          this.credential,
          "identity.status:read",
          active,
        );
        return this.http.identity.getAccountStatus(
          {
            account: {
              accountId,
              authorityIncarnation: this.scope.authorityIncarnation,
            },
          },
          { signal: active, headers: { authorization: "Bearer " + token } },
        );
      }, signal);
      if (response.status === undefined)
        throw new IdentityIntegrationFailure("invalid-evidence");
      const status = decodeStatus(response.status, this.scope);
      if (status.accountId !== accountId)
        throw new CentralLifecycleFailure("scope-conflict");
      const observation = observeCentralLifecycleStatus(
        status,
        requestStarted,
        {
          monotonicMilliseconds: () => performance.now(),
          wallMilliseconds: () => Date.now(),
        },
        {
          maximumStatusAgeMilliseconds: this.timing.maximumStatusAgeMs,
          clockUncertaintyMilliseconds: this.timing.clockUncertaintyMs,
        },
      );
      return Object.freeze({
        status: observation.status,
        expiresAt: new Date(observation.expiresAt.getTime()),
        valid: () =>
          !signal.aborted && !this.http.closed && observation.valid(),
      });
    } catch (error) {
      throw new CentralLifecycleFailure(
        error instanceof CentralLifecycleFailure
          ? error.reason
          : error instanceof IdentityIntegrationFailure &&
              error.reason === "invalid-evidence"
            ? "invalid-evidence"
            : "delivery-incomplete",
      );
    }
  }

  close(): Promise<void> {
    return this.http.close();
  }
}

export const createIdentityLifecycleAuthority = (
  config: IdentityLifecycleConfiguration,
): IdentityLifecycleAuthority => new IdentityLifecycleAuthority(config);
