import type { FormController } from "@/lib/pages/use-form";
import type { Item, Result } from "./network";
import { write } from "./network";

export type Kind = "document" | "spreadsheet" | "taskList";
export type Folder = { id: string; name: string; parentId: string | null };
export type LibraryItem = Item & {
  kind: Kind;
  cellCount: number;
  updatedBy: string;
  folderId: string | null;
};
export type Files = Result<LibraryItem> & { types: Kind[]; creatable: Kind[]; folders: Folder[] };
export type FileKey = Pick<LibraryItem, "id" | "kind">;

export function ancestors(folders: Folder[], id?: string | null) {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const path: Folder[] = [];
  while (id) {
    const folder = byId.get(id);
    if (!folder) break;
    path.unshift(folder);
    id = folder.parentId;
  }
  return path;
}

export function destinations(folders: Folder[], exclude?: string) {
  return [
    { value: "root", label: "Top level" },
    ...folders.flatMap((folder) => {
      const chain = ancestors(folders, folder.id);
      return chain.some((f) => f.id === exclude)
        ? []
        : [{ value: folder.id, label: chain.map((f) => f.name).join(" / ") }];
    }),
  ];
}

export function filingActions(idField: string, refresh: () => void, removed: () => void) {
  async function save(payload: object) {
    const receipt = await write<{ id: string }>("/api/workspace/folders", "POST", payload);
    refresh();
    return receipt;
  }
  type Values = FormController["values"];
  const parent = (v: Values) => (v.destination === "root" ? undefined : v.destination);
  return {
    createFolder: (v: Values) =>
      save({ action: "create", name: v.folderName, parentId: v.folderId || undefined }),
    renameFolder: (v: Values) => save({ action: "rename", name: v.folderName, id: v.folderId }),
    moveFolder: (v: Values) => save({ action: "move", id: v.folderId, parentId: parent(v) }),
    removeFolder: async (v: Values) => {
      const receipt = await save({ action: "remove", id: v.folderId });
      removed();
      return receipt;
    },
    moveFile: (v: Values) => save({ action: "file", id: v[idField], kind: v.fileKind, parentId: parent(v) }),
  };
}
