-- Derived values belong to the reference reader, never to the editor or
-- the mutation log. A workbook revision is a validity witness, not a grant.
-- An input may be removed by tombstone compaction or by worksheet deletion.
CREATE TABLE sheet_reference_values (
    workbook_id uuid NOT NULL,
    tab_id uuid NOT NULL,
    row_idx integer NOT NULL,
    col_idx integer NOT NULL,
    revision bigint NOT NULL,
    engine smallint NOT NULL,
    display text,
    is_error boolean NOT NULL,
    PRIMARY KEY (workbook_id, tab_id, row_idx, col_idx),
    FOREIGN KEY (workbook_id, tab_id, row_idx, col_idx)
        REFERENCES sheet_cells(workbook_id, tab_id, row_idx, col_idx) ON DELETE CASCADE
);

-- Mirror IronCalc's three potential formula prefixes (a lone "=" is text).
-- A cold read must be able to detect possible spills without loading literals.
CREATE INDEX sheet_reference_formulas ON sheet_cells(workbook_id, tab_id, row_idx, col_idx)
    WHERE left(input,1) IN ('=', '+', '-') AND octet_length(input) > 1;
CREATE INDEX sheet_reference_positions ON sheet_cells(workbook_id, tab_id, row_idx, col_idx)
    WHERE input <> '';
