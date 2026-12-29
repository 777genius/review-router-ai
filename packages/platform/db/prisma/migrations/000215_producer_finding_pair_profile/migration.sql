-- Rollout is migration-first: the new Prisma client selects this column in
-- existing producer reads even when pair verification is disabled.
ALTER TABLE "ProducerRelease" ADD COLUMN "findingPairProfile" JSONB;
ALTER TABLE "ProducerRelease" ADD CONSTRAINT "ProducerRelease_finding_pair_profile_check" CHECK (
 "findingPairProfile" IS NULL OR (
  jsonb_typeof("findingPairProfile") = 'object' AND
  "findingPairProfile" ?& ARRAY['extensionId','descriptorDigest','policyDigest','outputSchemaDigest'] AND
  "findingPairProfile" - ARRAY['extensionId','descriptorDigest','policyDigest','outputSchemaDigest'] = '{}'::jsonb AND
  jsonb_typeof("findingPairProfile" -> 'extensionId') = 'string' AND
  jsonb_typeof("findingPairProfile" -> 'descriptorDigest') = 'string' AND
  jsonb_typeof("findingPairProfile" -> 'policyDigest') = 'string' AND
  jsonb_typeof("findingPairProfile" -> 'outputSchemaDigest') = 'string' AND
  "findingPairProfile" ->> 'extensionId' = 'finding-pair-verification.v1' AND
  "findingPairProfile" ->> 'descriptorDigest' = 'sha256:ff8eec6a34a79c31558c559298f772582669a74aa6879b1a3defc726885d850d' AND
  "findingPairProfile" ->> 'policyDigest' ~ '^[a-f0-9]{64}$' AND
  "findingPairProfile" ->> 'outputSchemaDigest' ~ '^[a-f0-9]{64}$'
 ) IS TRUE);
CREATE FUNCTION review_producer_finding_pair_profile_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW."findingPairProfile" IS DISTINCT FROM OLD."findingPairProfile" THEN
  RAISE EXCEPTION 'producer_finding_pair_profile_immutable' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER "ProducerRelease_finding_pair_profile_immutable" BEFORE UPDATE ON "ProducerRelease"
FOR EACH ROW EXECUTE FUNCTION review_producer_finding_pair_profile_immutable();
