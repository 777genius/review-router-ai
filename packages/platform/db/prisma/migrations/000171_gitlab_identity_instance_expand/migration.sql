-- Additive namespace expansion only. Existing identities have no inferred instance.
-- Keep both global ownership constraints until compatible writers and a reviewed,
-- provenance-backed attribution/contract migration are ready.
ALTER TABLE "UserExternalIdentity" ADD COLUMN "providerInstance" TEXT;
