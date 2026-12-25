-- A session with an Identity refresh token is renewed in place by the server.
-- Sessions without one keep their original, immutable deadlines.
ALTER TABLE "AuthSession"
  ADD COLUMN "refreshTokenCiphertext" TEXT,
  ADD COLUMN "refreshClaimedUntil" TIMESTAMPTZ(3);

CREATE OR REPLACE FUNCTION protect_auth_session_facts() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
  IF ROW(NEW."id", NEW."tokenDigest", NEW."bindingId", NEW."userId", NEW."issuedBindingRevision",
         NEW."issuedSecurityEpoch", NEW."issuedAttachmentGeneration",
         NEW."authoritySessionId", NEW."authenticatedAt", NEW."createdAt")
      IS DISTINCT FROM
     ROW(OLD."id", OLD."tokenDigest", OLD."bindingId", OLD."userId", OLD."issuedBindingRevision",
         OLD."issuedSecurityEpoch", OLD."issuedAttachmentGeneration",
         OLD."authoritySessionId", OLD."authenticatedAt", OLD."createdAt")
    OR (OLD."revokedAt" IS NOT NULL AND NEW."revokedAt" IS DISTINCT FROM OLD."revokedAt")
    OR (OLD."refreshTokenCiphertext" IS NULL AND NEW."refreshTokenCiphertext" IS NOT NULL) THEN
    RAISE EXCEPTION 'auth_session_facts_immutable';
  END IF;
  IF ROW(NEW."issuedAccountRevision", NEW."admissionExpiresAt", NEW."sessionDeadline", NEW."expiresAt")
      IS DISTINCT FROM
     ROW(OLD."issuedAccountRevision", OLD."admissionExpiresAt", OLD."sessionDeadline", OLD."expiresAt")
    AND (OLD."refreshTokenCiphertext" IS NULL OR NEW."revokedAt" IS NOT NULL
      OR NEW."issuedAccountRevision" < OLD."issuedAccountRevision"
      OR NEW."admissionExpiresAt" < OLD."admissionExpiresAt"
      OR NEW."sessionDeadline" < OLD."sessionDeadline"
      OR NEW."expiresAt" < OLD."expiresAt") THEN
    RAISE EXCEPTION 'auth_session_facts_immutable';
  END IF;
  -- Every revocation path erases the token, whoever revokes.
  IF NEW."revokedAt" IS NOT NULL THEN
    NEW."refreshTokenCiphertext" := NULL;
    NEW."refreshClaimedUntil" := NULL;
  END IF;
  RETURN NEW;
END
$guard$;
