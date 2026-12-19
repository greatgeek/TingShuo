-- Only for isolated tests before any real password resets.
BEGIN;
DROP TABLE IF EXISTS email_delivery, email_challenge, auth_rate_event;
ALTER TABLE "user" DROP COLUMN IF EXISTS email_verified_at,
  DROP COLUMN IF EXISTS auth_version, DROP COLUMN IF EXISTS password_changed_at;
COMMIT;
