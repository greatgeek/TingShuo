BEGIN;
ALTER TABLE "user"
  ADD COLUMN IF NOT EXISTS email_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS auth_version bigint NOT NULL DEFAULT 0 CHECK (auth_version >= 0),
  ADD COLUMN IF NOT EXISTS password_changed_at timestamptz;

CREATE TABLE IF NOT EXISTS email_challenge (
  id text PRIMARY KEY,
  purpose text NOT NULL CHECK (purpose IN ('register','reset','verify_existing')),
  email_norm text NOT NULL,
  user_id text REFERENCES "user"(id) ON DELETE CASCADE,
  version_at_issue bigint CHECK (version_at_issue >= 0),
  code_mac bytea, key_id text, issued_at timestamptz, expires_at timestamptz,
  failed_attempts smallint NOT NULL DEFAULT 0 CHECK (failed_attempts BETWEEN 0 AND 5),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','active','consumed','closed')),
  closed_at timestamptz, consumed_at timestamptz, close_reason text,
  CHECK ((closed_at IS NOT NULL) = (state IN ('consumed','closed'))),
  CHECK ((consumed_at IS NOT NULL) = (state = 'consumed')),
  CHECK ((code_mac IS NOT NULL) = (state = 'active')),
  CHECK (state <> 'active' OR (octet_length(code_mac)=32 AND key_id IS NOT NULL
    AND issued_at IS NOT NULL AND expires_at IS NOT NULL AND expires_at > issued_at
    AND failed_attempts < 5 AND (purpose='register' OR (user_id IS NOT NULL AND version_at_issue IS NOT NULL))))
);
CREATE UNIQUE INDEX IF NOT EXISTS challenge_open ON email_challenge(email_norm,purpose) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS challenge_owner ON email_challenge(user_id,purpose,created_at);
CREATE INDEX IF NOT EXISTS challenge_expiry ON email_challenge(expires_at) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS challenge_closed ON email_challenge(closed_at);

CREATE TABLE IF NOT EXISTS email_delivery (
  id text PRIMARY KEY,
  challenge_id text UNIQUE REFERENCES email_challenge(id) ON DELETE SET NULL,
  user_id text REFERENCES "user"(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('register','reset','verify_existing','password_changed')),
  event_version bigint,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sending','sent','dead','unknown','cancelled')),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  lease_until timestamptz, lease_id text, provider_ref text, error_class text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), finished_at timestamptz,
  CHECK (kind <> 'password_changed' OR (event_version IS NOT NULL AND user_id IS NOT NULL)),
  UNIQUE(user_id,kind,event_version)
);
CREATE INDEX IF NOT EXISTS delivery_ready ON email_delivery(state,next_attempt_at);
CREATE TABLE IF NOT EXISTS auth_rate_event (
  id bigserial PRIMARY KEY, scope text NOT NULL, subject_mac bytea NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(), weight int NOT NULL DEFAULT 1 CHECK(weight>0)
);
CREATE INDEX IF NOT EXISTS auth_window ON auth_rate_event(scope,subject_mac,occurred_at);
CREATE INDEX IF NOT EXISTS auth_expiry ON auth_rate_event(occurred_at);
COMMIT;
