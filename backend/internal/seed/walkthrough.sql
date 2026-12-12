-- Additive demo fixtures. Never infer personal attendance from URL parameters.
INSERT INTO class_sessions (id, course_offering_id, semester_id, start_time, end_time,
    title, topic, label, cs_created_at, cs_updated_at)
VALUES (1212,22,3,1793597400,1793602800,'Linked lists · Merge and sort',
    'Linked lists · Merge and sort','LEC 30',1793597400,1793597400)
ON CONFLICT (id) DO NOTHING;

INSERT INTO lectures (id,course_code,lecture_code,lecture_date,month_label,title,raw_title,summary,sort_order)
SELECT s.id,o.course_code,s.label,to_char(to_timestamp(s.start_time) AT TIME ZONE 'Asia/Kolkata','DD Mon YYYY'),
    to_char(to_timestamp(s.start_time) AT TIME ZONE 'Asia/Kolkata','FMMonth'),s.title,o.title,
    CASE s.id WHEN 1212 THEN 'Practice merging ordered lists, rearranging positions and sorting values.'
    ELSE 'Start by defining requirements, identifying constraints and sketching the main components.' END,-1
FROM class_sessions s JOIN course_offerings o ON s.course_offering_id=o.id
WHERE (s.id,o.course_code) IN ((1212,'E0460A'),(1302,'SD01B1'))
ON CONFLICT (id) DO NOTHING;

UPDATE class_sessions s SET lecture_id=l.id FROM lectures l,course_offerings o
WHERE s.lecture_id IS NULL AND s.id IN (1212,1302) AND l.id=s.id AND l.title=s.title
  AND o.id=s.course_offering_id AND o.course_code=l.course_code;

SELECT setval(pg_get_serial_sequence('lectures','id'),GREATEST((SELECT max(id) FROM lectures),
    (SELECT last_value FROM lectures_id_seq)));

WITH problems(id,title,difficulty,description,format) AS (VALUES
 ('ll-merge','Merge two sorted lists','Easy','Merge two sorted integer lists into a single ascending list. Keep duplicate values.','Two lines, each containing a sorted list.'),
 ('ll-odd-even','Odd and even positions','Medium','Return values at odd positions followed by values at even positions. Positions start at one. Keep the relative order within each group.','One list of integers.'),
 ('ll-sort','Sort a linked list','Medium','Order the values of a linked list from smallest to largest. Aim for O(n log n) time.','One list of integers.')
), added AS (
 INSERT INTO assignments (id,lecture_id,course_code,kind,title)
 SELECT id,1212,'E0460A','coding',title FROM problems
 WHERE EXISTS (SELECT 1 FROM class_sessions WHERE id=1212 AND lecture_id=1212 AND course_offering_id=22)
 ON CONFLICT DO NOTHING RETURNING id
)
INSERT INTO coding_problems (assignment_id,entrypoint,description,input_format,output_format,constraints,difficulty,starter_code)
SELECT id,'solve',description,format || ' Use brackets and commas, for example [1,2].',
 'Return the list in brackets with comma-separated integers and no spaces.',
 'Each list has 0 to 1000 integers between -10000 and 10000.',difficulty,
 '{"python":"class Solution:\n    def solve(self, data: str) -> str:\n        return \"\"\n","java":"class Solution {\n    public String solve(String data) {\n        return \"\";\n    }\n}"}'::jsonb
FROM problems JOIN added USING (id);

INSERT INTO coding_test_cases (assignment_id,ordinal,input_data,expected_output,is_hidden)
VALUES ('ll-merge',1,E'[1,2,4]\n[1,3,4]','[1,1,2,3,4,4]',false),
 ('ll-merge',2,E'[]\n[]','[]',true),('ll-merge',3,E'[-7,1]\n[-2,0]','[-7,-2,0,1]',true),
 ('ll-odd-even',1,'[1,2,3,4,5]','[1,3,5,2,4]',false),
 ('ll-odd-even',2,'[]','[]',true),('ll-odd-even',3,'[9,6,3,1]','[9,3,6,1]',true),
 ('ll-sort',1,'[4,2,1,3]','[1,2,3,4]',false),
 ('ll-sort',2,'[]','[]',true),('ll-sort',3,'[3,-2,3,1]','[-2,1,3,3]',true)
ON CONFLICT DO NOTHING;
