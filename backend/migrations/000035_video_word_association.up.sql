CREATE TABLE IF NOT EXISTS video_word_association (
  word_key   text PRIMARY KEY,
  payload    jsonb NOT NULL,
  model      text,
  created_at timestamptz NOT NULL DEFAULT now()
);
