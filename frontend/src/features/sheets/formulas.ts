import catalog from "./functions.json";
import { address, MAX_ROWS, MAX_COLUMNS, point, type Point } from "./model";

export type Formula = (typeof catalog.functions)[number];
export const functions = catalog.functions;
export const unavailable = new Set(catalog.unavailable);
export const byName = new Map(functions.map((fn) => [fn.name, fn]));
export const categories = [
  "All functions",
  "Database",
  "Date & time",
  "Engineering",
  "Financial",
  "Information",
  "Logical",
  "Lookup & reference",
  "Math",
  "Statistical",
  "Text",
  "Compatibility",
];
const popular = ["SUM", "AVERAGE", "COUNT", "IF", "SUMIF", "XLOOKUP", "MAX", "MIN", "VLOOKUP", "COUNTIF"];
export const common = popular.map((name) => byName.get(name)!);
export const signature = (fn: Formula) => fn.name + "(" + fn.args.join(", ") + ")";

export function searchFunctions(keyword: string, group = 0) {
  const q = keyword.trim().toUpperCase();
  const matches = group ? functions.filter((f) => f.group === group) : functions;
  if (!q) return matches;
  const terms = q.split(/\s+/);
  function score(f: Formula) {
    if (f.name === q) return 0;
    if (f.name.startsWith(q)) return 1;
    if (f.name.includes(q)) return 2;
    const text = (f.name + " " + categories[f.group] + " " + f.summary).toUpperCase();
    return terms.every((t) => text.includes(t)) ? 3 : 4;
  }
  return matches
    .map((fn) => ({ fn, rank: score(fn) }))
    .filter((item) => item.rank < 4)
    .sort(
      (a, b) => a.rank - b.rank || a.fn.name.length - b.fn.name.length || a.fn.name.localeCompare(b.fn.name),
    )
    .map(({ fn }) => fn);
}
export type Span = { start: number; end: number };
export type FormulaRange = { first: Point; last: Point; sheet?: string; index: number };
export type Insert = { input: string; caret: number; span: Span };
export function replace(input: string, span: Span, value: string): Insert {
  const end = span.start + value.length;
  return {
    input: input.slice(0, span.start) + value + input.slice(span.end),
    caret: end,
    span: { start: span.start, end },
  };
}
const lower = (a: Point, b: Point) => address(Math.min(a.row, b.row), Math.min(a.col, b.col));
const upper = (a: Point, b: Point) => address(Math.max(a.row, b.row), Math.max(a.col, b.col));
export function reference(first: Point, last: Point, sheet?: string) {
  const start = lower(first, last),
    end = upper(first, last);
  const prefix = sheet ? "'" + sheet.replaceAll("'", "''") + "'!" : "";
  return prefix + (start === end ? start : start + ":" + end);
}

// UI offsets use UTF-16 (selectionStart/End). The calculation worker converts
// these to character offsets for IronCalc. Ignore reference-looking strings.
const literal = /"(?:[^"]|"")*(?:"|$)|'(?:[^']|'')*(?:'|$)/g;
function mask(value: string) {
  return value.replace(literal, (v) => " ".repeat(v.length));
}
const refPattern =
  /(?<![\w$.])(\$?[a-z]{1,3}\$?[1-9]\d{0,6})(?::(\$?[a-z]{1,3}\$?[1-9]\d{0,6}))?(?![\w.!$]|\s*\()/gi;
export function ranges(input: string) {
  const result: (FormulaRange & Span & { coordinates: number })[] = [];
  for (const match of mask(input).matchAll(refPattern)) {
    try {
      const label =
        input[match.index - 1] === "!"
          ? /(?:'((?:[^']|'')+)'|([\p{L}\p{N}_.]+))!$/u.exec(
              input.slice(Math.max(0, match.index - 96), match.index),
            )
          : null;
      const cell = (a: string) => point(a.replaceAll("$", "").toUpperCase());
      result.push({
        sheet: label?.[1]?.replaceAll("''", "'") ?? label?.[2],
        first: cell(match[1]),
        last: cell(match[2] || match[1]),
        index: result.length,
        start: match.index - (label?.[0].length ?? 0),
        coordinates: match.index,
        end: match.index + match[0].length,
      });
      if (result.length >= 24) break;
    } catch {
      /* A partial identifier or a reference outside the current grid. */
    }
  }
  return result;
}

export function cycleAbsolute(input: string, cursor: number) {
  const range = ranges(input).find((x) => x.start <= cursor && cursor <= x.end);
  if (!range) return;
  const value = input
    .slice(range.coordinates, range.end)
    .replace(
      /(\$?)([a-z]+)(\$?)(\d+)/gi,
      (_, col, letters, row, digits) => (col ? "" : "$") + letters + (col === row ? "$" : "") + digits,
    );
  return replace(input, range, input.slice(range.start, range.coordinates) + value);
}

type Frame = { name: string; argument: number; offset: number };
// Derive synchronous insertion boundaries so pointer down need never wait for
// the worker (including a cold WASM download). Nested strings can contain
// separators, quotes, parentheses and even text that looks like a cell.
export function formulaContext(input: string, caret: number) {
  const left = input.slice(0, caret);
  const cleaned = mask(input);
  const stack: Frame[] = [];
  let at: Frame | undefined;
  let quoted = false,
    extra = false,
    unknown = "",
    arity = "";
  for (const m of input.matchAll(literal)) {
    if (
      m.index < caret &&
      (m.index + m[0].length > caret ||
        (m.index + m[0].length === caret && (m[0].length === 1 || m[0].at(-1) !== m[0][0])))
    )
      quoted = true;
  }
  const re = /[a-z_][\w.]*|[{},()]/gi;
  let arrayDepth = 0,
    identifier = "",
    last = 0;
  for (const match of cleaned.matchAll(re)) {
    const token = match[0];
    const offset = match.index + token.length;
    if (/^[a-z_]/i.test(token)) {
      identifier = token.toUpperCase();
      last = offset;
      continue;
    }
    if (token === "{") arrayDepth++;
    else if (token === "}") arrayDepth--;
    else if (token === "(") {
      const name = identifier && !cleaned.slice(last, match.index).trim() ? identifier : "";
      if (name && !byName.has(name) && !unknown) unknown = name;
      stack.push({ name, argument: 1, offset });
    } else if (token === ")") {
      const frame = stack.pop();
      if (!frame) extra = true;
      else if (frame.name) {
        const fn = byName.get(frame.name);
        const count = input.slice(frame.offset, offset - 1).trim() ? frame.argument : 0;
        if (fn && !fn.args.includes("...") && count > fn.args.length)
          arity = fn.name + " takes at most " + fn.args.length + " arguments.";
      }
    } else if (stack.length && !arrayDepth) stack[stack.length - 1].argument++;
    identifier = "";
    if (offset <= caret) at = stack.length ? { ...stack[stack.length - 1] } : undefined;
  }
  const prior = cleaned.slice(0, caret);
  const part = quoted ? undefined : /(?:^|[=+\-*/^&(<>,;:\s])([a-z_][\w.]*)$/i.exec(prior)?.[1];
  const prefix = part && (byName.has(part.toUpperCase()) || !/^[a-z]{1,3}[1-9]\d*$/i.test(part)) ? part : "";
  const fn = at && byName.get(at.name);
  const warning = extra
    ? "Unexpected closing parenthesis."
    : unknown
      ? unavailable.has(unknown)
        ? unknown + " is not supported in this version."
        : "Unknown function " + unknown + "."
      : arity;
  return {
    prefix,
    quoted,
    at,
    fn,
    warning,
    open: stack.length,
    canPoint: !quoted && /[=+\-*/^&(<>,;:!]\s*$/.test(left),
    start: caret - prefix.length,
  };
}

export function insertFunction(input: string, selection: Span, fn: Formula) {
  if (!input.startsWith("=")) {
    input = "=";
    selection = { start: 1, end: 1 };
  }
  const ctx = formulaContext(input, selection.start);
  const existing = /^[\w.]*\s*\(/.exec(input.slice(selection.end));
  const start = Math.max(1, ctx.start);
  const end = existing ? selection.end + existing[0].length : selection.end;
  return replace(input, { start, end }, fn.name + (fn.args.length || existing ? "(" : "()"));
}
export function pointSpan(input: string, selection: Span, last?: Span): Span | undefined {
  if (!input.startsWith("=") || (selection.start === 0 && selection.end === 0)) return;
  const ctx = formulaContext(input, selection.start);
  if (ctx.quoted) return;
  if (selection.start !== selection.end) return { ...selection, start: Math.max(1, selection.start) };
  if (last && last.end === selection.start) return last;
  if (ctx.canPoint) return selection;
  const ref = ranges(input).find((r) => r.start < selection.start && selection.start <= r.end);
  if (ref) return { start: ref.start, end: ref.end };
  if (ctx.prefix && !byName.has(ctx.prefix.toUpperCase())) return { start: ctx.start, end: selection.end };
  return;
}
export function finishFormula(input: string) {
  if (!input.startsWith("=")) return input;
  const ctx = formulaContext(input, input.length);
  if (!ctx.warning && !ctx.quoted && !ctx.canPoint && ctx.open > 0 && ctx.open <= 64)
    return input + ")".repeat(ctx.open);
  return input;
}
export const movePoint = (from: Point, dr: number, dc: number): Point => ({
  row: Math.max(1, Math.min(MAX_ROWS, from.row + dr)),
  col: Math.max(1, Math.min(MAX_COLUMNS, from.col + dc)),
});
