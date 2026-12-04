import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  observeConsumerStatus,
  pinConsumerSession,
  type ConsumerEvidencePolicy,
  type PinnedConsumerSession,
} from "@agent-teams/identity-contracts";
import {
  copyCentralAdmission,
  type CentralAdmissionFacts,
  type CentralResolvedAdmission,
  type CentralSessionAuthorityPort,
  type CentralSessionFacts,
  type CentralSessionReservation,
  type CentralSessionUse,
} from "@reviewrouter/features-auth/central-session";
import {
  copyCredential,
  IdentityIntegrationFailure,
  requireConfiguration,
  validIdentifier,
  validateTiming,
  type IdentitySessionConfiguration,
} from "./configuration.ts";
import { IdentityHttp } from "./http.ts";
import { decodeStatus, wireDate } from "./wire.ts";

function admissionSnapshot(facts: CentralAdmissionFacts) {
  return {
    authorityId: facts.authorityId,
    authorityIncarnation: facts.authorityIncarnation,
    accountId: facts.accountId,
    accountRevision: facts.accountRevision,
    securityEpoch: facts.securityEpoch,
    attachmentGeneration: facts.attachmentGeneration,
    authoritySessionId: facts.authoritySessionId,
    authenticatedAt: facts.authenticatedAt.getTime(),
    admissionExpiresAt: facts.admissionExpiresAt.getTime(),
    sessionDeadline: facts.sessionDeadline.getTime(),
  };
}

function sessionSnapshot(facts: CentralSessionFacts) {
  return Object.freeze({
    ...admissionSnapshot(facts),
    sessionId: facts.sessionId,
    tokenDigest: facts.tokenDigest,
    userId: facts.userId,
    bindingId: facts.bindingId,
    bindingRevision: facts.bindingRevision,
    createdAt: facts.createdAt.getTime(),
    expiresAt: facts.expiresAt.getTime(),
    revokedAt: facts.revokedAt?.getTime() ?? null,
  });
}

interface SessionEntry {
  pin: PinnedConsumerSession;
  readonly localDeadline: number;
  readonly facts: ReturnType<typeof sessionSnapshot>;
  active: boolean;
  refreshing?: Promise<void>;
}

/** No persisted row reconstructs this process-owned proof or extends its original deadline. */
export class IdentitySessionAuthority implements CentralSessionAuthorityPort {
  private readonly http: IdentityHttp;
  private readonly config: IdentitySessionConfiguration;
  private readonly policy: ConsumerEvidencePolicy;
  private readonly sessions = new Map<string, SessionEntry>();

  constructor(input: IdentitySessionConfiguration) {
    validateTiming(input);
    requireConfiguration(
      validIdentifier(input.policyId, 256) &&
        Number.isSafeInteger(input.localSessionMaxAgeMs) &&
        input.localSessionMaxAgeMs > 0 &&
        Number.isSafeInteger(input.maximumLiveSessions) &&
        input.maximumLiveSessions > 0 &&
        input.maximumLiveSessions <= 100_000,
    );
    this.config = Object.freeze({
      ...input,
      statusCredential: copyCredential(input.statusCredential),
    });
    this.policy = Object.freeze({
      clockInstanceId: randomUUID(),
      consumerId: input.consumerId,
      policyId: input.policyId,
      maximumStatusAgeMs: input.maximumStatusAgeMs,
      clockUncertaintyMs: input.clockUncertaintyMs,
    });
    this.http = new IdentityHttp(this.config);
  }

  private live(entry: SessionEntry, status = true): boolean {
    const now = performance.now();
    return (
      !this.http.closed &&
      now < entry.localDeadline &&
      now < entry.pin.proofDeadlineMonotonicMs &&
      (!status || now < entry.pin.statusDeadlineMonotonicMs) &&
      Date.now() < entry.facts.expiresAt
    );
  }

  private sweep(): void {
    for (const [digest, entry] of this.sessions)
      if (!this.live(entry, false)) this.sessions.delete(digest);
  }

  async resolve(accessToken: string): Promise<CentralResolvedAdmission> {
    if (!validIdentifier(accessToken, 8_192))
      throw new IdentityIntegrationFailure("denied");
    const startedWall = Date.now();
    const origin = {
      clockInstanceId: this.policy.clockInstanceId,
      firstAttemptStartedMonotonicMs: performance.now(),
    };
    const idempotencyKey = randomUUID();
    const response = await this.http.run((signal) =>
      this.http.identity.resolveSelf(
        { idempotencyKey },
        { signal, headers: { authorization: "Bearer " + accessToken } },
      ),
    );
    if (response.status === undefined || response.admission === undefined)
      throw new IdentityIntegrationFailure("invalid-evidence");
    const status = decodeStatus(response.status, this.config);
    const pin = pinConsumerSession(
      response,
      this.policy,
      origin,
      performance.now(),
    );
    if (
      status.observedAt.getTime() >
      Date.now() + this.config.clockUncertaintyMs
    )
      throw new IdentityIntegrationFailure("invalid-evidence");
    const localDeadline = Math.min(
      pin.proofDeadlineMonotonicMs,
      origin.firstAttemptStartedMonotonicMs + this.config.localSessionMaxAgeMs,
    );
    // SQL dates remain negative ceilings. Renewable status has its own live SDK deadline.
    const original = copyCentralAdmission({
      authorityId: this.config.authorityId,
      authorityIncarnation: this.config.authorityIncarnation,
      accountId: pin.accountId,
      accountRevision: pin.lastRevision,
      securityEpoch: pin.issuedSecurityEpoch,
      attachmentGeneration: pin.issuedAttachmentGeneration,
      authoritySessionId: pin.authoritySessionId,
      authenticatedAt: wireDate(response.admission.authenticatedAt),
      admissionExpiresAt: wireDate(response.admission.validUntil),
      sessionDeadline: new Date(
        Math.min(
          wireDate(response.admission.validUntil).getTime() -
            this.config.clockUncertaintyMs,
          startedWall + this.config.localSessionMaxAgeMs,
        ),
      ),
    });
    const snapshot = Object.freeze(admissionSnapshot(original));
    const valid = () =>
      !this.http.closed &&
      performance.now() <
        Math.min(localDeadline, pin.statusDeadlineMonotonicMs) &&
      Date.now() < snapshot.sessionDeadline;
    if (!valid()) throw new IdentityIntegrationFailure("denied");
    let reserved = false;
    return {
      facts: copyCentralAdmission(original),
      valid,
      reserve: (digest, facts) => {
        this.sweep();
        if (
          reserved ||
          !valid() ||
          !/^[0-9a-f]{64}$/u.test(digest) ||
          facts.tokenDigest !== digest ||
          facts.revokedAt !== null ||
          !isDeepStrictEqual(admissionSnapshot(facts), snapshot) ||
          facts.expiresAt.getTime() > snapshot.sessionDeadline ||
          facts.expiresAt.getTime() <= Date.now() ||
          this.sessions.has(digest)
        )
          throw new IdentityIntegrationFailure("denied");
        if (this.sessions.size >= this.config.maximumLiveSessions)
          throw new IdentityIntegrationFailure("capacity");
        reserved = true;
        const entry: SessionEntry = {
          pin,
          localDeadline,
          facts: sessionSnapshot(facts),
          active: false,
        };
        this.sessions.set(digest, entry);
        return this.reservation(digest, entry);
      },
    };
  }

  private reservation(
    digest: string,
    entry: SessionEntry,
  ): CentralSessionReservation {
    const discard = () => {
      if (this.sessions.get(digest) === entry) this.sessions.delete(digest);
    };
    const valid = () => this.sessions.get(digest) === entry && this.live(entry);
    return {
      valid,
      discard,
      activate: () => {
        if (!valid()) {
          discard();
          return false;
        }
        entry.active = true;
        return true;
      },
    };
  }

  /** Call before opening SQL. Only an existing live human pin can refresh status. */
  async prepare(digest: string): Promise<void> {
    this.sweep();
    const entry = this.sessions.get(digest);
    if (entry === undefined || !entry.active) return;
    const refreshMargin = Math.min(
      this.config.requestTimeoutMs,
      this.config.maximumStatusAgeMs / 2,
    );
    if (performance.now() < entry.pin.statusDeadlineMonotonicMs - refreshMargin)
      return;
    if (entry.refreshing !== undefined) return entry.refreshing;
    const refresh = this.refresh(digest, entry);
    entry.refreshing = refresh;
    try {
      await refresh;
    } finally {
      delete entry.refreshing;
    }
  }

  private async refresh(digest: string, entry: SessionEntry): Promise<void> {
    const requestStarted = performance.now();
    try {
      const result = await this.http.run(async (signal) => {
        const token = await this.http.credential(
          this.config.statusCredential,
          "identity.status:read",
          signal,
        );
        return this.http.identity.getAccountStatus(
          {
            account: {
              accountId: entry.pin.accountId,
              authorityIncarnation: this.config.authorityIncarnation,
            },
          },
          { signal, headers: { authorization: "Bearer " + token } },
        );
      });
      if (result.status === undefined)
        throw new IdentityIntegrationFailure("invalid-evidence");
      decodeStatus(result.status, this.config);
      const pin = observeConsumerStatus(
        entry.pin,
        result.status,
        this.policy,
        requestStarted,
        performance.now(),
      );
      if (this.sessions.get(digest) !== entry || !this.live(entry, false))
        throw new IdentityIntegrationFailure("denied");
      entry.pin = pin;
    } catch {
      if (this.sessions.get(digest) === entry) this.sessions.delete(digest);
      throw new IdentityIntegrationFailure("denied");
    }
  }

  use(
    digest: string,
    facts: CentralSessionFacts,
  ): CentralSessionUse | undefined {
    this.sweep();
    const entry = this.sessions.get(digest);
    if (entry === undefined || !entry.active) return undefined;
    if (!isDeepStrictEqual(entry.facts, sessionSnapshot(facts))) {
      this.sessions.delete(digest);
      return undefined;
    }
    if (!this.live(entry)) {
      // Status expiry alone keeps the proof for the refresh in prepare.
      if (!this.live(entry, false)) this.sessions.delete(digest);
      return undefined;
    }
    return {
      valid: () =>
        this.sessions.get(digest) === entry && entry.active && this.live(entry),
    };
  }

  forget(digest: string): void {
    this.sessions.delete(digest);
  }

  async close(): Promise<void> {
    this.sessions.clear();
    await this.http.close();
  }
}

export const createIdentitySessionAuthority = (
  config: IdentitySessionConfiguration,
): IdentitySessionAuthority => new IdentitySessionAuthority(config);
