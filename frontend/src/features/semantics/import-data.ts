import Papa from "papaparse";
import readWorkbook, { type Sheet } from "read-excel-file/browser";

export const sqlTypes = ["text", "integer", "bigint", "numeric", "boolean", "uuid", "date", "timestamptz", "jsonb"] as const;
export type ImportColumn = { name: string; type: string; description: string };
export type ImportData = { headers: string[]; rows: (string | null)[][] };
const numeric = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const integer = /^-?(?:0|[1-9]\d*)$/;
const workbooks = new WeakMap<File, Promise<Sheet<string>[]>>();
function workbook(file: File) {
  let pending = workbooks.get(file);
  if (!pending) { pending = readWorkbook(file, { trim: false, parseNumber: value => value }); workbooks.set(file, pending); }
  return pending;
}
export function columnNames(headers: string[]): string[] {
  const used = new Set<string>();
  return headers.map((header, index) => {
    const stem = header.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    const base = (/^[a-z]/.test(stem) ? stem : stem ? "column_" + stem : "column_" + (index + 1)).slice(0, 55);
    let name = base, suffix = 2;
    while (used.has(name)) name = base + "_" + suffix++;
    used.add(name); return name;
  });
}
export function inferColumns(data: ImportData): ImportColumn[] {
  const names = columnNames(data.headers);
  return names.map((name, index) => {
    const values = data.rows.map(row => row[index]).filter((v): v is string => v !== null);
    let type = "text";
    if (values.length && values.every(v => /^(true|false)$/i.test(v))) type = "boolean";
    else if (values.length && values.every(v => integer.test(v) && BigInt(v) >= -(2n ** 63n) && BigInt(v) < 2n ** 63n)) type = "bigint";
    else if (values.length && values.every(v => numeric.test(v))) type = "numeric";
    return { name, type, description: data.headers[index] };
  });
}
export function normalizeRows(matrix: unknown[][]): ImportData {
  const text = (v: unknown): string | null => v === null || v === undefined || v === "" ? null : v instanceof Date ? v.toISOString() : String(v);
  if (!matrix.length || !matrix[0].length || matrix[0].length > 100) throw new Error("Use a header row with 1–100 columns.");
  const headers = matrix[0].map((v, i) => text(v) || "Column " + (i + 1));
  const rows = matrix.slice(1).filter(row => row.some(v => text(v) !== null)).map((row, index) => {
    if (row.length > headers.length) throw new Error(`Row ${index + 2} has more values than the header. Fix the file or use an Agent to reshape it.`);
    return headers.map((_, i) => text(row[i]));
  });
  if (rows.length > 10_000) throw new Error("This file has more than 10,000 rows. Use the Agent import path to upload it in batches.");
  return { headers, rows };
}
export async function sheetsFor(file: File): Promise<string[]> {
  if (file.size > 10 * 1024 * 1024) throw new Error("Browser uploads support files up to 10 MB. Use the Agent import path for larger files.");
  if (/\.xlsx$/i.test(file.name)) return (await workbook(file)).map(sheet => sheet.sheet);
  if (!/\.(csv|tsv)$/i.test(file.name)) throw new Error("Choose a CSV, TSV or XLSX file. Use an Agent to convert other formats.");
  return [];
}
export async function readImport(file: File, sheet: string): Promise<ImportData> {
  if (/\.xlsx$/i.test(file.name)) {
    const selected = (await workbook(file)).find(item => item.sheet === sheet);
    if (!selected) throw new Error("Choose an available worksheet.");
    return normalizeRows(selected.data);
  }
  const result = Papa.parse<string[]>(await file.text(), { skipEmptyLines: true, preview: 10_002, delimiter: /\.tsv$/i.test(file.name) ? "\t" : "" });
  const error = result.errors.find(error => error.code !== "UndetectableDelimiter");
  if (error) throw new Error(`Could not read the file: ${error.message}`);
  if (result.data.some(row => row.some(value => value.includes("\uFFFD")))) throw new Error("Use UTF-8 CSV, or let an Agent convert the file's encoding first.");
  return normalizeRows(result.data);
}
export function importBody(name: string, description: string, columns: ImportColumn[], data: ImportData) {
  if (columns.length !== data.headers.length) throw new Error("Keep one column for each source field, in source order.");
  const rows = data.rows.map(values => Object.fromEntries(columns.map((column, i) => [column.name, values[i]])));
  const body = { name, description, columns, rows };
  return body;
}
export function importBatches(rows: Record<string, string | null>[]): Record<string, string | null>[][] {
  const batches:Record<string,string|null>[][]=[];let batch:Record<string,string|null>[]=[];let size=0;
  for(const row of rows){const bytes=new TextEncoder().encode(JSON.stringify(row)).length+1;
    if(bytes>90*1024)throw new Error("A row is too large for an upload batch. Use an Agent to reshape oversized values.");
    if(batch.length && (batch.length>=500 || size+bytes>90*1024)){batches.push(batch);batch=[];size=0;}
    batch.push(row);size+=bytes;
  }
  if(batch.length)batches.push(batch);return batches;
}

export function agentImportPrompt() {
  return `Use Recruitment Superpower to import my local data file as a private table in ATS.
File path: [replace with the absolute file path]
Table name and purpose: [describe the name and intended analysis]

Read the table import instructions in the installed Recruitment Superpower Builder (builder/tables.md). If this installed entry lacks builder/import_table.py, update Recruitment Superpower through its documented Setup update path first. Use its builder/import_table.py scaffold: inspect the file first, then upload it through the authenticated APIs. For XLSX, inspect the worksheets and use the intended one. If headers, encoding, nested data, dates or numeric formats need conversion, prepare a converted copy while keeping the original intact; preserve identifiers and exact numbers. Review the inferred columns and use --schema when explicit SQL types or column names are needed.
Use the scaffold's bounded batches and keep its receipt. Reuse the same --receipt to resume interrupted imports; server-side batch receipts prevent duplicate writes. Data becomes queryable only after the import completes. Do not access the database, choose another user's namespace, or deploy/restart a service.
After upload, report the returned users/<my-user-id>/tables/<table-name> asset path, imported row count and Semantics link. Verify the data through run_sql, which uses the same API as the table preview.`;
}
