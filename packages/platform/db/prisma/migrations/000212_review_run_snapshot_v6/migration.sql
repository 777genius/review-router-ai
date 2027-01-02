-- Additive admission staging only. Older versions retain their exact CHECK.
ALTER TABLE "ReviewRunAuthorization" DROP CONSTRAINT "ReviewRunAuthorization_runtime_snapshot_bound";
ALTER TABLE "ReviewRunAuthorization" ADD CONSTRAINT "ReviewRunAuthorization_runtime_snapshot_bound" CHECK (
 "runtimeSnapshotCanonicalJson" IS NULL OR (
  (octet_length("runtimeSnapshotCanonicalJson") BETWEEN 2 AND 32768 AND
   jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb) = 'object' AND
   "runtimeSnapshotCanonicalJson"::jsonb ->> 'snapshotVersion' IN ('1', '2', '3') AND
   ("runtimeSnapshotCanonicalJson"::jsonb ->> 'snapshotVersion' = '1' OR
    ("runtimeSnapshotCanonicalJson"::jsonb ->> 'snapshotVersion' = '3' AND NOT ("runtimeSnapshotCanonicalJson"::jsonb -> 'gateway' ? 'expectedAuthorizationEpoch')) OR
    CASE WHEN jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb #> '{gateway,expectedAuthorizationEpoch}') = 'number' AND ("runtimeSnapshotCanonicalJson"::jsonb #>> '{gateway,expectedAuthorizationEpoch}') ~ '^[1-9][0-9]{0,15}$'
    THEN ("runtimeSnapshotCanonicalJson"::jsonb #>> '{gateway,expectedAuthorizationEpoch}')::numeric BETWEEN 1 AND 9007199254740991 ELSE false END)) OR
  (octet_length("runtimeSnapshotCanonicalJson") BETWEEN 2 AND 131072 AND
   jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb) = 'object' AND
   "runtimeSnapshotCanonicalJson"::jsonb -> 'snapshotVersion' = '4'::jsonb AND
   NOT ("runtimeSnapshotCanonicalJson"::jsonb ?| ARRAY['agent', 'agentProfileDigest', 'gateway']) AND
   jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb -> 'reviewers') = 'array' AND
   jsonb_array_length("runtimeSnapshotCanonicalJson"::jsonb -> 'reviewers') BETWEEN 1 AND 16 AND
   jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb -> 'allocations') = 'array' AND
   jsonb_array_length("runtimeSnapshotCanonicalJson"::jsonb -> 'allocations') BETWEEN 1 AND 16) OR
  (octet_length("runtimeSnapshotCanonicalJson") BETWEEN 2 AND 262144 AND
   jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb) = 'object' AND
   "runtimeSnapshotCanonicalJson"::jsonb -> 'snapshotVersion' = '6'::jsonb AND
   "runtimeSnapshotCanonicalJson"::jsonb ?& ARRAY['snapshotVersion','baseSnapshotCanonicalJson','allocationId','totalRequests','discoveryMaxRequests','pairMaxRequests'] AND
   "runtimeSnapshotCanonicalJson"::jsonb - ARRAY['snapshotVersion','baseSnapshotCanonicalJson','allocationId','totalRequests','discoveryMaxRequests','pairMaxRequests'] = '{}'::jsonb AND
   jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb -> 'baseSnapshotCanonicalJson') = 'string' AND
   jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb -> 'allocationId') = 'string' AND
   jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb -> 'totalRequests') = 'number' AND
   jsonb_typeof("runtimeSnapshotCanonicalJson"::jsonb -> 'discoveryMaxRequests') = 'number' AND
   "runtimeSnapshotCanonicalJson"::jsonb -> 'pairMaxRequests' = '1'::jsonb AND
   CASE WHEN "runtimeSnapshotCanonicalJson"::jsonb ->> 'totalRequests' ~ '^[1-9][0-9]{0,4}$'
     AND "runtimeSnapshotCanonicalJson"::jsonb ->> 'discoveryMaxRequests' ~ '^[1-9][0-9]{0,4}$'
     THEN ("runtimeSnapshotCanonicalJson"::jsonb ->> 'totalRequests')::integer BETWEEN 2 AND 10000
       AND ("runtimeSnapshotCanonicalJson"::jsonb ->> 'discoveryMaxRequests')::integer + 1 = ("runtimeSnapshotCanonicalJson"::jsonb ->> 'totalRequests')::integer
     ELSE false END)
 ) IS TRUE);
