export type Preview = { columns: { name: string; type: string }[]; rows: unknown[][]; rowCount: number; limit: number; truncated: boolean };
class SqlNumber { constructor(readonly text: string) {} }

/** Read numeric tokens before JavaScript's Number conversion can lose SQL precision. */
export function parsePreview(text: string, select: (value: unknown) => unknown = value => value): Preview {
  const parse = JSON.parse as (text: string, reviver: (key: string, value: unknown, context?: { source?: string }) => unknown) => Preview;
  const decoded = parse(text, (_key, value, context) => {
    if (typeof value !== "number") return value;
    if (context?.source) return new SqlNumber(context.source);
    if (!Number.isSafeInteger(value)) throw new Error("This browser cannot display the query's numeric values accurately.");
    return new SqlNumber(String(value));
  });
  const result = select(decoded) as Preview;
  const count = (value: unknown) => Number(value instanceof SqlNumber ? value.text : value);
  return { ...result, rowCount: count(result.rowCount), limit: count(result.limit) };
}
function json(value: unknown): string {
  if (value instanceof SqlNumber) return value.text;
  if (Array.isArray(value)) return "[" + value.map(json).join(",") + "]";
  if (value !== null && typeof value === "object") return "{" + Object.entries(value).map(([key, item]) => JSON.stringify(key) + ":" + json(item)).join(",") + "}";
  return JSON.stringify(value) ?? "";
}
export function displayCell(value: unknown): string {
  return value === null ? "NULL" : value instanceof SqlNumber ? value.text : typeof value === "object" ? json(value) : String(value);
}
