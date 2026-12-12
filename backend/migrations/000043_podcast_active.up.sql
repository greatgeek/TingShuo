-- 按原取材规则，目录优先。保留最先运行的任务，其余标为可追溯的冲突。
LOCK TABLE podcast_job IN SHARE ROW EXCLUSIVE MODE;
WITH ranked AS (
    SELECT id,row_number() OVER (
        PARTITION BY user_id, coalesce(dir_id,''), CASE WHEN dir_id IS NULL THEN lesson_id ELSE '' END
        ORDER BY (status='queued'), created_at, id
    ) AS rn
    FROM podcast_job WHERE status IN ('queued','writing','synthesizing')
)
UPDATE podcast_job j SET status='error',stage='重复任务',error='同来源已有活动任务',updated_at=now()
FROM ranked r WHERE r.id=j.id AND rn>1;
CREATE UNIQUE INDEX podcast_job_active_source ON podcast_job
    (user_id,coalesce(dir_id,''),(CASE WHEN dir_id IS NULL THEN lesson_id ELSE '' END))
    WHERE status IN ('queued','writing','synthesizing');

CREATE TABLE ai_daily_usage (
    user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    day date NOT NULL DEFAULT CURRENT_DATE,
    requests int NOT NULL,
    PRIMARY KEY(user_id,day)
);
INSERT INTO ai_daily_usage(user_id,requests)
SELECT user_id,count(*) FROM ai_chat WHERE role='user' AND created_at>=CURRENT_DATE
 AND EXISTS (SELECT 1 FROM "user" WHERE id=ai_chat.user_id) GROUP BY user_id;
