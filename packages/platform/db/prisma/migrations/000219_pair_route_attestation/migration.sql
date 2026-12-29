-- Forward-only: retain the exact legacy profile branch and admit an explicit
-- producer-attested route policy. The existing immutable trigger stays in force.
-- Rollout order: apply migrations first, update every reader to understand the
-- route-attested profile and V7, then (and only then) permit V2/V7 writes.
-- Old readers reject the new profile; these migrations do not enable writes.
DO $pair_route_profile$
DECLARE legacy text;
BEGIN
 SELECT pg_catalog.pg_get_expr(c.conbin, c.conrelid) INTO legacy
 FROM pg_catalog.pg_constraint c
 WHERE c.conrelid = 'public."ProducerRelease"'::regclass
   AND c.conname = 'ProducerRelease_finding_pair_profile_check';
 IF legacy IS NULL THEN RAISE EXCEPTION 'producer_pair_profile_check_missing'; END IF;
 EXECUTE 'ALTER TABLE public."ProducerRelease" DROP CONSTRAINT "ProducerRelease_finding_pair_profile_check"';
 EXECUTE format($sql$
   ALTER TABLE public."ProducerRelease" ADD CONSTRAINT "ProducerRelease_finding_pair_profile_check" CHECK (
    (%s) OR (
      jsonb_typeof("findingPairProfile") = 'object' AND
      "findingPairProfile" ?& ARRAY['extensionId','descriptorDigest','policyDigest','outputSchemaDigest','routePolicyVersion','routePolicyDigest'] AND
      "findingPairProfile" - ARRAY['extensionId','descriptorDigest','policyDigest','outputSchemaDigest','routePolicyVersion','routePolicyDigest'] = '{}'::jsonb AND
      "findingPairProfile" ->> 'extensionId' = 'finding-pair-verification.v1' AND
      "findingPairProfile" ->> 'descriptorDigest' = 'sha256:ff8eec6a34a79c31558c559298f772582669a74aa6879b1a3defc726885d850d' AND
      jsonb_typeof("findingPairProfile" -> 'policyDigest') = 'string' AND "findingPairProfile" ->> 'policyDigest' ~ '^[a-f0-9]{64}$' AND
      jsonb_typeof("findingPairProfile" -> 'outputSchemaDigest') = 'string' AND "findingPairProfile" ->> 'outputSchemaDigest' ~ '^[a-f0-9]{64}$' AND
      "findingPairProfile" -> 'routePolicyVersion' = '1'::jsonb AND
      "findingPairProfile" ->> 'routePolicyDigest' = 'e86c8eec7a46caab5f98096ce1730a21384f762c4a46a9748af901ae6aa9be09'
    ) IS TRUE);
 $sql$, legacy);
END
$pair_route_profile$;
