-- 听力+背诵训练：逐句记录听懂/背出等级与下次复习日。
-- 与 recitation_progress（旧的自评背诵/听写进度）并存，互不覆盖。
CREATE TABLE recitation_train (
    user_id        TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
    lesson_id      TEXT NOT NULL REFERENCES recitation_lesson (id) ON DELETE CASCADE,
    line_no        INT NOT NULL,
    listen_level   INT NOT NULL DEFAULT 0,          -- 0-3：未学/听大意/抓细节/听写复述
    listen_recent  JSONB NOT NULL DEFAULT '[]'::jsonb, -- 最近 5 次听力通过与否
    listen_due     DATE,
    recite_level   INT NOT NULL DEFAULT 0,          -- 0-3：未学/提示通过/无提示通过/间隔通过
    recite_step    INT NOT NULL DEFAULT 0,          -- 无提示通过次数（决定 1/3/7/14/30 天间隔）
    recite_due     DATE,
    pending        BOOLEAN NOT NULL DEFAULT false,  -- 识别有误/待复核，次日重测
    last_listen_at TIMESTAMPTZ,
    last_recite_at TIMESTAMPTZ,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, lesson_id, line_no)
);
CREATE INDEX idx_recitation_train_due ON recitation_train (user_id, listen_due, recite_due);
