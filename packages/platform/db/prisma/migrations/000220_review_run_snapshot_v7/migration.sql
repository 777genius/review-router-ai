-- Additive closed staging format. Domain parsing checks the complete nested
-- canonical V6, producer attestation, reviewer selection and exact mappings.
DO $review_run_snapshot_v7$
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
    "runtimeSnapshotCanonicalJson"::jsonb -> 'snapshotVersion' = '7'::jsonb AND
    "runtimeSnapshotCanonicalJson"::jsonb ?& ARRAY['snapshotVersion','baseSnapshotCanonicalJson','routePolicyDigest','reviewerRoutes'] AND
    "runtimeSnapshotCanonicalJson"::jsonb - ARRAY['snapshotVersion','baseSnapshotCanonicalJson','routePolicyDigest','reviewerRoutes'] = '{}'::jsonb AND
    jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb -> 'baseSnapshotCanonicalJson') = 'string' AND
    "runtimeSnapshotCanonicalJson"::jsonb ->> 'routePolicyDigest' = 'e86c8eec7a46caab5f98096ce1730a21384f762c4a46a9748af901ae6aa9be09' AND
    CASE WHEN jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb -> 'reviewerRoutes') = 'array'
      THEN jsonb_array_length("runtimeSnapshotCanonicalJson"::jsonb -> 'reviewerRoutes') BETWEEN 1 AND 128
      ELSE false END
   ) IS TRUE);
 $sql$, legacy);
END
$review_run_snapshot_v7$;
