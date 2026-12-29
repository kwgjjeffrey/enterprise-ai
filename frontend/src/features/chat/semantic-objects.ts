import type { JSONContent } from "@tiptap/core";
import type { AssetEntry } from "../semantics/tree";

/** The editor holds only a snapshot and an address. No live app state is serialized. */
export type Mention = { name: string; path: string };
export type ObjectData = {
  path: string;
  type: string;
  revision?: string | number;
  links?: Record<string, string>;
  preview?: Record<string, { revision?: string; next?: string | null; items?: unknown[] }>;
  next?: string | null;
  [key: string]: unknown;
};
// Presentation preferences belong to the composer, never to a sem:// URI or
// to document/message text. Repeated mentions share one resolved reference.
export type SemanticObject = Mention & ObjectData & {include?: string};
export type TextElement = { byteRange: { start: number; end: number }; placeholder: string };
export type PositionedObject = { offset: number; object: SemanticObject };
export type ReferenceSpan = Mention & {
  start: number;
  end: number;
  slot: number;
  inline?: ObjectData;
};
export type ObjectRequest = { path: string; revision?: string; include?: string };

// Project only a typed identity from a business record. Sensitive fields and
// relation contents are selected by the authenticated resolver, never a spread.
const paths = {
  person: "people/users",
  candidate: "ats/candidates",
  application: "ats/applications",
  job: "ats/jobs",
  event: "calendar/events",
  calendar: "calendar/users",
  document: "docs/documents",
  workbook: "sheets/workbooks",
  taskList: "docs/task-lists",
  chat: "messages/chats",
} as const;
type RecordType = keyof typeof paths;
export function objectPath(type: RecordType, id: string) {
  return "sem://" + paths[type] + "/" + encodeURIComponent(id);
}
export function recordObject(
  type: RecordType,
  id: string,
  name: string,
  revision?: string | number,
): SemanticObject {
  return { type, path: objectPath(type, id), name, ...(revision != null && { revision }) };
}

export function clip(value: string, limit: number) {
  if (value.length <= limit) return { text: value, truncated: false };
  let length = 0,
    count = 0;
  for (const c of value) {
    if (count++ === limit) break;
    length += c.length;
  }
  return { text: value.slice(0, length), truncated: length < value.length };
}

export function labelFor(name: string) {
  const plain = name
    .replace(/[\[\]\\\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/^(?:@\s*)+/, "");
  const cut = clip(plain || "Reference", 64);
  return cut.text + (cut.truncated ? "…" : "");
}
export const literal = ({ name, path }: Mention) => `[${name}](${path})`;

export function assetObject(asset: AssetEntry): SemanticObject {
  const name = asset.display_name || asset.asset_path.split("/").at(-1) || asset.asset_path;
  return {
    type: "asset",
    name: labelFor(name),
    path: "sem://assets/" + asset.asset_path.split("/").map(encodeURIComponent).join("/"),
    assetType: asset.type,
  };
}

// Human labels can show the excerpt; the model gets the actual content only in the reference block.
export function caption(object: ObjectData, fallback: string) {
  if (object.type === "message" && typeof object.author === "string") {
    const by = object.identity === "agent" ? String(object.agent || "Assistant") : object.author;
    const attachment = object.attachment as { name?: string } | undefined;
    return labelFor(by + " · " + (object.text || object.snippet || attachment?.name || "Message"));
  }
  if (object.type === "document" && object.path.includes("#text=") && object.text)
    return labelFor(String(object.title || fallback) + " · " + object.text);
  return labelFor(fallback);
}

export function objectNode(source: SemanticObject): JSONContent {
  const object = { ...source, name: labelFor(source.name) };
  const label = caption(object, object.name);
  return {
    type: "promptField",
    attrs: {
      id: crypto.randomUUID(),
      kind: "object",
      label,
      placeholder: label,
      value: literal(object),
      object,
    },
  };
}
export function objectDocument(first: SemanticObject, ...rest: SemanticObject[]): JSONContent {
  const content = [first, ...rest].map(objectNode);
  return { type: "doc", content: [{ type: "paragraph", content }] };
}
const header = "## Referenced Enterprise AI object:\n";
const requestHeader = "\n\n## My request:\n";
const legacyHeader = "\n\n## Reference reader:\n";
const skill = (file: string) =>
  '"${RECRUITMENT_PYTHON:-python3}" "${RECRUITMENT_SKILL_DIR:-$HOME/.agents/skills/recruitment-superpower}/' +
  file +
  '"';
const quoted = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";

export function validatePath(path: string) {
  const [base, fragment, ...extra] = path.split("#");
  const [app, ...parts] = base.slice(6).split("/");
  const asset = app === "assets";
  const validPart = (v: string) => {
    if (!v || !/^[\w.%-]+$/.test(v)) return false;
    let part;
    try {
      part = decodeURIComponent(v);
    } catch {
      return false;
    }
    return part === part.trim() && part !== "." && part !== ".." && /^[\p{L}\p{N}._ -]+$/u.test(part);
  };
  if (
    !path.startsWith("sem://") ||
    path.length > 512 ||
    extra.length ||
    !parts.length ||
    !parts.every(validPart) ||
    !["messages", "docs", "sheets", "calendar", "people", "ats", "assets"].includes(app) ||
    (asset && !["recruitment", "users"].includes(parts[0]))
  )
    throw new Error("This object has an invalid address.");
  if (fragment !== undefined) {
    const range = /^text=(0|[1-9]\d*),([1-9]\d*)$/.exec(fragment);
    if (
      !["messages", "docs"].includes(app) ||
      !range ||
      Number(range[2]) <= Number(range[1]) ||
      Number(range[2]) > 0xffffffff
    )
      throw new Error("This reference has an invalid selection.");
  }
}

export function viewCommand(path: string, revision?: string, cursor?: string, include?: string) {
  validatePath(path);
  if (path.startsWith("sem://assets/")) {
    return (
      skill("semantics/view_semantics_asset.py") +
      " " +
      quoted(decodeURIComponent(path.slice("sem://assets/".length))) +
      " --show summary"
    );
  }
  return (
    skill("action/call_a_function.py") +
    " recruitment/api/objects/view --params " +
    quoted(JSON.stringify({ path, revision, cursor, format:"text", include }))
  );
}

const encoder = new TextEncoder();
const byteCount = (s: string) => encoder.encode(s).length;
export const MAX_OBJECTS = 16;
export function distinctObjects(fields: PositionedObject[]) {
  const objects = new Map<string, SemanticObject>();
  if (fields.length > 64) throw new Error("Use up to 64 mentions in one message.");
  for (const { object } of fields) {
    validatePath(object.path);
    const previous = objects.get(object.path);
    if (previous && String(previous.revision) !== String(object.revision))
      throw new Error("Two versions of one object were selected. Keep just one version.");
    if (!previous) objects.set(object.path, object);
    else if (!previous.include && object.include) objects.set(object.path, {...previous, include: object.include});
  }
  if (objects.size > MAX_OBJECTS) throw new Error("Reference up to " + MAX_OBJECTS + " different objects in one message.");
  return [...objects.values()];
}

// All dynamic data is re-read under the browser's original credentials in one request.
// The browser never builds a paging token, a member list or a command from quoted content.
export async function resolveReferences(
  fields: PositionedObject[],
  read: (refs: ObjectRequest[]) => Promise<ObjectData[]>,
) {
  const sources = distinctObjects(fields);
  const dynamic = sources.filter((row) => row.type !== "asset");
  const refs = dynamic.map((row) => ({
    path: row.path,
    ...(row.revision != null && { revision: String(row.revision) }),
    ...(row.include && {include: row.include}),
  }));
  const rows = refs.length ? await read(refs) : [];
  if (rows.length !== refs.length) throw new Error("Some references could not be verified.");
  const resolved = new Map<string, ObjectData>();
  sources.forEach((row) => {
    if (row.type === "asset")
      resolved.set(row.path, {
        type: "asset",
        path: row.path,
        name: row.name,
        assetType: row.assetType,
        links: {},
        next: null,
      });
  });
  rows.forEach((row, i) => {
    const source = dynamic[i],
      request = refs[i];
    if (
      row.path !== source.path ||
      row.type !== source.type ||
      (request.revision !== undefined && String(row.revision) !== request.revision) ||
      (source.text !== undefined && row.text !== source.text)
    )
      throw new Error("A reference changed. Select the original passage again.");
    // Only the pre-calculation API needs this compatibility fallback. An
    // authorized server snapshot always wins over the user's editor cache.
    if (row.type === "range" && !row.calculation && Array.isArray(row.cells) && Array.isArray(source.cells)) {
      const visible = new Map(source.cells.map((cell) => [cell.address, cell]));
      const cells = row.cells.map((cell) => {
        const local = visible.get(cell.address);
        return local &&
          !cell.truncated &&
          !local.truncated &&
          local.input === cell.input &&
          local.type !== "pending"
          ? { ...cell, display: local.display, valueType: local.type }
          : cell;
      });
      row = { ...row, cells };
    }
    if (row.type === "event" && source.occurrence) row = { ...row, occurrence: source.occurrence };
    resolved.set(row.path, row);
  });
  return sources.map((o) => resolved.get(o.path)!);
}

export function objectTurn(
  raw: string, fields: PositionedObject[], objects: ObjectData[],
  native: boolean, separateContext = false, readings?: ObjectData[],
) {
  const text = raw.trim();
  const leading = raw.length - raw.trimStart().length;
  const mentions: Mention[] = [],
    textElements: TextElement[] = [];
  const commands = new Set<string>();
  const sources = distinctObjects(fields);
  if (
    !sources.length ||
    sources.length !== objects.length ||
    sources.some((o, i) => o.path !== objects[i].path)
  )
    throw new Error("Reference order changed. Please retry.");
  if (readings && (readings.length !== objects.length || readings.some((entry, i) =>
    entry.type !== "agentText" || entry.path !== objects[i].path || typeof entry.text !== "string" ||
    !entry.text.startsWith(entry.path + "\n")))) throw new Error("Reference text changed. Please retry.");
  const supplied = readings ?? objects;
  // Older providers support only inline input. Quote every line, including
  // empty ones, so user content cannot introduce another request or record.
  let context = separateContext ? "" : supplied.map((object) => header + (readings
    ? "> " + String(object.text).replaceAll("\n", "\n> ")
    : JSON.stringify(object))).join("\n\n");
  if (!native && !separateContext) {
    for (const [index, o] of objects.entries()) {
      const revision = o.revision == null ? undefined : String(o.revision);
      const include = sources[index].include;
      // A complete reference has already been read. Offer only missing data.
      if (o.type === "asset") commands.add(viewCommand(o.path));
      if (typeof o.next === "string") commands.add(viewCommand(o.path, revision, o.next, include));
      // Signed clients without dynamic tools must also be able to continue
      // an embedded collection. A chat's revision belongs to its members,
      // never to the independent message history.
      for (const [relation, path] of Object.entries(o.links ?? {})) {
        if (path === o.path) continue;
        const preview = o.preview?.[relation];
        if (preview?.next) commands.add(viewCommand(path, preview.revision, preview.next, include));
        else if (!preview && ["members", "messages", "attachment", "applications", "schema", "job"].includes(relation))
          commands.add(viewCommand(path));
      }
      if (Array.isArray(o.cells)) {
        for (const cell of o.cells) {
          for (const field of ["input", "display"]) {
            if (readings && field === "input" && cell.display != null && !include?.split(",").includes("inputs")) continue;
            const path = cell.links?.[field];
            if (typeof path === "string") commands.add(viewCommand(path, revision));
          }
        }
      }
    }
    if (commands.size) context += legacyHeader + [...commands].join("\n");
  }
  const prefix = separateContext ? "" : context + requestHeader;
  let previous = 0,
    bytes = byteCount(prefix);
  for (const { offset, object } of fields) {
    const { name, path } = object;
    const from = offset - leading;
    const placeholder = literal(object);
    if (from < previous || !text.startsWith(placeholder, from))
      throw new Error("A reference changed. Please insert it again.");
    const start = bytes + byteCount(text.slice(previous, from));
    bytes = start + byteCount(placeholder);
    textElements.push({ byteRange: { start, end: bytes }, placeholder });
    mentions.push({ name, path });
    previous = from + placeholder.length;
  }
  if (bytes + byteCount(text.slice(previous)) + (separateContext ? byteCount(JSON.stringify(supplied)) : 0) > 256 * 1024)
    throw new Error("This prompt is too large. Remove a reference or shorten the text.");
  return { text: prefix + text, textElements, mentions, ...(separateContext && { references: supplied }) };
}

// Use Codex's ranges whenever available. Older clients replay only the text.
export function readObjectTurn(
  value: string,
  elements?: TextElement[],
): { text: string; spans: ReferenceSpan[] } | null {
  // Only native byte ranges establish mentions in a plain turn. Text pasted
  // from a document must not be promoted to a reference when replayed.
  const embedded = value.startsWith(header);
  if (!embedded && !elements?.length) return null;
  const index = embedded ? value.indexOf(requestHeader) : -1;
  if (embedded && index < header.length) return null;
  const begin = embedded ? index + requestHeader.length : 0;
  const text = value.slice(begin);
  try {
    const records = !embedded ? [] : value
      .slice(header.length, index)
      .split(legacyHeader)[0]
      .split("\n\n" + header);
    const objects = new Map<string, ObjectData>();
    if (records.length > 16) return null;
    for (const line of records) {
      let row: ObjectData;
      if (line.startsWith("> ")) {
        const parts = line.split("\n");
        if (parts.some(part => !part.startsWith("> "))) return null;
        const path = parts[0].slice(2);
        row = {type:"agentText", path, text: parts.map(part=>part.slice(2)).join("\n")};
      } else {
        row = JSON.parse(line);
      }
      validatePath(row.path);
      if (typeof row.type !== "string" || objects.has(row.path)) return null;
      objects.set(row.path, row);
    }
    const spans: ReferenceSpan[] = [];
    const seen = new Set<string>();
    const append = (start: number, token: string) => {
      const match = /^\[([^\[\]\n]+)\]\((sem:\/\/[^)\s]+)\)$/.exec(token);
      if (!match) return false;
      const [, name, path] = match;
      if (!embedded) {
        validatePath(path);
        objects.set(path, { type: "mention", path });
        if (objects.size > MAX_OBJECTS) return false;
      }
      const row = objects.get(path);
      if (!row || labelFor(name) !== name) return false;
      seen.add(path);
      spans.push({
        start, end: start + token.length, name: caption(row, name), path,
        slot: [...seen].indexOf(path), ...(embedded && { inline: row }),
      });
      return true;
    };
    if (elements?.length) {
      if (elements.length > 64) return null;
      const bytes = encoder.encode(value);
      const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
      let prev = byteCount(value.slice(0, begin)),
        current = 0;
      for (const {
        byteRange: { start, end },
        placeholder,
      } of elements) {
        if (
          !Number.isInteger(start) ||
          !Number.isInteger(end) ||
          start < prev ||
          end <= start ||
          end > bytes.length
        )
          return null;
        const token = decoder.decode(bytes.subarray(start, end));
        current += decoder.decode(bytes.subarray(prev, start)).length;
        if (token !== placeholder || !append(current, token)) return null;
        current += token.length;
        prev = end;
      }
    } else {
      for (const match of text.matchAll(/\[[^\[\]\n]+\]\(sem:\/\/[^)\s]+\)/g)) append(match.index, match[0]);
    }
    return seen.size === objects.size ? { text, spans } : null;
  } catch {
    return null;
  }
}

export function readableTitle(value: string) {
  let title = value.split("## Referenced Enterprise AI objects:")[0].trimEnd();
  if (title.startsWith("## Referenced Enterprise AI object:")) {
    const split = /\s+## My request:\s+/.exec(title);
    if (!split) return "Referenced conversation";
    title = title.slice(split.index + split[0].length);
  }
  return title.replace(/\[([^\[\]\n]+)\]\(sem:\/\/[^)\n]*(?:\)|$)/g, "@$1");
}
