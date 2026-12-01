import assert from "node:assert/strict";
import { IdentityService } from "@agent-teams/identity-contracts";
import { timestampDate, type Timestamp } from "@bufbuild/protobuf/wkt";
import { createClient } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-node";
import {
  clockUncertaintyMilliseconds,
  identityOrigin,
  incarnation,
  localSessionMilliseconds,
} from "./config.ts";
import type { LiveProof, LiveProofs } from "./live-proof.ts";

export interface Admission {
  readonly accountId: string;
  readonly incarnation: string;
  readonly revision: bigint;
  readonly epoch: bigint;
  readonly generation: bigint;
  readonly authoritySessionId: string;
  readonly authenticatedAt: Date;
  readonly admissionExpiresAt: Date;
  readonly expiresAt: Date;
  readonly liveProof: LiveProof;
}

function date(value: Timestamp | undefined): Date {
  assert.ok(value !== undefined && value.seconds >= 0n);
  assert.ok(value.nanos >= 0 && value.nanos < 1_000_000_000);
  const result = timestampDate(value);
  assert.ok(Number.isFinite(result.getTime()));
  return result;
}

function positive(value: bigint): bigint {
  assert.ok(value > 0n && value <= 9_223_372_036_854_775_807n);
  return value;
}

/** Only a verified provider callback can supply this short-lived credential. */
export async function resolveAdmission(
  accessToken: string,
  proofs: LiveProofs,
): Promise<Admission> {
  const attempt = proofs.begin();
  const client = createClient(
    IdentityService,
    createConnectTransport({
      baseUrl: identityOrigin,
      httpVersion: "1.1",
      readMaxBytes: 16_384,
      writeMaxBytes: 16_384,
    }),
  );
  const result = await client.resolveSelf(
    { idempotencyKey: attempt.idempotencyKey },
    {
      headers: { authorization: `Bearer ${accessToken}` },
      timeoutMs: 5_000,
    },
  );
  const liveProof = proofs.pin(result, attempt);
  const { status, admission } = result;
  assert.ok(status?.account !== undefined && admission !== undefined);
  assert.equal(status.account.authorityIncarnation, incarnation);
  assert.match(
    status.account.accountId,
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
  );
  assert.ok(
    admission.authoritySessionId.length > 0 &&
      admission.authoritySessionId.length <= 256 &&
      admission.authoritySessionId === admission.authoritySessionId.trim(),
  );
  const authenticatedAt = date(admission.authenticatedAt);
  const admissionUntil = date(admission.validUntil);
  const now = Date.now();
  const observedAt = date(status.observedAt);
  assert.ok(
    observedAt.getTime() > 0 &&
      observedAt.getTime() <= now + clockUncertaintyMilliseconds,
  );
  assert.ok(
    authenticatedAt.getTime() > 0 &&
      authenticatedAt.getTime() <= now + clockUncertaintyMilliseconds,
  );
  // Persisted dates remain negative ceilings; only the retained live pin can
  // authorize use. Neither these dates nor a database row reconstruct its clock.
  const expiresAt = new Date(
    Math.min(
      date(status.validUntil).getTime() - clockUncertaintyMilliseconds,
      admissionUntil.getTime() - clockUncertaintyMilliseconds,
      attempt.startedWallMilliseconds + localSessionMilliseconds,
    ),
  );
  assert.ok(expiresAt.getTime() > Date.now() && proofs.live(liveProof));
  return {
    accountId: status.account.accountId,
    incarnation,
    revision: positive(status.accountRevision),
    epoch: positive(status.securityEpoch),
    generation: positive(status.attachmentGeneration),
    authoritySessionId: admission.authoritySessionId,
    authenticatedAt,
    admissionExpiresAt: admissionUntil,
    expiresAt,
    liveProof,
  };
}
