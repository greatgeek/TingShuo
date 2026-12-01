-- 语法点影视原声：按语法形式从 Nadeshiko 日剧/动画语料里选出的短片段。
-- 内容全局共享（不挂用户），由离线管线预生成写入，服务端只读。
-- 媒体走 /clipmedia 同源缓存转发，segment_id 与 word_clip 一起作为转发白名单来源。

BEGIN;

CREATE TABLE IF NOT EXISTS grammar_clip (
    point_id      TEXT NOT NULL REFERENCES grammar_point (id) ON DELETE CASCADE,
    segment_id    TEXT NOT NULL,               -- Nadeshiko segment publicId
    text_ja       TEXT NOT NULL,
    text_zh       TEXT,                        -- LLM 中文翻译；失败回退英文
    text_en       TEXT NOT NULL DEFAULT '',
    zh_source     TEXT NOT NULL DEFAULT '',     -- llm / en / ''
    match_start   INTEGER NOT NULL DEFAULT 0,  -- 语法形式在 text_ja 中的 rune 起止
    match_end     INTEGER NOT NULL DEFAULT 0,
    match_text    TEXT NOT NULL DEFAULT '',
    start_ms      INTEGER NOT NULL,
    end_ms        INTEGER NOT NULL,
    media_id      TEXT NOT NULL DEFAULT '',
    media_name    TEXT NOT NULL DEFAULT '',
    episode       INTEGER NOT NULL DEFAULT 0,
    episode_title TEXT NOT NULL DEFAULT '',
    image_url     TEXT NOT NULL DEFAULT '',
    audio_url     TEXT NOT NULL DEFAULT '',
    video_url     TEXT NOT NULL DEFAULT '',
    score         REAL NOT NULL DEFAULT 0,
    sort_order    INTEGER NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (point_id, segment_id)
);
CREATE INDEX IF NOT EXISTS grammar_clip_point_idx ON grammar_clip (point_id, sort_order);

COMMIT;
