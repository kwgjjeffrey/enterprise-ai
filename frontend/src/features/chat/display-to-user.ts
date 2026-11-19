import { parsePreview, type Preview } from '../semantics/preview';

export type PageSnapshot = { asset_path: string; section?: string; params: Record<string, unknown> };
export type DisplayRecord = { key: string } & (
  | { type: 'sql'; sql: string; data: Preview }
  | { type: 'page'; data: PageSnapshot }
  | { type: 'error'; message: string }
);
type ToolPart = { type: string; toolCallId?: string; result?: unknown };
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Read tool outputs only. Raw exec results can wrap stdout in JSON/text parts. */
function outputTexts(value: unknown, depth = 0): string[] {
  if (depth > 8 || value === undefined || value === null) return [];
  if (typeof value === 'string') {
    const nested: string[] = [];
    for (const candidate of new Set([value, ...value.split('\n')])) {
      if (!/^[\s]*[\[{\"]/.test(candidate)) continue;
      try { nested.push(...outputTexts(JSON.parse(candidate), depth + 1)); } catch { /* Ordinary terminal text. */ }
    }
    return [value, ...nested];
  }
  if (Array.isArray(value)) return value.flatMap(item => outputTexts(item, depth + 1));
  if (!object(value)) return [];
  return ['output', 'stdout', 'content', 'text'].flatMap(key => outputTexts(value[key], depth + 1));
}

function readRecord(xml: string, fallbackKey: string): DisplayRecord {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const root = document.documentElement;
  const key = root.getAttribute('id') || fallbackKey;
  const unavailable = (): DisplayRecord => ({ key, type: 'error', message: 'This result is incomplete or unavailable.' });
  if (document.querySelector('parsererror') || root.tagName !== 'display_to_user' || root.getAttribute('version') !== '1' || root.children.length) return unavailable();
  try {
    const text = root.textContent || '';
    const value: unknown = JSON.parse(text);
    if (!object(value) || !object(value.data)) return unavailable();
    if (root.getAttribute('type') === 'page') {
      const data = value.data;
      if (typeof data.asset_path !== 'string' || !data.asset_path || !object(data.params) || data.section !== undefined && typeof data.section !== 'string') return unavailable();
      return { key, type: 'page', data: data as PageSnapshot };
    }
    if (root.getAttribute('type') !== 'sql' || typeof value.sql !== 'string') return unavailable();
    const data = parsePreview(text, decoded => (decoded as {data: unknown}).data);
    if (!Array.isArray(data.columns) || !data.columns.every(column => object(column) && typeof column.name === 'string' && typeof column.type === 'string') ||
      !Array.isArray(data.rows) || !data.rows.every(row => Array.isArray(row) && row.length === data.columns.length) ||
      !Number.isSafeInteger(data.rowCount) || data.rowCount !== data.rows.length || !Number.isSafeInteger(data.limit) || data.limit < 1 || typeof data.truncated !== 'boolean') return unavailable();
    return { key, type: 'sql', sql: value.sql, data };
  } catch { return unavailable(); }
}

/** A pure projection of the same recorded output for live and historical messages. */
export function displayRecords(parts: readonly ToolPart[]): DisplayRecord[] {
  const records = new Map<string, DisplayRecord>();
  for (const part of parts) {
    if (part.type !== 'tool-call') continue;
    for (const text of outputTexts(part.result)) {
      const lines = text.split(/\r?\n/);
      for (let index = 0; index < lines.length; index++) {
        const line = lines[index].trim();
        if (!line.startsWith('<display_to_user') || !/^<display_to_user(?:\s|\/?>)/.test(line)) continue;
        const record = readRecord(line, (part.toolCallId || 'tool') + ':' + index);
        records.set(record.key, record);
      }
    }
  }
  return [...records.values()];
}
