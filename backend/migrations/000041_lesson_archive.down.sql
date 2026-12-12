-- 同日已有历史版本时拒绝降级，绝不删除学习记录。
ALTER TABLE daily_lesson ADD CONSTRAINT daily_lesson_user_id_lesson_date_key UNIQUE (user_id,lesson_date);
DROP INDEX daily_lesson_current;
ALTER TABLE daily_lesson DROP COLUMN archived_at;
