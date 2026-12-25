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
  type CentralSessionRenewalClaim,
  type CentralSessionRenewalStorePort,
  type CentralSessionAuthorityPort,
  type CentralSessionFacts,
  type CentralSessionReservation,
  type CentralSessionUse,
} from "../../central-session";
import {
  copyCredential,
  IdentityIntegrationFailure,
  requireConfiguration,
  validIdentifier,
  validateTiming,
  type IdentityCredential,
  type IdentitySessionConfiguration,
} from "./configuration";
import { IdentityHttp } from "./http";
import { decodeStatus, wireDate } from "./wire";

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

/** What a renewal never changes; the deadlines are checked by proof and SQL. */
function sessionSnapshot(facts: CentralSessionFacts) {
  return Object.freeze({
    authorityId: facts.authorityId,
    authorityIncarnation: facts.authorityIncarnation,
    accountId: facts.accountId,
    securityEpoch: facts.securityEpoch,
    attachmentGeneration: facts.attachmentGeneration,
    authoritySessionId: facts.authoritySessionId,
    authenticatedAt: facts.authenticatedAt.getTime(),
    sessionId: facts.sessionId,
    tokenDigest: facts.tokenDigest,
    userId: facts.userId,
    bindingId: facts.bindingId,
    bindingRevision: facts.bindingRevision,
    createdAt: facts.createdAt.getTime(),
    revokedAt: facts.revokedAt?.getTime() ?? null,
  });
}

interface SessionEntry {
  pin: PinnedConsumerSession;
  localDeadline: number;
  expiresAt: number;
  readonly facts: ReturnType<typeof sessionSnapshot>;
  active: boolean;
  refreshing?: Promise<void>;
}

/** The human sign-in client that obtained the stored refresh tokens. */
export interface IdentitySignInClient {
  readonly client: IdentityCredential;
  /**
   * Turns on server-side renewal with Identity's one-time refresh tokens.
   * Without it, stored tokens can still be ended at Identity.
   */
  readonly renewalStore?: CentralSessionRenewalStorePort;
}

interface SessionRenewal {
  readonly store: CentralSessionRenewalStorePort;
  readonly client: IdentityCredential;
}

/** Renew this long before a proof ends, while the session still works. */
const renewalMarginMs = 60_000;
const claimPollMs = 100;

const denied = (error: unknown): boolean =>
  error instanceof IdentityIntegrationFailure && error.reason === "denied";

/**
 * No persisted row reconstructs this process-owned proof or extends its original
 * deadline; only a new Identity answer for the same sign-in does.
 */
export class IdentitySessionAuthority implements CentralSessionAuthorityPort {
  private readonly http: IdentityHttp;
  private readonly config: IdentitySessionConfiguration;
  private readonly policy: ConsumerEvidencePolicy;
  private readonly sessions = new Map<string, SessionEntry>();
  private readonly renewing = new Map<string, Promise<void>>();
  private readonly signInClient: IdentityCredential | undefined;
  private readonly renewal: SessionRenewal | undefined;

  constructor(
    input: IdentitySessionConfiguration,
    signIn?: IdentitySignInClient,
  ) {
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
    if (signIn === undefined) return;
    const client = copyCredential(signIn.client);
    this.signInClient = client;
    if (signIn.renewalStore !== undefined)
      this.renewal = { store: signIn.renewalStore, client };
  }

  private live(entry: SessionEntry, status = true): boolean {
    const now = performance.now();
    return (
      !this.http.closed &&
      now < entry.localDeadline &&
      now < entry.pin.proofDeadlineMonotonicMs &&
      (!status || now < entry.pin.statusDeadlineMonotonicMs) &&
      Date.now() < entry.expiresAt
    );
  }

  private sweep(): void {
    for (const [digest, entry] of this.sessions)
      if (!this.live(entry, false)) this.sessions.delete(digest);
  }

  private async admit(accessToken: string) {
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
    return { pin, localDeadline, original, snapshot, valid };
  }

  async resolve(accessToken: string): Promise<CentralResolvedAdmission> {
    const { pin, localDeadline, original, snapshot, valid } =
      await this.admit(accessToken);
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
          expiresAt: facts.expiresAt.getTime(),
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

  /** Call before opening SQL. Only a live human pin can refresh status. */
  async prepare(digest: string): Promise<void> {
    this.sweep();
    if (this.renewal !== undefined && !this.lasts(digest)) {
      try {
        await this.renewOnce(digest, this.renewal);
      } catch (error) {
        // The current proof stays usable until its own end.
        const current = this.sessions.get(digest);
        if (!current?.active || !this.live(current, false)) throw error;
      }
    }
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

  private lasts(digest: string): boolean {
    const entry = this.sessions.get(digest);
    return (
      entry !== undefined &&
      entry.active &&
      performance.now() + renewalMarginMs <
        Math.min(entry.localDeadline, entry.pin.proofDeadlineMonotonicMs)
    );
  }

  private renewOnce(digest: string, renewal: SessionRenewal): Promise<void> {
    const running = this.renewing.get(digest);
    if (running !== undefined) return running;
    const work = this.renew(digest, renewal).finally(() =>
      this.renewing.delete(digest),
    );
    this.renewing.set(digest, work);
    return work;
  }

  private async claim(
    digest: string,
    { store }: SessionRenewal,
  ): Promise<CentralSessionRenewalClaim | null> {
    const deadline = performance.now() + this.config.requestTimeoutMs;
    for (;;) {
      const claim = await store.claimRenewal(digest);
      if (claim !== "busy") return claim;
      if (performance.now() >= deadline)
        throw new IdentityIntegrationFailure("unavailable");
      await new Promise((resolve) => setTimeout(resolve, claimPollMs));
    }
  }

  /** Resolves without a live proof when the session is over; rejects on outages. */
  private async renew(digest: string, renewal: SessionRenewal): Promise<void> {
    const { store, client } = renewal;
    const claim = await this.claim(digest, renewal);
    if (claim === null) return;
    let rotated;
    try {
      rotated = await this.http.run((signal) =>
        this.http.refresh(client, claim.refreshToken, signal),
      );
    } catch (error) {
      if (denied(error)) {
        this.sessions.delete(digest);
        return store.endRenewal(digest);
      }
      await store.releaseRenewal(digest, claim.claimedUntil);
      throw error;
    }
    // The old token is spent: keep the new one before anything else can fail.
    if (
      !(await store.saveRenewal(
        digest,
        claim.claimedUntil,
        rotated.refreshToken,
      ))
    )
      return;
    let admitted;
    try {
      admitted = await this.admit(rotated.accessToken);
    } catch (error) {
      if (!denied(error)) throw error;
      // Signed out for now. Identity's own lifecycle event ends the session; a
      // passing refusal, such as a signing key change, must not.
      this.sessions.delete(digest);
      return;
    }
    const facts = await store.renewSession(digest, admitted.original);
    if (facts === null) return;
    const renewed = {
      pin: admitted.pin,
      localDeadline: admitted.localDeadline,
      expiresAt: facts.expiresAt.getTime(),
    };
    const entry = this.sessions.get(digest);
    // Requests already using this session keep it through the same entry.
    if (
      entry?.active &&
      isDeepStrictEqual(entry.facts, sessionSnapshot(facts))
    ) {
      Object.assign(entry, renewed);
      return;
    }
    if (this.sessions.size >= this.config.maximumLiveSessions)
      throw new IdentityIntegrationFailure("capacity");
    this.sessions.set(digest, {
      ...renewed,
      facts: sessionSnapshot(facts),
      active: true,
    });
  }

  private async refresh(digest: string, entry: SessionEntry): Promise<void> {
    const requestStarted = performance.now();
    const refreshed = entry.pin;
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
        refreshed,
        result.status,
        this.policy,
        requestStarted,
        performance.now(),
      );
      // A renewal brought newer evidence meanwhile.
      if (entry.pin !== refreshed) return;
      if (this.sessions.get(digest) !== entry || !this.live(entry, false))
        throw new IdentityIntegrationFailure("denied");
      entry.pin = pin;
    } catch {
      if (entry.pin !== refreshed) return;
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

  async endSignIn(refreshToken: string): Promise<void> {
    const client = this.signInClient;
    if (client === undefined) return;
    await this.http.run((signal) =>
      this.http.endSignIn(client, refreshToken, signal),
    );
  }

  async close(): Promise<void> {
    this.sessions.clear();
    await this.http.close();
  }
}

export const createIdentitySessionAuthority = (
  config: IdentitySessionConfiguration,
  signIn?: IdentitySignInClient,
): IdentitySessionAuthority => new IdentitySessionAuthority(config, signIn);
