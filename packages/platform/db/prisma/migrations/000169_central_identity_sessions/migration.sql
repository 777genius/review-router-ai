-- Additive auth-owned persistence. Existing User/native SCM ownership is untouched.
CREATE TABLE "CentralAccountBinding" (
  "id" TEXT PRIMARY KEY,
  "authorityId" VARCHAR(128) NOT NULL,
  "authorityIncarnation" VARCHAR(128) NOT NULL,
  "accountId" VARCHAR(128) NOT NULL,
  "userId" TEXT NOT NULL,
  "bindingRevision" BIGINT NOT NULL DEFAULT 1,
  "observedAccountRevision" BIGINT NOT NULL,
  "observedSecurityEpoch" BIGINT NOT NULL,
  "observedAttachmentGeneration" BIGINT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  "factsRecordedAt" TIMESTAMPTZ(3) NOT NULL,
  "closedAt" TIMESTAMPTZ(3),
  CONSTRAINT "CentralAccountBinding_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "CentralAccountBinding_positive_facts" CHECK (
    "bindingRevision" > 0 AND "observedAccountRevision" > 0
    AND "observedSecurityEpoch" > 0 AND "observedAttachmentGeneration" > 0
  ),
  CONSTRAINT "CentralAccountBinding_nonempty_reference" CHECK (
    length("authorityId") > 0 AND "authorityId" = btrim("authorityId")
    AND length("authorityIncarnation") > 0 AND "authorityIncarnation" = btrim("authorityIncarnation")
    AND length("accountId") > 0 AND "accountId" = btrim("accountId")
  )
);
CREATE UNIQUE INDEX "central_binding_account_key"
  ON "CentralAccountBinding"("authorityId", "authorityIncarnation", "accountId");
CREATE UNIQUE INDEX "CentralAccountBinding_authorityId_userId_key"
  ON "CentralAccountBinding"("authorityId", "userId");
CREATE UNIQUE INDEX "CentralAccountBinding_id_userId_key"
  ON "CentralAccountBinding"("id", "userId");
CREATE INDEX "CentralAccountBinding_userId_idx" ON "CentralAccountBinding"("userId");

CREATE TABLE "AuthSession" (
  "id" TEXT PRIMARY KEY,
  "tokenDigest" CHAR(64) NOT NULL,
  "bindingId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "issuedBindingRevision" BIGINT NOT NULL,
  "issuedAccountRevision" BIGINT NOT NULL,
  "issuedSecurityEpoch" BIGINT NOT NULL,
  "issuedAttachmentGeneration" BIGINT NOT NULL,
  "authoritySessionId" VARCHAR(256) NOT NULL,
  "authenticatedAt" TIMESTAMPTZ(3) NOT NULL,
  "admissionExpiresAt" TIMESTAMPTZ(3) NOT NULL,
  "sessionDeadline" TIMESTAMPTZ(3) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "revokedAt" TIMESTAMPTZ(3),
  CONSTRAINT "AuthSession_bindingId_userId_fkey"
    FOREIGN KEY ("bindingId", "userId") REFERENCES "CentralAccountBinding"("id", "userId")
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "AuthSession_positive_facts" CHECK (
    "issuedBindingRevision" > 0 AND "issuedAccountRevision" > 0
    AND "issuedSecurityEpoch" > 0 AND "issuedAttachmentGeneration" > 0
  ),
  CONSTRAINT "AuthSession_digest" CHECK ("tokenDigest" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "AuthSession_nonempty_correlation" CHECK (
    length("authoritySessionId") > 0 AND "authoritySessionId" = btrim("authoritySessionId")
  ),
  CONSTRAINT "AuthSession_original_deadlines" CHECK (
    "authenticatedAt" < "admissionExpiresAt" AND "createdAt" < "expiresAt"
    AND "expiresAt" <= "sessionDeadline" AND "sessionDeadline" <= "admissionExpiresAt"
  )
);
CREATE UNIQUE INDEX "AuthSession_tokenDigest_key" ON "AuthSession"("tokenDigest");
CREATE INDEX "AuthSession_bindingId_expiresAt_idx" ON "AuthSession"("bindingId", "expiresAt");

CREATE TABLE "CentralClosedAccountFence" (
  "authorityId" VARCHAR(128) NOT NULL,
  "authorityIncarnation" VARCHAR(128) NOT NULL,
  "accountId" VARCHAR(128) NOT NULL,
  "closureRevision" BIGINT NOT NULL,
  "participantGeneration" BIGINT NOT NULL,
  "manifestVersion" INTEGER NOT NULL,
  "recordedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "CentralClosedAccountFence_pkey"
    PRIMARY KEY ("authorityId", "authorityIncarnation", "accountId"),
  CONSTRAINT "CentralClosedAccountFence_exact_manifest" CHECK (
    "closureRevision" > 0 AND "participantGeneration" > 0 AND "manifestVersion" = 1
  ),
  CONSTRAINT "CentralClosedAccountFence_nonempty_reference" CHECK (
    length("authorityId") > 0 AND "authorityId" = btrim("authorityId")
    AND length("authorityIncarnation") > 0 AND "authorityIncarnation" = btrim("authorityIncarnation")
    AND length("accountId") > 0 AND "accountId" = btrim("accountId")
  )
);

-- Ordinary writers cannot erase ownership history or turn an old receipt into fresh evidence.
-- A future retention/transfer procedure needs its own owner decision and migration.
CREATE FUNCTION protect_central_account_binding() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'central_binding_history_required';
  END IF;
  IF ROW(NEW."id", NEW."authorityId", NEW."authorityIncarnation", NEW."accountId", NEW."userId", NEW."createdAt")
      IS DISTINCT FROM
     ROW(OLD."id", OLD."authorityId", OLD."authorityIncarnation", OLD."accountId", OLD."userId", OLD."createdAt")
    OR NEW."bindingRevision" < OLD."bindingRevision"
    OR NEW."observedAccountRevision" < OLD."observedAccountRevision"
    OR NEW."observedSecurityEpoch" < OLD."observedSecurityEpoch"
    OR NEW."observedAttachmentGeneration" < OLD."observedAttachmentGeneration"
    OR (OLD."closedAt" IS NOT NULL AND NEW."closedAt" IS DISTINCT FROM OLD."closedAt") THEN
    RAISE EXCEPTION 'central_binding_history_immutable';
  END IF;
  RETURN NEW;
END
$guard$;
CREATE TRIGGER protect_central_account_binding BEFORE UPDATE OR DELETE ON "CentralAccountBinding"
  FOR EACH ROW EXECUTE FUNCTION protect_central_account_binding();

CREATE FUNCTION protect_auth_session_facts() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
  IF ROW(NEW."id", NEW."tokenDigest", NEW."bindingId", NEW."userId", NEW."issuedBindingRevision",
         NEW."issuedAccountRevision", NEW."issuedSecurityEpoch", NEW."issuedAttachmentGeneration",
         NEW."authoritySessionId", NEW."authenticatedAt", NEW."admissionExpiresAt",
         NEW."sessionDeadline", NEW."createdAt", NEW."expiresAt")
      IS DISTINCT FROM
     ROW(OLD."id", OLD."tokenDigest", OLD."bindingId", OLD."userId", OLD."issuedBindingRevision",
         OLD."issuedAccountRevision", OLD."issuedSecurityEpoch", OLD."issuedAttachmentGeneration",
         OLD."authoritySessionId", OLD."authenticatedAt", OLD."admissionExpiresAt",
         OLD."sessionDeadline", OLD."createdAt", OLD."expiresAt")
    OR (OLD."revokedAt" IS NOT NULL AND NEW."revokedAt" IS DISTINCT FROM OLD."revokedAt") THEN
    RAISE EXCEPTION 'auth_session_facts_immutable';
  END IF;
  RETURN NEW;
END
$guard$;
CREATE TRIGGER protect_auth_session_facts BEFORE UPDATE ON "AuthSession"
  FOR EACH ROW EXECUTE FUNCTION protect_auth_session_facts();

CREATE FUNCTION protect_central_closure_fence() RETURNS trigger LANGUAGE plpgsql AS $guard$
BEGIN
  RAISE EXCEPTION 'central_closure_fence_immutable';
END
$guard$;
CREATE TRIGGER protect_central_closure_fence BEFORE UPDATE OR DELETE ON "CentralClosedAccountFence"
  FOR EACH ROW EXECUTE FUNCTION protect_central_closure_fence();
