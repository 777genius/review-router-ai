import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  AccountEligibility,
  AdmissionProfile,
  IdentityService,
} from "@agent-teams/identity-contracts";
import { timestampDate, type Timestamp } from "@bufbuild/protobuf/wkt";
import { createClient } from "@connectrpc/connect";
import { createConnectTransport } from "@connectrpc/connect-node";
import {
  consumerId,
  clockUncertaintyMilliseconds,
  identityOrigin,
  incarnation,
  localSessionMilliseconds,
  policyId,
} from "./config.ts";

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
): Promise<Admission> {
  const started = Date.now();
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
    { idempotencyKey: randomUUID() },
    {
      headers: { authorization: `Bearer ${accessToken}` },
      timeoutMs: 5_000,
    },
  );
  const { status, admission } = result;
  assert.ok(status !== undefined && admission !== undefined);
  assert.ok(status.account !== undefined);
  assert.equal(status.account.authorityIncarnation, incarnation);
  assert.match(
    status.account.accountId,
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
  );
  assert.equal(status.consumerId, consumerId);
  assert.equal(status.eligibility, AccountEligibility.ACTIVE);
  assert.equal(admission.profile, AdmissionProfile.PROVIDER_SESSION_CONTROL_V1);
  assert.equal(admission.policyId, policyId);
  assert.equal(admission.policyVersion, 1);
  assert.ok(
    admission.authoritySessionId.length > 0 &&
      admission.authoritySessionId.length <= 256 &&
      admission.authoritySessionId === admission.authoritySessionId.trim(),
  );
  const now = Date.now();
  const observedAt = date(status.observedAt);
  const statusUntil = date(status.validUntil);
  const authenticatedAt = date(admission.authenticatedAt);
  const admissionUntil = date(admission.validUntil);
  assert.ok(
    observedAt.getTime() > 0 &&
      observedAt.getTime() <= now + clockUncertaintyMilliseconds,
  );
  assert.ok(statusUntil.getTime() > observedAt.getTime());
  assert.ok(statusUntil.getTime() - observedAt.getTime() <= 60_000);
  assert.ok(
    authenticatedAt.getTime() > 0 &&
      authenticatedAt.getTime() <= now + clockUncertaintyMilliseconds,
  );
  for (const cutoff of [
    status.authenticationCutoff,
    status.reattachmentCutoff,
  ]) {
    assert.ok(
      cutoff === undefined ||
        authenticatedAt.getTime() >
          date(cutoff).getTime() + clockUncertaintyMilliseconds,
    );
  }
  const expiresAt = new Date(
    Math.min(
      statusUntil.getTime() - clockUncertaintyMilliseconds,
      admissionUntil.getTime() - clockUncertaintyMilliseconds,
      started + localSessionMilliseconds,
    ),
  );
  assert.ok(expiresAt.getTime() > now);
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
  };
}
