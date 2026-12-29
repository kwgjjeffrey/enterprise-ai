import { useEffect, useMemo, useRef, useState, type Key } from "react";
import Tree from "@rc-component/tree";
import "@rc-component/tree/assets/index.css";
import {
  ChevronRight,
  CirclePlus,
  Ellipsis,
  FileSpreadsheet,
  ListChecks,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Library,
  PanelLeft,
  Pencil,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SemanticControl } from "@/components/semantic-control";
import { libraryPath } from "@/lib/docs-navigation";
import { request } from "@/lib/api";
import type { FormController } from "@/lib/pages/use-form";
import {
  ancestors,
  destinations,
  type Files,
  type Kind,
  type FileKey,
  type LibraryItem,
  type Folder as Directory,
} from "./filing";
import { errorMessage } from "./network";

type TreeEntry = {
  key: string;
  title: string;
  isLeaf: boolean;
  file?: LibraryItem;
  folder?: Directory;
  children?: TreeEntry[];
};
type Command = "createFolder" | "renameFolder" | "moveFolder" | "removeFolder" | "moveFile";
type Operation = { action: Command; name: string; trigger: HTMLElement; current: string; previous: string };
type Props = {
  data?: Files;
  error?: string;
  active?: FileKey;
  folderId: string;
  choose: (folderId: string) => void;
  open: (kind: Kind, id: string) => void;
  start: (kind: Kind, folderId: string) => void;
  searchField: string;
  fileField: string;
  form: FormController;
  retry: () => void;
  mobile: boolean;
  toggle: () => void;
};
const titles = {
  createFolder: "New folder",
  renameFolder: "Rename folder",
  moveFolder: "Move folder",
  removeFolder: "Remove folder",
  moveFile: "Move file",
};
const commands = {
  createFolder: "Create",
  renameFolder: "Rename",
  moveFolder: "Move",
  removeFolder: "Remove",
  moveFile: "Move",
};
const fieldKey = (file: FileKey) => file.kind + "-" + file.id;

// The list and tree share the first authorized response. Read the remaining
// pages only when needed and discard them on an access or library change.
function useTreePages(data: Files | undefined, q: string) {
  const [extra, setExtra] = useState<{ base: Files; items: LibraryItem[]; more: boolean; error?: string }>();
  const [pending, setPending] = useState(false);
  const load = useRef<AbortController>(undefined);
  useEffect(() => {
    setPending(false);
    setExtra(undefined);
    return () => load.current?.abort();
  }, [data]);
  const current = extra && extra.base === data ? extra : undefined;
  const items = useMemo(() => {
    const all = new Map<string, LibraryItem>();
    for (const file of [...(data?.items ?? []), ...(current?.items ?? [])]) all.set(fieldKey(file), file);
    return Array.from(all.values());
  }, [data, current]);
  async function next() {
    if (!data || pending) return;
    const controller = new AbortController();
    load.current = controller;
    setPending(true);
    const items = current?.items ?? [];
    try {
      const page = await request<Files>(libraryPath(q, "all", "all", data.items.length + items.length), {
        signal: controller.signal,
      });
      if (!controller.signal.aborted)
        setExtra({ base: data, items: [...items, ...page.items], more: page.more });
    } catch (e) {
      if (!controller.signal.aborted) setExtra({ base: data, items: [], more: true, error: errorMessage(e) });
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }
  return { items, pending, next, more: current?.more ?? data?.more, error: current?.error };
}

function buildTree(folders: Directory[], files: LibraryItem[], q: string) {
  const roots: TreeEntry[] = [];
  const nodes = new Map<string, TreeEntry>();
  for (const folder of folders)
    nodes.set(folder.id, { key: folder.id, title: folder.name, folder, isLeaf: false, children: [] });
  const children = (id: string | null) => (id ? (nodes.get(id)?.children ?? roots) : roots);
  for (const folder of folders) children(folder.parentId).push(nodes.get(folder.id)!);
  for (const file of files) {
    if (!file.archived)
      children(file.folderId).push({ key: fieldKey(file), title: file.title, file, isLeaf: true });
  }
  // Keep parents of matching files so same-title results remain distinguishable.
  function filter(entries: TreeEntry[]): TreeEntry[] {
    return entries.filter((node) => {
      if (node.children) node.children = filter(node.children);
      return node.file || node.children?.length || node.title.toLowerCase().includes(q.toLowerCase());
    });
  }
  return q ? filter(roots) : roots;
}

function FolderDialog({
  operation,
  folders,
  form,
  close,
}: {
  operation: Operation;
  folders: Directory[];
  form: FormController;
  close: (saved?: string) => void;
}) {
  const { action, name, trigger, current } = operation;
  const fields = form.view.params.properties;
  const moving = action === "moveFile" || action === "moveFolder";
  const removing = action === "removeFolder";
  const parentPath = ["All files", ...ancestors(folders, String(form.values.folderId)).map((f) => f.name)];
  const options = destinations(folders, action === "moveFolder" ? String(form.values.folderId) : undefined);
  const destination = String(form.values.destination);
  const disabled = moving
    ? destination === current || !options.some((d) => d.value === destination)
    : !removing && !String(form.values.folderName).trim();
  async function submit() {
    if (disabled || form.pending) return;
    try {
      const result = (await form.run(action)) as { id: string };
      close(result.id);
    } catch {
      /* usePageForm owns the visible error */
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open: boolean) => {
        if (!open && !form.pending) close();
      }}
    >
      <DialogContent
        className="docs-dialog library-dialog"
        finalFocus={() =>
          trigger.isConnected ? trigger : document.querySelector<HTMLElement>(".library-add")
        }
      >
        <DialogHeader>
          <DialogTitle>{titles[action]}</DialogTitle>
          <DialogDescription>
            {removing ? (
              "Files in “" + name + "” will return to the top level. No files will be deleted."
            ) : action === "createFolder" ? (
              <span className="flex items-start gap-1.5">
                <Folder aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span>
                  <span className="sr-only">Create in </span>
                  {parentPath.join(" / ")}
                </span>
              </span>
            ) : (
              name
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {moving ? (
            <SemanticControl
              field={fields.destination}
              required
              choices={options}
              value={destination}
              change={(destination) => form.change({ destination })}
              disabled={form.pending}
            />
          ) : (
            !removing && (
              <SemanticControl
                field={fields.folderName}
                autoFocus
                value={form.values.folderName}
                change={(folderName) => form.change({ folderName })}
                disabled={form.pending}
              />
            )
          )}
          {form.error && (
            <p role="alert" className="docs-error">
              {form.error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" type="button" disabled={form.pending} onClick={() => close()}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={removing ? "destructive" : "default"}
              disabled={disabled || form.pending}
            >
              {commands[action]}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function LibraryTree({
  data,
  active,
  choose,
  open,
  start,
  searchField,
  fileField,
  form,
  folderId,
  retry,
  error,
  mobile,
  toggle,
}: Props) {
  const q = String(form.values[searchField]);
  const { items, pending, next, more, error: failure } = useTreePages(data, q);
  const folders = data?.folders ?? [];
  const [operation, setOperation] = useState<Operation>();
  const [expanded, setExpanded] = useState<Key[]>([]);
  const [searching, setSearching] = useState(false);
  const current = active ? (items.find((f) => fieldKey(f) === fieldKey(active))?.folderId ?? "") : folderId;
  const selected = active ? fieldKey(active) : folderId;
  const parent = folders.find((f) => f.id === current);
  const tree = useMemo(() => buildTree(data?.folders ?? [], items, q), [data, items, q]);
  const path = ancestors(folders, current)
    .map((f) => f.id)
    .join("/");
  useEffect(() => {
    if (path) setExpanded((prev) => Array.from(new Set([...prev, ...path.split("/")])));
  }, [path]);
  const finder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === "k" &&
        !document.querySelector('[role="dialog"]') &&
        !document.activeElement?.closest(".docs-prose,.sheet-workbook,.tasks-editor")
      ) {
        event.preventDefault();
        if (!finder.current?.offsetWidth) toggle();
        requestAnimationFrame(() => finder.current?.querySelector("input")?.focus());
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  function edit(action: Command, trigger: HTMLElement, node?: TreeEntry) {
    const folder = node?.folder ?? parent;
    const current = (node?.file ? node.file.folderId : folder?.parentId) ?? "root";
    form.change({
      folderName: action === "renameFolder" ? (folder?.name ?? "") : "",
      destination: current,
      ...(!node?.file
        ? { folderId: folder?.id ?? "" }
        : { [fileField]: node.file.id, fileKind: node.file.kind }),
    });
    setOperation({
      action,
      trigger,
      name: node?.title ?? parent?.name ?? "All files",
      current,
      previous: folderId,
    });
  }
  function actions(node?: TreeEntry) {
    const add = !node;
    const target = add ? current : (node.folder?.id ?? "");
    const label = add ? "New in " + (parent?.name ?? "Docs") : "Options for " + node.title;
    let anchor: HTMLElement | null = null;
    const command = (action: Command) => () => {
      if (anchor) edit(action, anchor, node);
    };
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          ref={(el) => {
            anchor = el;
          }}
          render={
            <Button
              disabled={form.pending || !data}
              variant="ghost"
              size={add ? "icon" : "icon-xs"}
              title={label}
              aria-label={label}
              className={add ? "library-add" : "library-options"}
            />
          }
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {add ? <CirclePlus /> : <Ellipsis />}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-48"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {!node?.file && (
            <>
              <DropdownMenuItem onClick={command("createFolder")}>
                <FolderPlus />
                New folder
              </DropdownMenuItem>
              {data?.creatable.includes("document") && (
                <DropdownMenuItem onClick={() => start("document", target)}>
                  <FileText />
                  New document
                </DropdownMenuItem>
              )}
              {data?.creatable.includes("taskList") && (
                <DropdownMenuItem onClick={() => start("taskList", target)}>
                  <ListChecks />
                  New task list
                </DropdownMenuItem>
              )}
              {data?.creatable.includes("spreadsheet") && (
                <DropdownMenuItem onClick={() => start("spreadsheet", target)}>
                  <FileSpreadsheet />
                  New spreadsheet
                </DropdownMenuItem>
              )}
            </>
          )}
          {node?.folder && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={command("renameFolder")}>
                <Pencil />
                Rename folder
              </DropdownMenuItem>
              <DropdownMenuItem onClick={command("moveFolder")}>
                <FolderInput />
                Move folder
              </DropdownMenuItem>
              <DropdownMenuItem onClick={command("removeFolder")}>
                <Trash2 />
                Remove folder
              </DropdownMenuItem>
            </>
          )}
          {node?.file && (
            <DropdownMenuItem onClick={command("moveFile")}>
              <FolderInput />
              Move file
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
  return (
    <>
      <aside className="library-rail" aria-label="Docs navigation">
        <div className="library-controls">
          <Button
            className="library-mobile"
            variant="ghost"
            size="icon"
            aria-label={mobile ? "Close navigation" : "Open navigation"}
            aria-expanded={mobile}
            onClick={toggle}
          >
            <PanelLeft />
          </Button>
          <div
            className="docs-search"
            ref={finder}
            onFocus={() => {
              setSearching(true);
              if (
                active &&
                !mobile &&
                finder.current?.parentElement?.querySelector<HTMLElement>(".library-mobile")?.offsetWidth
              )
                toggle();
            }}
            onBlur={() => setSearching(false)}
          >
            <Search size={16} />
            <SemanticControl
              field={form.view.params.properties[searchField]}
              value={q}
              change={(value) => form.change({ [searchField]: value, folderId: "" })}
            />
            {!q && <span aria-hidden="true">Search</span>}
            {!q && !searching && <kbd>⌘ K</kbd>}
            {q && (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Clear search"
                onClick={() => form.change({ [searchField]: "" })}
              >
                <X />
              </Button>
            )}
          </div>
          {actions()}
        </div>
        <Button
          variant="ghost"
          className="library-home"
          aria-current={!selected && !q ? "page" : undefined}
          onClick={() => choose("")}
        >
          <Library />
          All files
        </Button>
        <div className="library-heading">
          {q ? "Search results" : "Folders & files"}
          <Button
            variant="ghost"
            size="icon-xs"
            title="New folder"
            aria-label="New folder"
            disabled={!data || form.pending}
            onClick={(e) => edit("createFolder", e.currentTarget)}
          >
            <FolderPlus />
          </Button>
        </div>
        <div className="library-tree">
          {error || failure ? (
            <div className="docs-empty" role="alert">
              {error || failure}
              <Button variant="outline" onClick={retry}>
                Retry
              </Button>
            </div>
          ) : !data ? (
            <p role="status">Loading files…</p>
          ) : !tree.length ? (
            <p>{q ? "No results" : "No files yet"}</p>
          ) : (
            <Tree<TreeEntry>
              aria-label="Folders and files"
              showIcon={false}
              treeData={tree}
              expandedKeys={q ? folders.map((f) => f.id) : expanded}
              onExpand={setExpanded}
              selectedKeys={selected ? [selected] : []}
              onSelect={(_, { node }) => {
                if (node.file) open(node.file.kind, node.file.id);
                else if (node.folder) {
                  setExpanded((prev) => Array.from(new Set([...prev, node.key])));
                  choose(node.folder.id);
                }
              }}
              switcherIcon={(node) =>
                node.isLeaf ? null : (
                  <ChevronRight
                    size={14}
                    style={{ transform: node.expanded ? "rotate(90deg)" : undefined }}
                  />
                )
              }
              titleRender={(node) => {
                const Icon = node.folder
                  ? expanded.includes(node.key)
                    ? FolderOpen
                    : Folder
                  : node.file?.kind === "document"
                    ? FileText
                    : node.file?.kind === "taskList"
                      ? ListChecks
                      : FileSpreadsheet;
                return (
                  <span className="library-entry" data-kind={node.file?.kind ?? "folder"} title={node.title}>
                    <Icon size={17} />
                    <span className="library-label">
                      {node.title}
                      <span className="sr-only"> {node.file?.kind ?? "folder"}</span>
                    </span>
                    {actions(node)}
                  </span>
                );
              }}
            />
          )}
          {more && !failure && (
            <Button size="sm" variant="ghost" disabled={pending} onClick={() => void next()}>
              Show more files
            </Button>
          )}
        </div>
        {form.error && !operation && active && (
          <p className="docs-error" role="alert">
            {form.error}
          </p>
        )}
      </aside>
      {operation && (
        <FolderDialog
          operation={operation}
          folders={folders}
          form={form}
          close={(saved) => {
            setOperation(undefined);
            if (saved && operation.action === "createFolder") choose(saved);
            else if (!saved || operation.action !== "removeFolder" || operation.previous !== saved)
              form.change({ folderName: "", folderId: operation.previous });
          }}
        />
      )}
    </>
  );
}
