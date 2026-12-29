-- Private building block only: this table does not authorize a model call or
-- enforce an allocation budget. All V6 public admission remains disabled.
-- Trusted-runtime boundary: runtime roles can delete an authorization/slot and
-- cascade this row. Direct marker DELETE is revoked only after the matching
-- canonical ACL is applied; older ACL revisions can restore blanket grants.
-- Do not activate until migration-first rollout and all ACL writers are fenced.
CREATE TABLE "ReviewGatewayV3ForwardFence" (
  "authorizationId" TEXT NOT NULL,
  "executionId" TEXT NOT NULL,
  "workSlotId" TEXT NOT NULL,
  "attemptOrdinal" INTEGER NOT NULL CHECK ("attemptOrdinal" = 1),
  "requestOrdinal" INTEGER NOT NULL CHECK ("requestOrdinal" BETWEEN 1 AND 10000),
  "dispatchId" TEXT NOT NULL,
  "claimCanonicalJson" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'reserved' CHECK ("state" IN ('reserved', 'forward_started')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "forwardStartedAt" TIMESTAMP(3),
  PRIMARY KEY ("executionId", "workSlotId", "attemptOrdinal", "requestOrdinal"),
  UNIQUE ("authorizationId", "dispatchId"),
  FOREIGN KEY ("authorizationId") REFERENCES "ReviewRunAuthorization" ("authorizationId") ON DELETE CASCADE,
  FOREIGN KEY ("executionId", "workSlotId") REFERENCES "ReviewExecutionWorkSlotV2" ("executionId", "workSlotId") ON DELETE CASCADE,
  CHECK (("state" = 'reserved' AND "forwardStartedAt" IS NULL) OR ("state" = 'forward_started' AND "forwardStartedAt" IS NOT NULL))
);

CREATE FUNCTION review_gateway_v3_forward_fence_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."authorizationId" IS DISTINCT FROM OLD."authorizationId"
     OR NEW."executionId" IS DISTINCT FROM OLD."executionId"
     OR NEW."workSlotId" IS DISTINCT FROM OLD."workSlotId"
     OR NEW."attemptOrdinal" IS DISTINCT FROM OLD."attemptOrdinal"
     OR NEW."requestOrdinal" IS DISTINCT FROM OLD."requestOrdinal"
     OR NEW."dispatchId" IS DISTINCT FROM OLD."dispatchId"
     OR NEW."claimCanonicalJson" IS DISTINCT FROM OLD."claimCanonicalJson"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
     OR OLD."state" <> 'reserved' OR NEW."state" <> 'forward_started'
     OR NEW."forwardStartedAt" IS NULL THEN
    RAISE EXCEPTION 'review_gateway_v3_forward_fence_immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ReviewGatewayV3ForwardFence_immutable"
BEFORE UPDATE ON "ReviewGatewayV3ForwardFence"
FOR EACH ROW EXECUTE FUNCTION review_gateway_v3_forward_fence_update();
