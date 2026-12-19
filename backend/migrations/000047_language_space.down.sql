BEGIN;
DROP TABLE language_item, language_day;
ALTER TABLE daily_lesson DROP COLUMN language;
COMMIT;
