-- 旧课保留全部引用。一天只有一份当前课程，归档课仍可按 ID 访问。
ALTER TABLE daily_lesson ADD COLUMN archived_at timestamptz;
CREATE UNIQUE INDEX daily_lesson_current ON daily_lesson(user_id, lesson_date) WHERE archived_at IS NULL;
ALTER TABLE daily_lesson DROP CONSTRAINT daily_lesson_user_id_lesson_date_key;
