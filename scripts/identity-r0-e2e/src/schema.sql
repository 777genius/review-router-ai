-- TEST-only observation of actual NextAuth rolling attempts; auth state lives in Prisma models.
CREATE TABLE r0_adapter_events (
  session_id TEXT NOT NULL REFERENCES "AuthSession"("id"),
  event TEXT NOT NULL CHECK (event = 'rolling-update-refused'),
  requested_expires_at TIMESTAMPTZ NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
