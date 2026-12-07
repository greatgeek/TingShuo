CREATE TABLE IF NOT EXISTS word_origin (
    word_key   text PRIMARY KEY,
    surface    text NOT NULL,
    reading    text NOT NULL DEFAULT '',
    lang       text NOT NULL DEFAULT '',
    lang_label text NOT NULL DEFAULT '',
    origin     text NOT NULL DEFAULT '',
    kind       text NOT NULL DEFAULT 'loan',
    source     text NOT NULL DEFAULT 'jmdict',
    confidence real NOT NULL DEFAULT 1,
    note       text NOT NULL DEFAULT '',
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_word_origin_surface ON word_origin (surface);
CREATE INDEX IF NOT EXISTS idx_word_origin_origin_text ON word_origin (lower(origin));
