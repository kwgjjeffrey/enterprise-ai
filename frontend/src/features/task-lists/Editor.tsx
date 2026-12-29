import type { EmbeddedForm } from "@/lib/pages/use-form";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  CircleDot,
  Columns3,
  Download,
  Ellipsis,
  Hash,
  ListChecks,
  Plus,
  Tags,
  Trash2,
  Type,
  UserRound,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Table, TableHead, TableRow, TableBody, TableCell, TableHeader } from "@/components/ui/table";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { SemanticControl } from "@/components/semantic-control";
import { choice } from "@/lib/pages/fields";
import { PortalRootProvider } from "@/components/omni/portal";
import { useTasks, type Controller } from "./use-tasks";
import { Cell } from "./Cells";
import { EditDialog, newField, type Mode } from "./Dialogs";
import { newTask, portable, type Edit, type TaskList, type Item } from "./model";
import "./tasks.css";

const icons = {
  text: Type,
  number: Hash,
  boolean: CheckSquare,
  date: CalendarDays,
  single_select: CircleDot,
  multi_select: Tags,
  identity: UserRound,
};
function exportList(list: TaskList) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(portable(list), null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = list.title + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function ViewSettings({ ctrl }: { ctrl: Controller }) {
  const { snapshot, form } = ctrl;
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const fields = snapshot!.list.fields;
  const status = fields.find((f) => f.id === snapshot!.list.roles.status);
  const targets = fields.map((f) => ({ value: f.id, label: f.name }));
  const direction = form.values.direction === "asc";
  const reset = { filter: "", sort: "", group: "", direction: "asc" };
  function picker(key: string, label: string, items: typeof targets, empty: string) {
    const choices = [{ value: "@all", label: empty }, ...items];
    return (
      <div>
        {label}
        <SemanticControl
          field={choice(label, {}, "")}
          choices={choices}
          required
          value={form.values[key] || "@all"}
          change={(v) => form.change({ [key]: v === "@all" ? "" : v })}
        />
      </div>
    );
  }
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            size="sm"
            variant="ghost"
            className={form.values.filter || form.values.group || form.values.sort ? "bg-muted" : ""}
          />
        }
      >
        <Columns3 />
        View
        <ChevronDown />
      </PopoverTrigger>
      <PopoverContent align="end" ref={setRoot} className="task-popup">
        <PortalRootProvider el={root}>
          <PopoverTitle>View options</PopoverTitle>
          {status &&
            picker(
              "filter",
              status.name,
              status.options!.map((o) => ({ value: o.id, label: o.name })),
              "All statuses",
            )}
          {picker("group", "Group by", targets, "No grouping")}
          <div className="flex gap-2 items-end">
            <div className="flex-1">{picker("sort", "Sort by", targets, "Original order")}</div>
            <Button
              variant="outline"
              size="icon"
              disabled={!form.values.sort}
              aria-label={direction ? "Sort descending" : "Sort ascending"}
              onClick={() => form.change({ direction: direction ? "desc" : "asc" })}
            >
              {direction ? <ArrowUp /> : <ArrowDown />}
            </Button>
          </div>
          <Button variant="ghost" onClick={() => form.change(reset)}>
            Reset view
          </Button>
        </PortalRootProvider>
      </PopoverContent>
    </Popover>
  );
}
type Open = (mode: Mode, draft?: Edit) => void;
type Row = { item: Item; group?: string; size: number };
const pageSize = 50;
export default function Editor({ id, userId, embedded }: { id: string; userId: string; embedded?: EmbeddedForm }) {
  const ctrl = useTasks(id, userId, embedded);
  const [dialog, setDialog] = useState<TaskDialog>();
  useLayoutEffect(() => {
    if (embedded) embedded.busy = !!(dialog || ctrl.form.pending || ctrl.edit || Object.keys(ctrl.writes).length);
  });
  if (embedded?.presentation === "preview") return null;
  return <TaskView {...{ ctrl, embedded, dialog, setDialog }} />;
}
type TaskDialog = { mode: Mode; trigger: HTMLElement | null };
function TaskView({ ctrl, embedded, dialog, setDialog }: {
  ctrl: Controller;
  embedded?: EmbeddedForm;
  dialog?: TaskDialog;
  setDialog: (next?: TaskDialog) => void;
}) {
  const { form, snapshot, groups, writable, stage, commit } = ctrl;
  const [page, setPage] = useState(0);
  const [added, setAdded] = useState("");
  const rows: Row[] = groups.flatMap((g) =>
    g.items.map((item, i) => ({ item, group: i ? undefined : g.name, size: g.items.length })),
  );
  const selected = String(form.values.taskId);
  const target = added || selected;
  const index = rows.findIndex((r) => r.item.id === target);
  const maxPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
  const shown = Math.min(page, maxPage);
  const table = useRef<HTMLTableElement>(null);
  useEffect(() => {
    setPage(0);
  }, [form.values.q, form.values.group, form.values.sort, form.values.filter]);
  useEffect(() => {
    if (target && index >= 0) {
      setPage(Math.floor(index / pageSize));
      const timer = setTimeout(
        () =>
          table.current
            ?.querySelector('[data-current="true"]')
            ?.scrollIntoView({ block: "nearest", inline: "nearest" }),
        40,
      );
      return () => clearTimeout(timer);
    }
  }, [target, index >= 0]);
  if (!snapshot)
    return (
      <div className="p-6" role={ctrl.error ? "alert" : "status"}>
        {ctrl.error ?? "Opening task list…"}
        {ctrl.error && (
          <Button variant="link" onClick={ctrl.refresh}>
            Retry
          </Button>
        )}
      </div>
    );
  const { list, revision, role, archived } = snapshot;
  const owner = !embedded && role === "owner";
  const open: Open = (mode, draft) => {
    if (form.pending) return;
    form.change({ edit: draft ? [draft] : [], expectedRevision: revision, personId: null, role: "editor" });
    setDialog({ mode, trigger: document.activeElement as HTMLElement | null });
  };
  function close() {
    const trigger = dialog?.trigger;
    stage();
    setDialog(undefined);
    requestAnimationFrame(() => trigger?.focus());
  }
  function reveal(id: string) {
    setAdded(id);
    form.change({ q: "", filter: "", edit: [] });
  }
  async function add() {
    const values = newTask(list, String(form.values.filter));
    if (list.fields.some((f) => f.required && values[f.id] == null)) {
      open("add_task", { values });
      return;
    }
    const saved = await commit("add_task", { values });
    if (saved?.taskId) reveal(saved.taskId);
  }
  const cols = list.fields.length + Number(writable);
  const first = shown * pageSize;
  return (
    <div className="tasks-editor">
      <header className="tasks-head">
        <div className="tasks-name">
          <ListChecks className="shrink-0" size={21} />
          <h1>
            {writable ? (
              <Button
                className="tasks-title"
                variant="ghost"
                title={list.title}
                onClick={() => open("rename_list", { title: list.title, previousTitle: list.title })}
              >
                <span className="truncate">{list.title}</span>
              </Button>
            ) : (
              list.title
            )}
          </h1>
        </div>
        <div className="tasks-tools">
          <span role="status" className="text-xs text-muted-foreground">
            {form.pending || ctrl.saving ? "Saving…" : archived ? "Archived" : !writable ? "View only" : ""}
          </span>
          {owner && !archived && (
            <Button variant="outline" size="sm" onClick={() => open("share")}>
              <Users />
              Share
            </Button>
          )}
          {owner && archived && (
            <Button size="sm" onClick={() => void commit("restore", {})}>
              Restore
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button aria-label="List actions" size="icon-sm" variant="ghost" />}>
              <Ellipsis />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuItem onClick={() => exportList(list)}>
                <Download />
                Export JSON
              </DropdownMenuItem>
              {owner && !archived && (
                <DropdownMenuItem onClick={() => open("archive")}>
                  <Archive />
                  Archive
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <div className="task-toolbar">
        <div className="tasks-find">
          <SemanticControl
            field={form.view.params.properties.q}
            value={form.values.q}
            change={(q) => form.change({ q })}
          />
        </div>
        <span className="tasks-count">
          {rows.length === list.items.length ? rows.length : rows.length + " of " + list.items.length}{" "}
          {list.items.length === 1 ? "task" : "tasks"}
        </span>
        <ViewSettings ctrl={ctrl} />
        {writable && (
          <Button
            size="sm"
            variant="outline"
            disabled={form.pending || list.fields.length >= 30}
            onClick={() => open("add_field", { field: newField() })}
          >
            <Plus />
            Add field
          </Button>
        )}
      </div>
      {!dialog && (form.error || ctrl.notice || ctrl.error) && (
        <div role="alert" className="task-warning">
          {form.error || ctrl.notice || ctrl.error}
          <Button
            variant="link"
            size="sm"
            onClick={() => {
              stage();
              ctrl.refresh();
            }}
          >
            Refresh
          </Button>
        </div>
      )}
      {selected && !list.items.some((i) => i.id === selected) && (
        <p className="task-warning">This task is no longer available.</p>
      )}
      <div className="task-grid">
        <Table ref={table} aria-label={list.title}>
          <TableHeader>
            <TableRow>
              {list.fields.map((f) => {
                const Icon = icons[f.type];
                const label = (
                  <>
                    <Icon size={14} />
                    <span className="truncate">{f.name}</span>
                  </>
                );
                return (
                  <TableHead
                    key={f.id}
                    style={{
                      width:
                        f.id === list.roles.title
                          ? 280
                          : f.type === "boolean"
                            ? 130
                            : f.type === "text"
                              ? 240
                              : 175,
                    }}
                  >
                    {writable ? (
                      <Button
                        variant="ghost"
                        className="task-heading"
                        aria-label={"Edit field " + f.name}
                        onClick={() => open("update_field", { fieldId: f.id, expected: f, changes: f })}
                      >
                        {label}
                        <ChevronDown className="ml-auto" />
                      </Button>
                    ) : (
                      <span className="task-heading">{label}</span>
                    )}
                  </TableHead>
                );
              })}
              {writable && <TableHead aria-label="Actions" style={{ width: 44 }} />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(first, first + pageSize).map(({ item, group, size }, i) => (
              <TaskRow
                key={item.id}
                item={item}
                ctrl={ctrl}
                open={open}
                current={item.id === target}
                group={
                  i === 0 && group === undefined ? groups.find((g) => g.items.includes(item))?.name : group
                }
                size={size}
              />
            ))}
            {!rows.length && (
              <TableRow>
                <TableCell colSpan={cols}>
                  <div className="tasks-empty">
                    {list.items.length ? "No matching tasks" : "No tasks yet"}
                  </div>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      <div className="task-footer">
        {writable && (
          <Button
            variant="ghost"
            disabled={form.pending || list.items.length >= 1000}
            onClick={() => void add()}
          >
            <Plus />
            Add task
          </Button>
        )}
        {maxPage > 0 && (
          <div className="ml-auto flex items-center gap-2 text-xs">
            <Button size="sm" variant="outline" disabled={!shown} onClick={() => setPage(shown - 1)}>
              Previous
            </Button>
            {shown + 1} / {maxPage + 1}
            <Button
              size="sm"
              variant="outline"
              disabled={shown === maxPage}
              onClick={() => setPage(shown + 1)}
            >
              Next
            </Button>
          </div>
        )}
      </div>
      {dialog && (writable || owner) && <EditDialog ctrl={ctrl} {...dialog} close={close} added={reveal} />}
    </div>
  );
}
function TaskRow({
  ctrl,
  item,
  open,
  current,
  group,
  size,
}: {
  ctrl: Controller;
  item: Item;
  open: Open;
  current: boolean;
  group?: string;
  size: number;
}) {
  const { writable, snapshot } = ctrl;
  const list = snapshot!.list;
  return (
    <>
      {group && (
        <TableRow>
          <TableCell className="task-group" colSpan={list.fields.length + Number(writable)}>
            {group} · {size}
          </TableCell>
        </TableRow>
      )}
      <TableRow data-current={current} data-task-id={item.id}>
        {list.fields.map((f) => (
          <TableCell key={f.id} data-title={f.id === list.roles.title}>
            <Cell ctrl={ctrl} item={item} field={f} />
            {writable &&
              f.type !== "text" &&
              f.type !== "number" &&
              ctrl.writes[item.id + ":" + f.id]?.error && (
                <p role="alert" className="task-cell-error">
                  {ctrl.writes[item.id + ":" + f.id].error}
                  <Button variant="link" size="sm" onClick={() => ctrl.dismissWrite(item.id + ":" + f.id)}>
                    Dismiss
                  </Button>
                </p>
              )}
          </TableCell>
        ))}
        {writable && (
          <TableCell className="text-center">
            <Button
              className="task-delete"
              variant="ghost"
              size="icon-sm"
              aria-label={"Remove " + item.values[list.roles.title]}
              onClick={() => open("remove_task", { taskId: item.id, expected: item.values })}
            >
              <Trash2 />
            </Button>
          </TableCell>
        )}
      </TableRow>
    </>
  );
}
