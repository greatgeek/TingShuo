-- 影视本：按剧集组织句子级视频卡片（内容全局共享，离线管线导入）。
-- 媒体文件走 /media（MEDIA_DIR），生产后续可迁 OSS。

BEGIN;

CREATE TABLE IF NOT EXISTS video_series (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    title_ja    TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS video_episode (
    id             TEXT PRIMARY KEY,
    series_id      TEXT NOT NULL REFERENCES video_series (id) ON DELETE CASCADE,
    ep_no          INTEGER NOT NULL,
    title          TEXT NOT NULL DEFAULT '',
    duration_ms    INTEGER NOT NULL DEFAULT 0,
    clip_prefix    TEXT NOT NULL DEFAULT '',
    sentence_count INTEGER NOT NULL DEFAULT 0,
    sort_order     INTEGER NOT NULL DEFAULT 0,
    UNIQUE (series_id, ep_no)
);
CREATE INDEX IF NOT EXISTS video_episode_series_idx ON video_episode (series_id, sort_order);

CREATE TABLE IF NOT EXISTS video_sentence (
    id          TEXT PRIMARY KEY,
    episode_id  TEXT NOT NULL REFERENCES video_episode (id) ON DELETE CASCADE,
    seq         INTEGER NOT NULL,
    start_ms    INTEGER NOT NULL,
    end_ms      INTEGER NOT NULL,
    text        TEXT NOT NULL,
    ruby_tokens JSONB,
    translation TEXT,
    clip_path   TEXT NOT NULL,
    flag        TEXT NOT NULL DEFAULT '',
    UNIQUE (episode_id, seq)
);

CREATE TABLE IF NOT EXISTS video_word (
    episode_id TEXT NOT NULL REFERENCES video_episode (id) ON DELETE CASCADE,
    word       TEXT NOT NULL,
    reading    TEXT NOT NULL DEFAULT '',
    pos        TEXT NOT NULL DEFAULT '',
    cnt        INTEGER NOT NULL DEFAULT 0,
    meaning    TEXT NOT NULL DEFAULT '',
    first_seq  INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (episode_id, word)
);

CREATE TABLE IF NOT EXISTS video_grammar (
    id          TEXT PRIMARY KEY,
    episode_id  TEXT NOT NULL REFERENCES video_episode (id) ON DELETE CASCADE,
    pattern     TEXT NOT NULL,
    explanation TEXT NOT NULL,
    examples    JSONB NOT NULL DEFAULT '[]',
    sort_order  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS video_grammar_ep_idx ON video_grammar (episode_id, sort_order);

COMMIT;
