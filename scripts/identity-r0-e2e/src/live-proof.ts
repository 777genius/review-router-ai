import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  pinConsumerSession,
  type ConsumerEvidencePolicy,
  type ConsumerResolutionOrigin,
  type PinnedConsumerSession,
  type ResolveSelfResponse,
} from "@agent-teams/identity-contracts";
import type { CentralSessionFacts } from "@reviewrouter/features-auth/central-session";
import {
  authorityId,
  clockUncertaintyMilliseconds,
  consumerId,
  localSessionMilliseconds,
  policyId,
} from "./config.ts";

export interface ResolutionAttempt {
  readonly idempotencyKey: string;
  readonly startedWallMilliseconds: number;
  readonly origin: ConsumerResolutionOrigin;
}

export interface LiveProof {
  readonly pin: PinnedConsumerSession;
  readonly deadlineMonotonicMilliseconds: number;
}

export interface LiveUse {
  valid(): boolean;
}

export interface LiveReservation extends LiveUse {
  activate(): boolean;
  discard(): void;
}

type SessionFactsSnapshot = {
  readonly [Field in keyof CentralSessionFacts]: CentralSessionFacts[Field] extends Date
    ? number
    : CentralSessionFacts[Field] extends Date | null
      ? number | null
      : CentralSessionFacts[Field];
};

function factTime(value: Date): number {
  const time = value.getTime();
  assert.ok(Number.isSafeInteger(time) && time > 0);
  return time;
}

/** Compare immutable values across the framework realm, including every local denial fact. */
function snapshotFacts(facts: CentralSessionFacts): SessionFactsSnapshot {
  return Object.freeze({
    ...facts,
    authenticatedAt: factTime(facts.authenticatedAt),
    admissionExpiresAt: factTime(facts.admissionExpiresAt),
    sessionDeadline: factTime(facts.sessionDeadline),
    createdAt: factTime(facts.createdAt),
    expiresAt: factTime(facts.expiresAt),
    revokedAt: facts.revokedAt === null ? null : factTime(facts.revokedAt),
  });
}

interface Entry {
  readonly proof: LiveProof;
  readonly facts: SessionFactsSnapshot;
  active: boolean;
}

/** The Next TEST host owns this finite, nonpersisted proof clock and cache. */
export class LiveProofs {
  private readonly policy: ConsumerEvidencePolicy = Object.freeze({
    clockInstanceId: randomUUID(),
    consumerId,
    policyId,
    maximumStatusAgeMs: 60_000,
    clockUncertaintyMs: clockUncertaintyMilliseconds,
  });
  private readonly attempts = new WeakSet<ResolutionAttempt>();
  private readonly proofs = new WeakSet<LiveProof>();
  private readonly sessions = new Map<string, Entry>();

  begin(): ResolutionAttempt {
    const origin = Object.freeze({
      clockInstanceId: this.policy.clockInstanceId,
      firstAttemptStartedMonotonicMs: performance.now(),
    });
    const attempt = Object.freeze({
      idempotencyKey: randomUUID(),
      startedWallMilliseconds: Date.now(),
      origin,
    });
    this.attempts.add(attempt);
    return attempt;
  }

  pin(response: ResolveSelfResponse, attempt: ResolutionAttempt): LiveProof {
    assert.ok(
      this.attempts.has(attempt),
      "The original logical operation is required",
    );
    const received = performance.now();
    const pin = pinConsumerSession(
      response,
      this.policy,
      attempt.origin,
      received,
    );
    const proof = Object.freeze({
      pin,
      deadlineMonotonicMilliseconds: Math.min(
        pin.proofDeadlineMonotonicMs,
        pin.statusDeadlineMonotonicMs,
        attempt.origin.firstAttemptStartedMonotonicMs +
          localSessionMilliseconds,
      ),
    });
    assert.ok(received < proof.deadlineMonotonicMilliseconds);
    this.proofs.add(proof);
    return proof;
  }

  live(proof: LiveProof): boolean {
    return (
      this.proofs.has(proof) &&
      proof.pin.clockInstanceId === this.policy.clockInstanceId &&
      performance.now() < proof.deadlineMonotonicMilliseconds
    );
  }

  private sweep(): void {
    for (const [digest, entry] of this.sessions) {
      if (!this.live(entry.proof) || entry.facts.expiresAt <= Date.now())
        this.sessions.delete(digest);
    }
  }

  reserve(
    digest: string,
    facts: CentralSessionFacts,
    proof: LiveProof,
  ): LiveReservation {
    this.sweep();
    assert.ok(
      this.live(proof),
      "Expired or foreign runtime proof cannot issue a session",
    );
    assert.equal(facts.tokenDigest, digest);
    assert.equal(facts.authorityId, authorityId);
    assert.equal(facts.accountId, proof.pin.accountId);
    assert.equal(facts.authorityIncarnation, proof.pin.authorityIncarnation);
    assert.equal(facts.accountRevision, proof.pin.lastRevision);
    assert.equal(facts.securityEpoch, proof.pin.issuedSecurityEpoch);
    assert.equal(
      facts.attachmentGeneration,
      proof.pin.issuedAttachmentGeneration,
    );
    assert.equal(facts.authoritySessionId, proof.pin.authoritySessionId);
    assert.equal(
      facts.authenticatedAt.getTime(),
      proof.pin.proofAuthenticatedAtMs,
    );
    assert.equal(facts.revokedAt, null);
    assert.ok(
      !this.sessions.has(digest) && this.sessions.size < 32,
      "The fixed TEST live-proof capacity is exhausted",
    );
    const entry: Entry = {
      proof,
      facts: snapshotFacts(facts),
      active: false,
    };
    this.sessions.set(digest, entry);
    const discard = (): void => {
      if (this.sessions.get(digest) === entry) this.sessions.delete(digest);
    };
    const valid = (): boolean => {
      const current =
        this.sessions.get(digest) === entry &&
        this.live(proof) &&
        entry.facts.expiresAt > Date.now();
      if (!current) discard();
      return current;
    };
    return {
      valid,
      discard,
      activate: () => {
        if (!valid()) return false;
        entry.active = true;
        return true;
      },
    };
  }

  use(digest: string, facts: CentralSessionFacts): LiveUse | undefined {
    this.sweep();
    const entry = this.sessions.get(digest);
    if (
      entry === undefined ||
      !entry.active ||
      !isDeepStrictEqual(entry.facts, snapshotFacts(facts))
    ) {
      if (entry !== undefined && entry.active) this.sessions.delete(digest);
      return undefined;
    }
    return {
      valid: () =>
        this.sessions.get(digest) === entry &&
        entry.active &&
        this.live(entry.proof) &&
        entry.facts.expiresAt > Date.now(),
    };
  }

  forget(digest: string): void {
    this.sessions.delete(digest);
  }
}
