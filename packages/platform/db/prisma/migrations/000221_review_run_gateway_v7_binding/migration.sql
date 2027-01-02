-- V7 reuses the V6 allocation guard after one versioned unwrap.
CREATE OR REPLACE FUNCTION review_run_gateway_allocation_execution_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent "ReviewRunAuthorization"%ROWTYPE; snapshot jsonb; allocation jsonb; selected jsonb; caps jsonb; cap_name text; matches integer; envelope jsonb; primary_allocation text; primary_caps jsonb;
BEGIN
 IF TG_OP = 'DELETE' THEN
  IF EXISTS (SELECT 1 FROM "ReviewRunAuthorization" WHERE "authorizationId" = OLD."authorizationId") THEN
   RAISE EXCEPTION 'review_run_gateway_allocation_execution_delete_forbidden' USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
 END IF;
 IF TG_OP = 'UPDATE' THEN
  IF ROW(NEW."authorizationId", NEW."allocationId", NEW."gatewayExecutionCanonicalJson", NEW."createdAt") IS DISTINCT FROM
     ROW(OLD."authorizationId", OLD."allocationId", OLD."gatewayExecutionCanonicalJson", OLD."createdAt") OR
     (OLD."cleanupCompletedAt" IS NOT NULL AND NEW."cleanupCompletedAt" IS DISTINCT FROM OLD."cleanupCompletedAt") THEN
   RAISE EXCEPTION 'review_run_gateway_allocation_execution_immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO parent FROM "ReviewRunAuthorization" WHERE "authorizationId" = NEW."authorizationId" FOR UPDATE;
 IF NOT FOUND OR parent."state" <> 'active' OR parent."expiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC') OR parent."maxExpiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC') OR NEW."cleanupCompletedAt" IS NOT NULL THEN
  RAISE EXCEPTION 'review_run_gateway_allocation_parent_not_live' USING ERRCODE = '23514';
 END IF;
 snapshot := parent."runtimeSnapshotCanonicalJson"::jsonb;
 -- V7 is closed staging. Unwrap only its checked V6 base; the existing V6/V4
 -- allocation checks below remain byte-for-byte unchanged.
 IF snapshot -> 'snapshotVersion' = '7'::jsonb THEN
  IF jsonb_typeof(snapshot -> 'baseSnapshotCanonicalJson') IS DISTINCT FROM 'string' THEN
   RAISE EXCEPTION 'review_run_gateway_allocation_v7_invalid' USING ERRCODE = '23514';
  END IF;
  snapshot := (snapshot ->> 'baseSnapshotCanonicalJson')::jsonb;
  IF snapshot -> 'snapshotVersion' IS DISTINCT FROM '6'::jsonb THEN
   RAISE EXCEPTION 'review_run_gateway_allocation_v7_invalid' USING ERRCODE = '23514';
  END IF;
 END IF;
 IF snapshot -> 'snapshotVersion' = '6'::jsonb THEN
  envelope := snapshot;
  IF jsonb_typeof(envelope -> 'baseSnapshotCanonicalJson') IS DISTINCT FROM 'string' THEN
   RAISE EXCEPTION 'review_run_gateway_allocation_v6_invalid' USING ERRCODE = '23514';
  END IF;
  snapshot := (envelope ->> 'baseSnapshotCanonicalJson')::jsonb;
  IF snapshot -> 'snapshotVersion' IS DISTINCT FROM '4'::jsonb OR jsonb_typeof(snapshot -> 'reviewers') IS DISTINCT FROM 'array' OR jsonb_typeof(snapshot -> 'allocations') IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'review_run_gateway_allocation_v6_invalid' USING ERRCODE = '23514';
  END IF;
  SELECT count(*), min(item #>> '{transport,allocationId}') INTO matches, primary_allocation
  FROM jsonb_array_elements(snapshot -> 'reviewers') item WHERE item ->> 'reviewerId' = snapshot ->> 'primaryReviewerId';
  IF matches <> 1 OR primary_allocation IS DISTINCT FROM envelope ->> 'allocationId' THEN
   RAISE EXCEPTION 'review_run_gateway_allocation_v6_invalid' USING ERRCODE = '23514';
  END IF;
  SELECT count(*), jsonb_agg(item -> 'limits') -> 0 INTO matches, primary_caps
  FROM jsonb_array_elements(snapshot -> 'allocations') item WHERE item ->> 'allocationId' = primary_allocation;
  IF matches <> 1 OR primary_caps -> 'requests' IS DISTINCT FROM envelope -> 'totalRequests' THEN
   RAISE EXCEPTION 'review_run_gateway_allocation_v6_invalid' USING ERRCODE = '23514';
  END IF;
 END IF;
 IF snapshot -> 'snapshotVersion' IS DISTINCT FROM '4'::jsonb OR parent."gatewayExecutionCanonicalJson" IS NOT NULL THEN
  RAISE EXCEPTION 'review_run_gateway_allocation_v4_required' USING ERRCODE = '23514';
 END IF;
 SELECT count(*), jsonb_agg(item) -> 0 INTO matches, allocation FROM jsonb_array_elements(snapshot -> 'allocations') item WHERE item ->> 'allocationId' = NEW."allocationId";
 selected := NEW."gatewayExecutionCanonicalJson"::jsonb;
 caps := allocation -> 'limits';
 IF matches <> 1 OR (selected ->> 'operationId' = allocation ->> 'operationId' AND
   selected ->> 'accountRef' = allocation ->> 'permittedAccountRef' AND
   selected ->> 'deadline' = snapshot ->> 'deadline' AND
   ((selected ->> 'deadline')::timestamptz AT TIME ZONE 'UTC') = parent."maxExpiresAt" AND
   (NOT (allocation ? 'expectedAuthorizationEpoch') OR selected -> 'authorizationEpoch' = allocation -> 'expectedAuthorizationEpoch') AND
   jsonb_typeof(caps) = 'object' AND caps ?& ARRAY['requests', 'concurrency', 'requestBytes', 'outputBytes', 'tokens'] AND
   caps - ARRAY['requests', 'concurrency', 'requestBytes', 'outputBytes', 'tokens'] = '{}'::jsonb) IS NOT TRUE THEN
  RAISE EXCEPTION 'review_run_gateway_allocation_exact_authority_required' USING ERRCODE = '23514';
 END IF;
 FOREACH cap_name IN ARRAY ARRAY['requests', 'concurrency', 'requestBytes', 'outputBytes', 'tokens'] LOOP
  IF (jsonb_typeof(caps -> cap_name) = 'number' AND (caps ->> cap_name) ~ '^[1-9][0-9]{0,15}$' AND (caps ->> cap_name)::numeric BETWEEN 1 AND 9007199254740991) IS NOT TRUE THEN
   RAISE EXCEPTION 'review_run_gateway_allocation_caps_required' USING ERRCODE = '23514';
  END IF;
 END LOOP;
 RETURN NEW;
END;
$$;
