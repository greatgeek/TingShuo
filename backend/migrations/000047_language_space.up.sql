BEGIN;
-- Legacy course, notebook, review and study tables remain Japanese-only.
-- Account preference never changes the meaning of an in-flight request.
ALTER TABLE daily_lesson ADD COLUMN language text NOT NULL DEFAULT 'ja' CHECK (language='ja');
CREATE TABLE language_item (
 user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
 language text NOT NULL DEFAULT 'ja',
 kind text NOT NULL CHECK(kind IN ('course','word','favorite','unknown','missed','meaning','speak')),
 item text NOT NULL,
 step int NOT NULL DEFAULT 0,
 line int NOT NULL DEFAULT 0,
 completed boolean NOT NULL DEFAULT false,
 streak int NOT NULL DEFAULT 0,
 due date,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,language,kind,item)
);
CREATE TABLE language_day (
 user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
 language text NOT NULL DEFAULT 'ja',
 day date NOT NULL,
 seconds int NOT NULL,
 last_seen timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,language,day)
);
COMMIT;
