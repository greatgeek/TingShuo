BEGIN;
CREATE TABLE language_workspace (
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  language text NOT NULL DEFAULT 'ja',
  slot text NOT NULL,
  value jsonb NOT NULL,
  published boolean NOT NULL DEFAULT false,
  public_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id,language,slot)
);
CREATE INDEX language_workspace_shared ON language_workspace(language,updated_at DESC) WHERE published;
COMMIT;
