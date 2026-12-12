ALTER TABLE class_sessions ADD COLUMN lecture_id BIGINT REFERENCES lectures(id) ON DELETE SET NULL;
ALTER TABLE lectures DROP CONSTRAINT lectures_default_att_check,
  ADD CONSTRAINT lectures_default_att_check CHECK (default_att IN ('Present','Absent','Awaiting','Excused'));
