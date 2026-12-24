import {
  type Edit,
  type Point,
  address,
  MAX_CELL_CHARS,
  MAX_CELLS,
  MAX_COLUMNS,
  MAX_EDITS,
  MAX_ROWS,
} from "./model";

// Spreadsheet clipboard text and CSV have the same quoting rules. Do not trim
// tabs, trailing empty cells, whitespace, or line breaks inside a quoted cell.
export function parseDelimited(text: string, delimiter: "," | "\t", max = MAX_EDITS): string[][] {
  text = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [],
    value = "",
    quoted = false,
    closed = false,
    count = 0;
  function finish() {
    if (++count > max) throw new Error("Too many cells. Use at most " + max.toLocaleString("en") + ".");
    if (value.length > MAX_CELL_CHARS || value.includes("\0"))
      throw new Error("A cell is too long or contains a null byte.");
    row.push(value);
    value = "";
    closed = false;
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') value += ch;
      else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (ch === delimiter) finish();
    else if (ch === "\r" || ch === "\n") {
      finish();
      rows.push(row);
      row = [];
      if (ch === "\r" && text[i + 1] === "\n") i++;
    } else if (closed) throw new Error("Unexpected text after a quoted cell.");
    else if (ch === '"' && !value) quoted = true;
    else value += ch;
  }
  if (quoted) throw new Error("A quoted cell is missing its closing quote.");
  if (row.length || value || closed || !rows.length) {
    finish();
    rows.push(row);
  }
  return rows;
}
export function serializeDelimited(rows: string[][], delimiter: "," | "\t") {
  return rows
    .map((row) =>
      row
        .map((value) =>
          /["\r\n]/.test(value) || value.includes(delimiter) ? '"' + value.replaceAll('"', '""') + '"' : value,
        )
        .join(delimiter),
    )
    .join("\r\n");
}
export function matrix(rows: string[][], start: Point, literal = false): Edit[] {
  let count = 0;
  if (start.row + rows.length - 1 > MAX_ROWS) throw new Error("Data would extend past row 100,000.");
  return rows.flatMap((row, i) => {
    count += row.length;
    if (count > (literal ? MAX_CELLS : MAX_EDITS)) throw new Error("Too many cells.");
    if (start.col + row.length - 1 > MAX_COLUMNS) throw new Error("Data would extend past column AMJ.");
    return row.map((value, j) => ({
      address: address(start.row + i, start.col + j),
      // CSV has no formula type. Keep untrusted formula-looking values literal.
      input: literal && (/^[=']/.test(value) || /^0\d/.test(value)) ? "'" + value : value,
    }));
  });
}
export function safeCsvValue(value: string, numeric: boolean) {
  return !numeric && /^[\s]*[=+\-@]/.test(value) ? "'" + value : value;
}
