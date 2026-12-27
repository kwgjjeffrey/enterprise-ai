import { labelFor, validatePath, type SemanticObject } from "@/features/chat/semantic-objects";

// Serialized offsets count Unicode scalars, not DOM (UTF-16) offsets.
export type InlineSpan = { start: number; end: number; path: string };
export type MessageText = { body: string; references?: InlineSpan[] };
export type Reference = { label: string; path: string };

export function reference({ name, path }: SemanticObject): Reference {
  return { label: labelFor(name), path };
}

export function isReference(value: unknown): value is Reference {
  if (!value || typeof value !== "object") return false;
  const { label, path } = value as Reference;
  if (
    typeof label !== "string" ||
    typeof path !== "string" ||
    path.includes("#") ||
    !label ||
    label.trim() !== label ||
    label.startsWith("@") ||
    Array.from(label).length > 96 ||
    /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(label)
  )
    return false;
  try {
    validatePath(path);
    return true;
  } catch {
    return false;
  }
}

export function parts({ body, references }: MessageText): (string | Reference)[] {
  if (!Array.isArray(references) || !references.length || references.length > 64) return [body];
  const chars = Array.from(body);
  const result: (string | Reference)[] = [];
  let i = 0;
  for (const span of references) {
    if (
      !span ||
      !Number.isInteger(span.start) ||
      !Number.isInteger(span.end) ||
      span.start < i ||
      span.end <= span.start ||
      span.end > chars.length ||
      chars[span.start] !== "@"
    )
      return [body];
    const item = { label: chars.slice(span.start + 1, span.end).join(""), path: span.path };
    if (!isReference(item)) return [body];
    if (span.start > i) result.push(chars.slice(i, span.start).join(""));
    result.push(item);
    i = span.end;
  }
  if (i < chars.length) result.push(chars.slice(i).join(""));
  return result;
}

export function trimMessage({ body, references }: MessageText): MessageText {
  if (!references?.length) return { body: body.trim() };
  const offset = Array.from(body.slice(0, body.length - body.trimStart().length)).length;
  return {
    body: body.trim(),
    references: references.map(({ start, end, path }) => ({
      start: start - offset,
      end: end - offset,
      path,
    })),
  };
}

export function spaceAfter(next: string) {
  return /^[\s,.;:!?，。！？、；：]/u.test(next) ? "" : " ";
}

export function triggerAfter(previous: string) {
  return !/[a-zA-Z0-9._+-]$/.test(previous);
}
