import { assetObject, labelFor, type SemanticObject } from "./semantic-objects";
import { filterAssets, type AssetEntry } from "../semantics/tree";

export const categories = {
  all: "All",
  docs: "Docs",
  messages: "Messages",
  calendar: "Calendar",
  people: "People",
  ats: "ATS",
  assets: "Assets",
} as const;
export type Category = keyof typeof categories;
export const kinds = {
  document: ["Doc", "docs"],
  workbook: ["Sheet", "docs"],
  taskList: ["Task list", "docs"],
  task: ["Task", "docs"],
  range: ["Cells", "docs"],
  chat: ["Chat", "messages"],
  message: ["Message", "messages"],
  event: ["Event", "calendar"],
  calendar: ["Calendar", "calendar"],
  person: ["Person", "people"],
  candidate: ["Candidate", "ats"],
  application: ["Application", "ats"],
  job: ["Job", "ats"],
  asset: ["Asset", "assets"],
} as const;
type Kind = keyof typeof kinds;
export type ObjectHit = {
  path: string;
  type: Kind;
  name: string;
  revision?: string;
  detail?: string;
  snippet?: string;
  personId?: string;
  avatarUrl?: string;
  time?: number;
};
export type SearchPage = { items: ObjectHit[]; next: number | null };
export type Choice = {
  object: SemanticObject;
  kind: Kind;
  title: string;
  detail: string;
  current?: boolean;
  hit?: ObjectHit;
};

const aliases: Record<string, Category> = {
  docs: "docs",
  文档: "docs",
  表格: "docs",
  sheets: "docs",
  tasks: "docs",
  任务: "docs",
  chats: "messages",
  messages: "messages",
  消息: "messages",
  聊天: "messages",
  calendar: "calendar",
  日历: "calendar",
  people: "people",
  人员: "people",
  ats: "ats",
  assets: "assets",
  资产: "assets",
};

export function searchScope(selected: Category, raw: string) {
  const q = raw.trim();
  const alias = q.toLowerCase();
  if (selected === "all" && Object.hasOwn(aliases, alias)) return { scope: aliases[alias], q: "" };
  return { scope: selected, q };
}

export function objectChoices(
  source: SemanticObject | null,
  items: ObjectHit[],
  assets: AssetEntry[],
  scope: Category,
  q: string,
) {
  const choices = new Map<string, Choice>();
  const needle = q.toLowerCase();
  function push(choice: Choice) {
    if (!choices.has(choice.object.path)) choices.set(choice.object.path, choice);
  }
  if (source && Object.hasOwn(kinds, source.type)) {
    const kind = source.type as Kind;
    const [type, category] = kinds[kind];
    if ((scope === "all" || scope === category) && (!q || source.name.toLowerCase().includes(needle)))
      push({
        object: source,
        title: source.name,
        kind,
        detail: "Current " + type.toLowerCase(),
        current: true,
      });
  }
  const rank = (item: ObjectHit) => {
    const name = (item.snippet || item.name).toLowerCase();
    return name === needle ? 0 : name.startsWith(needle) ? 1 : name.includes(needle) ? 2 : 3;
  };
  // Compare across sources without losing the server's order within a source.
  const sorted = q ? [...items].sort((a, b) => rank(a) - rank(b)) : items;
  for (const hit of sorted) {
    if (!Object.hasOwn(kinds, hit.type)) continue;
    const kind = hit.type;
    const [type, category] = kinds[kind];
    if (scope !== "all" && scope !== category) continue;
    const title = hit.snippet || hit.name;
    const detail = kind === "message" ? [hit.name, hit.detail].filter(Boolean).join(" · ") : hit.detail;
    // A search snippet may start mid-message. It is display metadata only,
    // never the authoritative body or a text selection.
    const name = kind === "message" ? labelFor(hit.name + " · Message")
      : kind === "calendar" ? calendarLabel(hit.name) : hit.name;
    const object: SemanticObject = {
      type: kind,
      path: hit.path,
      name,
      ...(hit.revision != null && { revision: hit.revision }),
    };
    if (kind === "message") {
      object.author = hit.name;
      object.snippet = hit.snippet;
    }
    push({
      object,
      title,
      kind,
      detail: [kind === "chat" ? "" : type, detail].filter(Boolean).join(" · "),
      hit,
    });
  }
  if (scope === "assets" || (scope === "all" && q)) {
    for (const entry of filterAssets(assets, q)) {
      const object = assetObject(entry);
      push({ object, kind: "asset", title: object.name, detail: entry.type + " · " + entry.asset_path });
    }
  }
  return [...choices.values()];
}

export function calendarLabel(owner: string) {
  return labelFor(Array.from(owner).slice(0,85).join("") + " · Calendar");
}
