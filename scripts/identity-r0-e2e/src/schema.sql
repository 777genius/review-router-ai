CREATE TABLE r0_users (
  id uuid PRIMARY KEY,
  display_name text NOT NULL,
  email text CHECK (email IS NULL)
);

CREATE TABLE r0_bindings (
  authority_incarnation text NOT NULL,
  account_id uuid NOT NULL,
  user_id uuid NOT NULL UNIQUE REFERENCES r0_users(id),
  PRIMARY KEY (authority_incarnation, account_id)
);

CREATE TABLE r0_sessions (
  id uuid PRIMARY KEY,
  token_digest char(64) NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES r0_users(id),
  authority_incarnation text NOT NULL,
  account_id uuid NOT NULL,
  issued_revision bigint NOT NULL CHECK (issued_revision > 0),
  issued_epoch bigint NOT NULL CHECK (issued_epoch > 0),
  issued_generation bigint NOT NULL CHECK (issued_generation > 0),
  authority_session_id text NOT NULL,
  authenticated_at timestamptz NOT NULL,
  admission_expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at <= admission_expires_at),
  FOREIGN KEY (authority_incarnation, account_id)
    REFERENCES r0_bindings(authority_incarnation, account_id)
);

CREATE TABLE r0_adapter_events (
  session_id uuid NOT NULL REFERENCES r0_sessions(id),
  event text NOT NULL CHECK (event = 'rolling-update-refused'),
  requested_expires_at timestamptz NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
