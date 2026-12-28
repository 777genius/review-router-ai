-- The hold remains opt-in. The trigger fences every ledger writer, including
-- older binaries which do not know the application-level hold flag.
CREATE FUNCTION public."review_finding_pair_hold_immutable"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'finding_pair_hold_immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "ReviewFindingPairHoldV1_immutable"
BEFORE UPDATE OR DELETE ON public."ReviewFindingPairHoldV1"
FOR EACH ROW EXECUTE FUNCTION public."review_finding_pair_hold_immutable"();

CREATE FUNCTION public."review_finding_pair_hold_dispatch_fence"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  snapshot_text text;
  snapshot jsonb;
  held public."ReviewFindingPairHoldV1"%ROWTYPE;
  allowed integer;
  used bigint;
BEGIN
  -- Serialize with both hold creation and existing dispatch reservations.
  SELECT "runtimeSnapshotCanonicalJson" INTO snapshot_text
  FROM public."ReviewRunAuthorization"
  WHERE "authorizationId" = NEW."authorizationId" FOR UPDATE;
  SELECT * INTO held FROM public."ReviewFindingPairHoldV1"
  WHERE "authorizationId" = NEW."authorizationId";
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF snapshot_text IS NULL OR encode(sha256(convert_to(snapshot_text, 'UTF8')), 'hex') <> held."snapshotHash" THEN
    RAISE EXCEPTION 'finding_pair_hold_fence' USING ERRCODE = '23514';
  END IF;
  snapshot := snapshot_text::jsonb;
  IF snapshot->>'snapshotVersion' IS DISTINCT FROM '3'
     OR snapshot #>> '{modelDispatchCapability,routeIdentityHash}' IS DISTINCT FROM held."routeIdentityHash"
     OR snapshot #>> '{modelDispatchCapability,maxRequests}' IS NULL
     OR snapshot #>> '{modelDispatchCapability,maxRequests}' !~ '^[1-9][0-9]{0,2}$' THEN
    RAISE EXCEPTION 'finding_pair_hold_fence' USING ERRCODE = '23514';
  END IF;
  allowed := (snapshot #>> '{modelDispatchCapability,maxRequests}')::integer;
  IF allowed > 128 THEN RAISE EXCEPTION 'finding_pair_hold_fence' USING ERRCODE = '23514'; END IF;
  SELECT count(*) INTO used FROM public."ReviewRunCompanionDispatchV1"
  WHERE "authorizationId" = NEW."authorizationId";
  IF used + 1 >= allowed THEN
    RAISE EXCEPTION 'finding_pair_hold_budget_exhausted' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public."review_finding_pair_hold_dispatch_fence"() FROM PUBLIC;
CREATE TRIGGER "ReviewFindingPairHoldV1_dispatch_fence"
BEFORE INSERT ON public."ReviewRunCompanionDispatchV1"
FOR EACH ROW EXECUTE FUNCTION public."review_finding_pair_hold_dispatch_fence"();
