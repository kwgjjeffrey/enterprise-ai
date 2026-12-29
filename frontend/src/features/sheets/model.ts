export const MAX_ROWS = 100_000;
export const MAX_COLUMNS = 1_024;
export const MAX_CELLS = 100_000;
export const MAX_EDITS = 10_000;
export const MAX_CELL_CHARS = 32_767;
export const MAX_TABS = 32;

export interface Summary {
  id: string;
  title: string;
  ownerId: string;
  ownerName: string;
  role: "owner" | "editor" | "viewer";
  updatedBy: string;
  updatedAt: number;
  revision: number;
  cellCount: number;
  archived: boolean;
}
export interface Books {
  items: Summary[];
  hasMore: boolean;
}
export interface Tab {
  id: string;
  name: string;
}
export interface Member {
  id: string;
  name: string;
  role: "editor" | "viewer";
}
export interface Metadata extends Summary {
  tabs: Tab[];
  members: Member[];
}
export interface Snapshot extends Metadata {
  full: boolean;
  cells: Cell[];
}
export interface Receipt {
  id: string;
  revision: number;
  tabId: string | null;
}
export interface Style {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  fill?: string;
  align?: "left" | "center" | "right";
  format?: "number" | "integer" | "decimal" | "currency" | "percent" | "date";
}
export interface Edit {
  address: string;
  input?: string;
  style?: Style;
}
export interface InitialTab {
  name: string;
  cells: Edit[];
}
export interface Cell extends Required<Edit> {
  tabId: string;
}
export interface CellResult {
  tabId: string;
  address: string;
  display: string;
  type: "number" | "text" | "logical" | "error" | "blank" | "pending";
  spill: boolean;
}
export interface Point {
  row: number;
  col: number;
}
export interface Area {
  start: Point;
  end: Point;
  width: number;
  height: number;
  size: number;
}
export interface Structure {
  action: "rename" | "addTab" | "renameTab" | "deleteTab" | "archive" | "restore";
  tabId?: string;
  name?: string;
}
export interface Access {
  userId: string;
  role: "editor" | "viewer" | "remove";
}
export type Template = "blank" | "budget" | "tracker" | "pipeline";

export function columnName(col: number) {
  let result = "";
  for (; col > 0; col = Math.floor((col - 1) / 26)) result = String.fromCharCode(65 + ((col - 1) % 26)) + result;
  return result;
}
export const address = (row: number, col: number) => columnName(col) + row;
export function point(value: string): Point {
  const match = /^([a-zA-Z]{1,3})([1-9][0-9]{0,5})$/.exec(value.trim());
  if (!match) throw new Error("Enter an address such as A1 or B2:C12.");
  let col = 0;
  for (const ch of match[1].toUpperCase()) col = col * 26 + ch.charCodeAt(0) - 64;
  const row = Number(match[2]);
  if (row > MAX_ROWS || col > MAX_COLUMNS) throw new Error("Use a cell between A1 and AMJ100000.");
  return { row, col };
}
export function rectangle(a: Point, b = a): Area {
  const start = { row: Math.min(a.row, b.row), col: Math.min(a.col, b.col) };
  const end = { row: Math.max(a.row, b.row), col: Math.max(a.col, b.col) };
  const width = end.col - start.col + 1,
    height = end.row - start.row + 1;
  if (width * height > MAX_EDITS) throw new Error("Select at most 10,000 cells at a time.");
  return { start, end, width, height, size: width * height };
}
export function area(range: string) {
  const parts = range.split(":");
  if (parts.length > 2) throw new Error("Enter a single rectangular range.");
  return rectangle(point(parts[0]), point(parts.at(-1)!));
}
export const topLeft = (a: Area) => address(a.start.row, a.start.col);
export function rangeName(a: Area) {
  return a.size === 1 ? topLeft(a) : topLeft(a) + ":" + address(a.end.row, a.end.col);
}
// A shared link denotes a position in an existing workbook. Never copy the
// current query string, cell content, pending action or personal chat fragment.
export function workbookLink(origin: string, id: string, tabId: string, selection: Area) {
  const url = new URL("/sheets/" + encodeURIComponent(id), origin);
  url.searchParams.set("tabId", tabId);
  url.searchParams.set("range", rangeName(selection));
  return url.href;
}
export function linkedSelection(search: string, tabs: Tab[]) {
  const query = new URLSearchParams(search);
  if (!query.has("tabId") && !query.has("range")) return;
  const tabId = query.get("tabId") ?? tabs[0]?.id;
  if (!tabs.some((tab) => tab.id === tabId)) throw new Error("The linked worksheet is no longer available.");
  const target = area(query.get("range") ?? "A1");
  return { tabId, range: rangeName(target) };
}
export function addresses(a: Area, limit = a.size) {
  const items: string[] = [];
  for (let row = a.start.row; row <= a.end.row && items.length < limit; row++)
    for (let col = a.start.col; col <= a.end.col && items.length < limit; col++) items.push(address(row, col));
  return items;
}
export function belongs(a: Area, row: number, col: number) {
  return a.start.row <= row && row <= a.end.row && a.start.col <= col && col <= a.end.col;
}
export const empty = (cell: Required<Edit>) => !cell.input && !Object.keys(cell.style).length;
export const blank = (tabId: string, address: string): Cell => ({ tabId, address, input: "", style: {} });
function sameStyle(a: Style, b: Style) {
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([k, value]) => b[k as keyof Style] === value)
  );
}
export function sameCell(a: Required<Edit>, b: Required<Edit>) {
  return a.input === b.input && sameStyle(a.style, b.style);
}

// A formatting-only operation must never round-trip the existing formula or
// cell content. Omitted fields are preserved by the transactional write.
export function changedFields(before: Required<Edit>, after: Required<Edit>): Edit {
  const change: Edit = { address: after.address };
  if (after.input !== before.input) change.input = after.input;
  if (!sameStyle(before.style, after.style)) change.style = after.style;
  return change;
}
export function styled(base: Style, format: string, color: string, toggleOn: boolean): Style {
  const style = { ...base };
  switch (format) {
    case "clear":
      return {};
    case "general":
      delete style.format;
      break;
    case "number":
    case "integer":
    case "decimal":
    case "currency":
    case "percent":
    case "date":
      style.format = format;
      break;
    case "left":
    case "center":
    case "right":
      style.align = format;
      break;
    case "color":
    case "fill":
      if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error("Use a six-digit hex color.");
      style[format] = color;
      break;
    case "bold":
    case "italic":
    case "underline":
    case "strike":
      if (toggleOn) style[format] = true;
      else delete style[format];
      break;
    default:
      throw new Error("Select a format.");
  }
  return style;
}
export function message(error: unknown) {
  return error instanceof Error ? error.message : String(error || "Unable to complete this operation.");
}
