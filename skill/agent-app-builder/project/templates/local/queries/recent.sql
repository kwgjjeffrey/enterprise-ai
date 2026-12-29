SELECT id, note, created FROM notes
WHERE :q = '' OR instr(lower(note), lower(:q)) > 0
ORDER BY id DESC LIMIT 50
