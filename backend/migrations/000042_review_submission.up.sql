CREATE TABLE review_submission (
    user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    scope text NOT NULL,
    request_key text NOT NULL,
    digest bytea NOT NULL,
    response jsonb NOT NULL,
    submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(user_id,scope,request_key)
);
-- 修复旧逻辑留下的错词，不改已累积的错次或已到期的日期。
UPDATE word_review_item c SET status='learning',interval_days=1,
 due_date=least(c.due_date,CURRENT_DATE+1),updated_at=now()
FROM word w WHERE c.word_id=w.id AND c.status='mastered' AND w.mastery='weak' AND c.last_result='fail';
