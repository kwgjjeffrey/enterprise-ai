import type { fieldTypes } from "./schema";
export type Option = { id: string; name: string; color?: string };
export type Identity = {
  type: "member" | "agent";
  id: string;
  name?: string;
  username?: string;
  avatarUrl?: string | null;
};
export type Value = string | number | boolean | null | string[] | Identity;
export type Cells = Record<string, Value>;
export type Field = {
  id: string;
  name: string;
  type: keyof typeof fieldTypes;
  required?: boolean;
  options?: Option[];
  accepts?: Identity["type"][];
  dataSource?: object;
};
export type Item = { id: string; values: Cells };
export type TaskList = {
  version: 1;
  id: string;
  title: string;
  roles: { title: string; status?: string; assignee?: string };
  fields: Field[];
  items: Item[];
};
export type Snapshot = {
  list: TaskList;
  archived: boolean;
  revision: number;
  ownerId: string;
  role: "viewer" | "editor" | "owner";
  members: { userId: string; name: string; role: string }[];
};
export type Edit = {
  taskId?: string;
  fieldId?: string;
  field?: Field;
  expected?: Cells | Field;
  changes?: Cells | Partial<Field>;
  values?: Cells;
  title?: string;
  previousTitle?: string;
};
export type Result = { id: string; revision: number; taskId: string | null };
export const colors = [
  "#e2e8f0",
  "#dbeafe",
  "#fef3c7",
  "#dcfce7",
  "#fee2e2",
  "#ede9fe",
  "#fce7f3",
  "#ccfbf1",
];
export const color = (o: Option, i: number) =>
  o.color && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : colors[i % colors.length];
export function parseList(source: string) {
  const fences = [...source.matchAll(/^```colab-task-list[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gm)];
  if (fences.length > 1) throw Error("Choose one task list to import.");
  let data;
  try {
    data = JSON.parse(fences[0]?.[1] ?? source.trim());
  } catch {
    throw Error("Choose valid JSON or a single Colab task list block.");
  }
  if (!data || data.version !== 1 || !Array.isArray(data.fields) || !Array.isArray(data.items) || !data.roles)
    throw Error("Choose a version 1 task list.");
  return data as TaskList;
}
export function portable(list: TaskList) {
  // The destination installs its own authorized directory method.
  return { ...list, fields: list.fields.map(({ dataSource, ...f }) => f) };
}
export const personName = (v: Identity) => v.name || v.username || v.id;
export function display(f: Field, v?: Value): string {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map((id) => display(f, id)).join(", ");
  if (typeof v === "object") return personName(v);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return f.options?.find((o) => o.id === v)?.name ?? String(v);
}
export function newTask(list: TaskList, filter = "") {
  const { title, status } = list.roles;
  const first = list.fields.find((f) => f.id === status)?.options?.[0];
  const values: Cells = { [title]: "New task" };
  if (status && first) values[status] = filter || first.id;
  return values;
}
export function ordered(list: TaskList, params: Record<string, unknown>) {
  const q = String(params.q ?? "")
    .trim()
    .toLocaleLowerCase();
  const find = (id: unknown) => list.fields.find((f) => f.id === id);
  const status = find(list.roles.status),
    sort = find(params.sort),
    group = find(params.group);
  const items = list.items.filter(
    (i) =>
      (!params.filter || !status || i.values[status.id] === params.filter) &&
      (!q || list.fields.some((f) => display(f, i.values[f.id]).toLocaleLowerCase().includes(q))),
  );
  if (sort)
    items.sort((a, b) => {
      const x = a.values[sort.id],
        y = b.values[sort.id];
      if (x == null || y == null) return Number(x == null) - Number(y == null);
      const r =
        typeof x === "number" && typeof y === "number"
          ? x - y
          : sort.type === "single_select" && sort.options
            ? sort.options.findIndex((o) => o.id === x) - sort.options.findIndex((o) => o.id === y)
            : display(sort, x).localeCompare(display(sort, y), undefined, { numeric: true });
      return params.direction === "desc" ? -r : r;
    });
  const groups = new Map<string, { name: string; items: Item[] }>();
  for (const item of items) {
    const v = group ? item.values[group.id] : null;
    const key =
      v && typeof v === "object" && !Array.isArray(v) ? v.type + ":" + v.id : JSON.stringify(v ?? null);
    if (!groups.has(key)) groups.set(key, { name: group ? display(group, v) || "Empty" : "", items: [] });
    groups.get(key)!.items.push(item);
  }
  return [...groups.values()];
}
