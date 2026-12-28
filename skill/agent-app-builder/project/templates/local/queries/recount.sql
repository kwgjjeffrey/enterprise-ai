INSERT INTO stats(day, total)
SELECT date('now'), count(*) FROM notes WHERE created >= date('now')
ON CONFLICT(day) DO UPDATE SET total = excluded.total WHERE total <> excluded.total
