-- 影视本：每句自带的生词与语法分析（离线生成，减少整集分析负担）。

BEGIN;

ALTER TABLE video_sentence ADD COLUMN IF NOT EXISTS words JSONB NOT NULL DEFAULT '[]';
ALTER TABLE video_sentence ADD COLUMN IF NOT EXISTS grammar JSONB NOT NULL DEFAULT '[]';

COMMIT;
