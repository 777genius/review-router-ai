-- Ordinary lifecycle receipts retain denial before binding and across process loss.
-- Consumer identity is immutable data on the account key, never a new lookup partition.
-- These records confer neither a positive session lease nor terminal closure authority.
CREATE TABLE "CentralLifecycleFloor" (
  "authorityId" VARCHAR(128) NOT NULL,
  "authorityIncarnation" VARCHAR(128) NOT NULL,
  "accountId" VARCHAR(128) NOT NULL,
  "consumerId" VARCHAR(128) NOT NULL,
  "accountRevision" BIGINT NOT NULL,
  "securityEpoch" BIGINT NOT NULL,
  "attachmentGeneration" BIGINT NOT NULL,
  "appliedAccountRevision" BIGINT,
  "eligibility" TEXT,
  "statusAccountRevision" BIGINT,
  "authenticationCutoff" TIMESTAMPTZ(3),
  "reattachmentCutoff" TIMESTAMPTZ(3),
  "statusObservedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  "factsRecordedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "CentralLifecycleFloor_pkey"
    PRIMARY KEY ("authorityId", "authorityIncarnation", "accountId"),
  CONSTRAINT "CentralLifecycleFloor_consumer_key"
    UNIQUE ("authorityId", "authorityIncarnation", "accountId", "consumerId"),
  CONSTRAINT "CentralLifecycleFloor_identity_check" CHECK (
    length(btrim("authorityId")) > 0 AND "authorityId" = btrim("authorityId")
    AND length(btrim("authorityIncarnation")) > 0
    AND "authorityIncarnation" = btrim("authorityIncarnation")
    AND "accountId" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND length(btrim("consumerId")) > 0 AND "consumerId" = btrim("consumerId")
  ),
  CONSTRAINT "CentralLifecycleFloor_counters_check" CHECK (
    "accountRevision" > 0 AND "securityEpoch" > 0 AND "attachmentGeneration" > 0
    AND ("appliedAccountRevision" IS NULL OR
      ("appliedAccountRevision" > 0 AND "appliedAccountRevision" <= "accountRevision"))
  ),
  CONSTRAINT "CentralLifecycleFloor_applied_check" CHECK (
    ("appliedAccountRevision" IS NULL AND "eligibility" IS NULL)
    OR ("appliedAccountRevision" IS NOT NULL AND "eligibility" IS NOT NULL
      AND "eligibility" IN ('active', 'suspended', 'closed'))
  ),
  CONSTRAINT "CentralLifecycleFloor_status_check" CHECK (
    ("statusAccountRevision" IS NULL AND "authenticationCutoff" IS NULL
      AND "reattachmentCutoff" IS NULL AND "statusObservedAt" IS NULL)
    OR ("statusAccountRevision" IS NOT NULL AND "appliedAccountRevision" IS NOT NULL
      AND "authenticationCutoff" IS NOT NULL AND "reattachmentCutoff" IS NOT NULL
      AND "statusObservedAt" IS NOT NULL AND "statusAccountRevision" > 0
      AND "statusAccountRevision" <= "appliedAccountRevision"
      AND "authenticationCutoff" >= TIMESTAMPTZ '1970-01-01 00:00:00+00'
      AND "reattachmentCutoff" >= TIMESTAMPTZ '1970-01-01 00:00:00+00'
      AND "statusObservedAt" > TIMESTAMPTZ '1970-01-01 00:00:00+00'
      AND "authenticationCutoff" <= "statusObservedAt"
      AND "reattachmentCutoff" <= "statusObservedAt")
  ),
  CONSTRAINT "CentralLifecycleFloor_recorded_check" CHECK (
    "createdAt" > TIMESTAMPTZ '1970-01-01 00:00:00+00'
    AND "factsRecordedAt" >= "createdAt"
  )
);

CREATE FUNCTION "guardCentralLifecycleFloor"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'central_lifecycle_floor_delete_forbidden';
  END IF;
  IF (NEW."authorityId", NEW."authorityIncarnation", NEW."accountId",
      NEW."consumerId", NEW."createdAt") IS DISTINCT FROM
     (OLD."authorityId", OLD."authorityIncarnation", OLD."accountId",
      OLD."consumerId", OLD."createdAt") THEN
    RAISE EXCEPTION 'central_lifecycle_floor_identity_immutable';
  END IF;
  IF NEW."accountRevision" < OLD."accountRevision"
    OR NEW."securityEpoch" < OLD."securityEpoch"
    OR NEW."attachmentGeneration" < OLD."attachmentGeneration"
    OR NEW."factsRecordedAt" < OLD."factsRecordedAt"
    OR (NEW."accountRevision" = OLD."accountRevision"
      AND (NEW."securityEpoch", NEW."attachmentGeneration") IS DISTINCT FROM
          (OLD."securityEpoch", OLD."attachmentGeneration"))
    OR (OLD."appliedAccountRevision" IS NOT NULL
      AND (NEW."appliedAccountRevision" IS NULL
        OR NEW."appliedAccountRevision" < OLD."appliedAccountRevision"))
    OR (NEW."appliedAccountRevision" = OLD."appliedAccountRevision"
      AND NEW."eligibility" IS DISTINCT FROM OLD."eligibility")
    OR (OLD."eligibility" = 'closed' AND NEW."eligibility" IS DISTINCT FROM 'closed')
  THEN
    RAISE EXCEPTION 'central_lifecycle_floor_regression';
  END IF;
  IF OLD."statusAccountRevision" IS NOT NULL AND (
    NEW."statusAccountRevision" IS NULL
    OR NEW."authenticationCutoff" IS NULL OR NEW."reattachmentCutoff" IS NULL
    OR NEW."statusObservedAt" IS NULL
    OR NEW."statusAccountRevision" < OLD."statusAccountRevision"
    OR NEW."authenticationCutoff" < OLD."authenticationCutoff"
    OR NEW."reattachmentCutoff" < OLD."reattachmentCutoff"
    OR NEW."statusObservedAt" < OLD."statusObservedAt"
    OR (NEW."statusAccountRevision" = OLD."statusAccountRevision"
      AND (NEW."authenticationCutoff", NEW."reattachmentCutoff") IS DISTINCT FROM
          (OLD."authenticationCutoff", OLD."reattachmentCutoff"))
  ) THEN
    RAISE EXCEPTION 'central_lifecycle_status_regression';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "CentralLifecycleFloor_immutable"
BEFORE UPDATE OR DELETE ON "CentralLifecycleFloor"
FOR EACH ROW EXECUTE FUNCTION "guardCentralLifecycleFloor"();

CREATE TABLE "CentralLifecycleInbox" (
  "authorityId" VARCHAR(128) NOT NULL,
  "authorityIncarnation" VARCHAR(128) NOT NULL,
  "eventId" VARCHAR(36) NOT NULL,
  "accountId" VARCHAR(128) NOT NULL,
  "consumerId" VARCHAR(128) NOT NULL,
  "contractName" TEXT NOT NULL,
  "contractVersion" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "accountRevision" BIGINT NOT NULL,
  "securityEpoch" BIGINT NOT NULL,
  "attachmentGeneration" BIGINT NOT NULL,
  "occurredAt" TIMESTAMPTZ(3) NOT NULL,
  "receivedAt" TIMESTAMPTZ(3) NOT NULL,
  "appliedAt" TIMESTAMPTZ(3),
  "appliedAccountRevision" BIGINT,
  CONSTRAINT "CentralLifecycleInbox_pkey"
    PRIMARY KEY ("authorityId", "authorityIncarnation", "eventId"),
  CONSTRAINT "CentralLifecycleInbox_floor_fkey"
    FOREIGN KEY ("authorityId", "authorityIncarnation", "accountId", "consumerId")
    REFERENCES "CentralLifecycleFloor"
      ("authorityId", "authorityIncarnation", "accountId", "consumerId")
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "CentralLifecycleInbox_contract_check" CHECK (
    "eventId" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND "contractName" = 'identity.account.lifecycle' AND "contractVersion" = 1
    AND "kind" IN ('attached', 'eligibility-changed')
    AND "accountRevision" > 0 AND "securityEpoch" > 0 AND "attachmentGeneration" > 0
    AND "occurredAt" > TIMESTAMPTZ '1970-01-01 00:00:00+00'
    AND "receivedAt" > TIMESTAMPTZ '1970-01-01 00:00:00+00'
  ),
  CONSTRAINT "CentralLifecycleInbox_applied_check" CHECK (
    ("appliedAt" IS NULL AND "appliedAccountRevision" IS NULL)
    OR ("appliedAt" IS NOT NULL AND "appliedAccountRevision" IS NOT NULL
      AND "appliedAt" >= "receivedAt" AND "appliedAccountRevision" >= "accountRevision")
  )
);

CREATE INDEX "CentralLifecycleInbox_pending_idx"
ON "CentralLifecycleInbox"
  ("authorityId", "authorityIncarnation", "consumerId", "appliedAt", "receivedAt");

CREATE FUNCTION "guardCentralLifecycleInbox"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'central_lifecycle_inbox_delete_forbidden';
  END IF;
  IF (NEW."authorityId", NEW."authorityIncarnation", NEW."eventId", NEW."accountId",
      NEW."consumerId", NEW."contractName", NEW."contractVersion", NEW."kind",
      NEW."accountRevision", NEW."securityEpoch", NEW."attachmentGeneration",
      NEW."occurredAt", NEW."receivedAt") IS DISTINCT FROM
     (OLD."authorityId", OLD."authorityIncarnation", OLD."eventId", OLD."accountId",
      OLD."consumerId", OLD."contractName", OLD."contractVersion", OLD."kind",
      OLD."accountRevision", OLD."securityEpoch", OLD."attachmentGeneration",
      OLD."occurredAt", OLD."receivedAt") THEN
    RAISE EXCEPTION 'central_lifecycle_inbox_envelope_immutable';
  END IF;
  IF OLD."appliedAt" IS NOT NULL AND
     (NEW."appliedAt", NEW."appliedAccountRevision") IS DISTINCT FROM
     (OLD."appliedAt", OLD."appliedAccountRevision") THEN
    RAISE EXCEPTION 'central_lifecycle_inbox_receipt_immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "CentralLifecycleInbox_immutable"
BEFORE UPDATE OR DELETE ON "CentralLifecycleInbox"
FOR EACH ROW EXECUTE FUNCTION "guardCentralLifecycleInbox"();
