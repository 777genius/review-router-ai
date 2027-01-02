-- Inert until an admission path explicitly creates a hold. The authorization
-- row serializes this table with companion dispatch reservations.
CREATE TABLE "ReviewFindingPairHoldV1" (
  "authorizationId" TEXT PRIMARY KEY REFERENCES "ReviewRunAuthorization" ("authorizationId") ON DELETE CASCADE,
  "routeIdentityHash" TEXT NOT NULL CHECK ("routeIdentityHash" ~ '^[0-9a-f]{64}$'),
  "snapshotHash" TEXT NOT NULL CHECK ("snapshotHash" ~ '^[0-9a-f]{64}$'),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
