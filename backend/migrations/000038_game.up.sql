CREATE TABLE game_round (
    id text PRIMARY KEY,
    user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    dir_id text NOT NULL,
    game text NOT NULL,
    difficulty text NOT NULL,
    timed boolean NOT NULL DEFAULT true,
    total integer NOT NULL,
    correct integer NOT NULL,
    max_combo integer NOT NULL DEFAULT 0,
    avg_ms integer NOT NULL DEFAULT 0,
    tags jsonb NOT NULL DEFAULT '{}'::jsonb,
    wrong jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_game_round_user_dir_time ON game_round(user_id, dir_id, created_at DESC);
CREATE INDEX idx_game_round_user_time ON game_round(user_id, created_at DESC);

CREATE TABLE game_best (
    user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    dir_id text NOT NULL,
    game text NOT NULL,
    difficulty text NOT NULL,
    best_correct integer NOT NULL DEFAULT 0,
    best_total integer NOT NULL DEFAULT 0,
    best_combo integer NOT NULL DEFAULT 0,
    best_avg_ms integer NOT NULL DEFAULT 0,
    medal text NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, dir_id, game, difficulty)
);

CREATE TABLE game_weak (
    user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    tag text NOT NULL,
    wrong integer NOT NULL DEFAULT 0,
    correct integer NOT NULL DEFAULT 0,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, tag)
);
