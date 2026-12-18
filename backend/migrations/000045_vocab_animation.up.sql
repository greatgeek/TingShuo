CREATE TABLE vocab_animation_recall (
    id text PRIMARY KEY,
    user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    word_id text REFERENCES word(id) ON DELETE SET NULL,
    word_key text NOT NULL,
    episode_id text NOT NULL,
    clip_key text NOT NULL,
    rating text NOT NULL CHECK (rating IN ('said','thought','forgot','watch_forgot')),
    hint_level int NOT NULL DEFAULT 0 CHECK (hint_level BETWEEN 0 AND 2),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX va_recall_key ON vocab_animation_recall(user_id, word_key, created_at DESC);
CREATE INDEX va_recall_date ON vocab_animation_recall(user_id, created_at DESC);
CREATE INDEX va_recall_word ON vocab_animation_recall(user_id, word_id, created_at DESC);

CREATE TABLE vocab_animation_progress (
    user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    episode_id text NOT NULL,
    watched_seconds int NOT NULL DEFAULT 0,
    video_completed_at timestamptz,
    test_completed_at timestamptz,
    last_clip text,
    last_mode text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(user_id, episode_id)
);
