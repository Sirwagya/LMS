ALTER TABLE class_sessions DROP COLUMN lecture_id;
ALTER TABLE lectures DROP CONSTRAINT lectures_default_att_check,
  ADD CONSTRAINT lectures_default_att_check CHECK (default_att IN ('Present','Awaiting','Excused')) NOT VALID;
