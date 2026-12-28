import type { ObjectData } from "./semantic-objects";

// All fields can originate in an older transcript. Render plain data only.
export type RecordData = Record<string, unknown>;
export const record = (v: unknown): RecordData =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? v as RecordData : {};
export const rows = (v: unknown): RecordData[] => Array.isArray(v) ? v.map(record) : [];
export const plain = (v: unknown) =>
  typeof v === "string" || typeof v === "number" ? String(v) : typeof v === "boolean" ? (v ? "Yes" : "No") : "";
export const label = (key: string) => key.charAt(0).toUpperCase() + key.slice(1).replace(/[A-Z]/g, c => " " + c.toLowerCase());
export const count = (n: number, noun: string) => n + " " + noun + (n === 1 ? "" : "s");
export const isSheet = (data: ObjectData) => ["workbook", "worksheet", "range"].includes(data.type);
export const messages = (data: ObjectData) => rows(data.preview?.messages?.items);

export function coverage(data: ObjectData) {
  if (data.type === "calendar") return "Availability · " + plain(data.timeZone);
  if (data.type === "taskList" || data.type === "task") {
    const n = rows(data.items).length;
    return typeof data.total === "number" && n !== data.total ? n + " of " + count(data.total,"task") : count(n,"task");
  }
  if (isSheet(data)) {
    const cells = rows(data.cells);
    const total = typeof data.cellCount === "number" ? data.cellCount : cells.length;
    const shown = total === cells.length ? count(total, "cell") :
      cells.length + " of " + total.toLocaleString("en-US") + (total === 1 ? " cell" : " cells");
    const status = data.calculation === "unavailable" ? "Saved inputs only"
      : cells.some(c => c.truncated || c.displayTruncated) ? "Some values shortened"
      : data.next || data.complete === false || total > cells.length ? "Partial data"
      : data.complete === true ? "All cells included" : "";
    return [shown, status].filter(Boolean).join(" · ");
  }
  if (data.type === "chat") {
    const n = messages(data).length;
    const members = typeof data.memberCount === "number" ? count(data.memberCount, "member") : "";
    return [members, data.preview?.messages ? count(n, n && data.preview.messages.next ? "recent message" : "message") : ""]
      .filter(Boolean).join(" · ");
  }
  if (data.type === "asset") return "Name and address only";
  if (typeof data.text === "string") {
    const scope = data.path.includes("#text=") ? "Selected text" : label(data.type);
    return [scope, count(Array.from(data.text).length, "character"), data.next ? "Excerpt" : ""].filter(Boolean).join(" · ");
  }
  return label(data.type) + (data.next ? " · Excerpt" : "");
}

// Links advertise reads. They are not evidence that the agent has read a
// relation, or that the user will still have access at a later time.
export function followUps(data: ObjectData) {
  const labels = new Set<string>();
  const names = new Map([
    ["members", "Member list"], ["messages", "Message history"], ["chat", "Conversation"],
    ["message", "Full message"], ["document", "Full document"], ["workbook", "Full workbook"],
    ["schema", "Field definitions"], ["applications", "Applications"],
  ]);
  if (data.type === "asset") labels.add("Asset definition");
  if (data.next) labels.add(isSheet(data) ? "More cells" : data.type==="taskList" ? "More tasks" : "Remaining text");
  if (rows(data.cells).some(cell => cell.truncated || cell.displayTruncated)) labels.add("Full cell values");
  for (const [key, path] of Object.entries(record(data.links))) {
    if (typeof path !== "string" || !path.startsWith("sem://") || path === data.path) continue;
    const preview = data.preview?.[key];
    if (preview) {
      if (preview.next) labels.add(key === "messages" ? "Earlier messages" : "More " + key);
    } else {
      labels.add(names.get(key) ?? label(key));
    }
  }
  for (const m of messages(data)) {
    if (m.next) labels.add("Full message text");
    if (m.attachment) labels.add("Attachments");
  }
  return [...labels];
}

export function tableData(cells: RecordData[]) {
  const entries = new Map<string, RecordData>();
  const columns = new Set<string>(), numbers = new Set<number>();
  for (const cell of cells) {
    const address = plain(cell.address);
    const match = /^([A-Z]{1,6})([1-9][0-9]{0,8})$/.exec(address);
    if (!match || entries.has(address)) return null;
    columns.add(match[1]);
    numbers.add(Number(match[2]));
    entries.set(address, cell);
  }
  // A sparse selection must not allocate a grid as large as its bounding box.
  if (columns.size * numbers.size > Math.max(cells.length * 5, 100)) return null;
  return {
    columns: [...columns].sort((a,b) => a.length - b.length || a.localeCompare(b)),
    numbers: [...numbers].sort((a,b) => a-b),
    entries,
  };
}
