-- Additive, browser-bound adoption of an existing native owner. No OAuth secrets.
CREATE TABLE "CentralAdoptionIntent" (
  "intentDigest" CHAR(64) PRIMARY KEY,
  "browserDigest" CHAR(64) NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "userId" TEXT,
  "githubUserId" BIGINT,
  "nativeProofStartedAt" TIMESTAMPTZ(3),
  "nativeProofExpiresAt" TIMESTAMPTZ(3),
  "consumedAt" TIMESTAMPTZ(3),
  -- Keep the outcome even if a future retention procedure removes a session.
  "bindingId" TEXT,
  "sessionId" TEXT,
  CONSTRAINT "CentralAdoptionIntent_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "CentralAdoptionIntent_digests" CHECK (
    "intentDigest" ~ '^[0-9a-f]{64}$' AND "browserDigest" ~ '^[0-9a-f]{64}$'
  ),
  CONSTRAINT "CentralAdoptionIntent_deadline" CHECK ("createdAt" < "expiresAt"),
  CONSTRAINT "CentralAdoptionIntent_native_proof" CHECK (
    ("userId" IS NULL AND "githubUserId" IS NULL
      AND "nativeProofStartedAt" IS NULL AND "nativeProofExpiresAt" IS NULL)
    OR ("userId" IS NOT NULL AND "githubUserId" IS NOT NULL AND "githubUserId" > 0
      AND "nativeProofStartedAt" IS NOT NULL AND "nativeProofExpiresAt" IS NOT NULL
      AND "nativeProofStartedAt" >= "createdAt"
      AND "nativeProofStartedAt" < "nativeProofExpiresAt"
      AND "nativeProofExpiresAt" <= "expiresAt")
  ),
  CONSTRAINT "CentralAdoptionIntent_outcome" CHECK (
    ("consumedAt" IS NULL AND "bindingId" IS NULL AND "sessionId" IS NULL)
    OR ("consumedAt" IS NOT NULL AND "userId" IS NOT NULL
      AND "bindingId" IS NOT NULL AND "sessionId" IS NOT NULL
      AND "consumedAt" >= "nativeProofStartedAt"
      AND "consumedAt" < "nativeProofExpiresAt")
  )
);
CREATE INDEX "CentralAdoptionIntent_expiresAt_idx" ON "CentralAdoptionIntent"("expiresAt");
