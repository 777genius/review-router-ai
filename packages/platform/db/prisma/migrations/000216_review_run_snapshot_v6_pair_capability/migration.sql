-- Preserve the exact installed historical CHECK, including pre-existing V6
-- staging rows. Capability-bearing V6 rows are additive and remain runtime-disabled.
DO $review_run_snapshot_v6_pair_capability$
DECLARE legacy text;
BEGIN
 SELECT pg_catalog.pg_get_expr(c.conbin, c.conrelid) INTO legacy
 FROM pg_catalog.pg_constraint c
 WHERE c.conrelid = 'public."ReviewRunAuthorization"'::regclass
   AND c.conname = 'ReviewRunAuthorization_runtime_snapshot_bound';
 IF legacy IS NULL THEN RAISE EXCEPTION 'review_run_snapshot_bound_missing'; END IF;
 EXECUTE 'ALTER TABLE public."ReviewRunAuthorization" DROP CONSTRAINT "ReviewRunAuthorization_runtime_snapshot_bound"';
 EXECUTE format($sql$
  ALTER TABLE public."ReviewRunAuthorization" ADD CONSTRAINT "ReviewRunAuthorization_runtime_snapshot_bound" CHECK (
   (%s) OR (
    octet_length("runtimeSnapshotCanonicalJson") BETWEEN 2 AND 262144 AND
    jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb) = 'object' AND
    "runtimeSnapshotCanonicalJson"::jsonb -> 'snapshotVersion' = '6'::jsonb AND
    "runtimeSnapshotCanonicalJson"::jsonb ?& ARRAY['snapshotVersion','baseSnapshotCanonicalJson','allocationId','totalRequests','nonPairMaxRequests','pairMaxRequests','pairCapability'] AND
    "runtimeSnapshotCanonicalJson"::jsonb - ARRAY['snapshotVersion','baseSnapshotCanonicalJson','allocationId','totalRequests','nonPairMaxRequests','pairMaxRequests','pairCapability'] = '{}'::jsonb AND
    jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb -> 'baseSnapshotCanonicalJson') = 'string' AND
    jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb -> 'allocationId') = 'string' AND
    jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb -> 'pairCapability') = 'object' AND
    jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb -> 'totalRequests') = 'number' AND
    jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb -> 'nonPairMaxRequests') = 'number' AND
    "runtimeSnapshotCanonicalJson"::jsonb -> 'pairMaxRequests' = '1'::jsonb AND
    CASE WHEN "runtimeSnapshotCanonicalJson"::jsonb ->> 'totalRequests' ~ '^[1-9][0-9]{0,4}$'
      AND "runtimeSnapshotCanonicalJson"::jsonb ->> 'nonPairMaxRequests' ~ '^[1-9][0-9]{0,4}$'
      THEN ("runtimeSnapshotCanonicalJson"::jsonb ->> 'totalRequests')::integer BETWEEN 2 AND 10000
       AND ("runtimeSnapshotCanonicalJson"::jsonb ->> 'nonPairMaxRequests')::integer + 1 = ("runtimeSnapshotCanonicalJson"::jsonb ->> 'totalRequests')::integer
      ELSE false END
   ) IS TRUE);
 $sql$, legacy);
END
$review_run_snapshot_v6_pair_capability$;
