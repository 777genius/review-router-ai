-- Additive only. No capability or provider dispatch is enabled here.
-- The API runtime is a trusted writer of execution/slot state. These table
-- protections prevent direct replacement; they are not a security boundary
-- against arbitrary SQL by a role that can delete and recreate the parent slot.
ALTER TYPE "ReviewTaskKindV2" ADD VALUE 'finding_pair_verification';

CREATE TABLE "ReviewFindingPairCommitmentV1" (
  "executionId" TEXT NOT NULL,
  "workSlotId" TEXT NOT NULL,
  "authorizationId" TEXT NOT NULL,
  "leaseId" TEXT NOT NULL,
  "fencingToken" BIGINT NOT NULL,
  "commitmentHash" TEXT NOT NULL,
  "commitmentCanonicalJson" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "retainUntil" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ReviewFindingPairCommitmentV1_pkey" PRIMARY KEY ("executionId", "workSlotId"),
  CONSTRAINT "ReviewFindingPairCommitmentV1_fence_check" CHECK ("fencingToken" >= 1),
  CONSTRAINT "ReviewFindingPairCommitmentV1_hash_check" CHECK ("commitmentHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "ReviewFindingPairCommitmentV1_size_check" CHECK (octet_length("commitmentCanonicalJson") <= 65536),
  CONSTRAINT "ReviewFindingPairCommitmentV1_slot_fkey" FOREIGN KEY ("executionId", "workSlotId") REFERENCES "ReviewExecutionWorkSlotV2" ("executionId", "workSlotId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ReviewFindingPairCommitmentV1_authorizationId_executionId_idx"
  ON "ReviewFindingPairCommitmentV1" ("authorizationId", "executionId");
CREATE INDEX "ReviewFindingPairCommitmentV1_retainUntil_idx"
  ON "ReviewFindingPairCommitmentV1" ("retainUntil");

CREATE FUNCTION "review_finding_pair_commitment_immutable"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Retention deletes the owning slot; the FK cascade invokes this trigger
  -- from inside PostgreSQL's referential action. Direct deletion would let a
  -- writer replace the bound pair set while the slot is still active.
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'finding_pair_commitment_immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "ReviewFindingPairCommitmentV1_immutable"
  BEFORE UPDATE OR DELETE ON "ReviewFindingPairCommitmentV1"
  FOR EACH ROW EXECUTE FUNCTION "review_finding_pair_commitment_immutable"();
