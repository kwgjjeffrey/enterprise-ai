import { useRef, useState } from "react";
import type { RegisteredPerson } from "@/components/omni/people-source";
import { ApiError, request, send, useApi } from "@/lib/api";
import { useOfficeEvents } from "@/lib/office-events";
import { useOfficeResource } from "@/lib/office-resource";
import { usePageForm, type EmbeddedForm, type PageActions } from "@/lib/pages/use-form";
import { useOfficeDraft } from "@/lib/office-draft";
import { useSemanticObject } from "../chat/object-context";
import { recordObject } from "../chat/semantic-objects";
import { taskListPage } from "./schema";
import { ordered, type Snapshot, type Edit, type Result, type Identity } from "./model";

export type Choice = { value: Identity; label: string };
type CellWrite = { edit: Edit; revision: number; error?: string };
export const lookup = (id: string, fieldId: string, query: string, signal?: AbortSignal) =>
  request<{ items: Choice[] }>(
    "/api/task-lists/" + id + "/field-search?" + new URLSearchParams({ fieldId, query }),
    { signal },
  );
export function useTasks(id: string, userId: string, embedded?: EmbeddedForm) {
  const path = "/api/task-lists/" + id;
  const resource = useOfficeResource<Snapshot>(path, userId);
  const [saved, setSaved] = useState<Snapshot>();
  const snapshot = resource.data && saved && saved.revision > resource.data.revision ? saved : resource.data;
  const people = useApi<RegisteredPerson[]>(
    !embedded && snapshot?.role === "owner" && !snapshot.archived ? "/api/evaluators" : null,
  );
  const [notice, setNotice] = useState("");
  const [writes, setWrites] = useState<Record<string, CellWrite>>({});
  const saving = Object.values(writes).some((write) => !write.error);
  const writeError = Object.values(writes).find((write) => write.error)?.error;
  const retry = useRef(new Map<string, string>());
  useOfficeEvents("tasks", (key) => {
    if (!key || key === id) resource.refresh();
  });
  const writable = Boolean(snapshot && !snapshot.archived && snapshot.role !== "viewer");
  const actions: PageActions = { field_search: async (v) => lookup(id, String(v.fieldId), String(v.query)) };
  for (const operation of [
    "add_task",
    "update_task",
    "remove_task",
    "add_field",
    "update_field",
    "rename_list",
    "archive",
    "restore",
    "share",
  ]) {
    actions[operation] = async (v, invocation) => {
      if (v.id !== id || !snapshot) throw Error("Open this task list again.");
      const entry = (v.edit as Edit[])[0];
      const access = operation === "share";
      const structural = operation === "archive" || operation === "restore";
      if (!access && !structural && !entry) throw Error("Provide one edit.");
      if (!v.expectedRevision) throw Error("Read the current revision before saving.");
      const command =
        operation === "rename_list"
          ? { operation, title: entry.title, expected: entry.previousTitle }
          : structural
            ? { operation }
            : { ...entry, operation };
      const body = {
        expectedRevision: v.expectedRevision,
        ...(access ? { userId: v.personId, role: v.role } : { command }),
      };
      const payload = JSON.stringify(body);
      const mutationId = retry.current.get(payload) ?? crypto.randomUUID();
      retry.current.set(payload, mutationId);
      setNotice("");
      try {
        const result = await send<Result>(path + (access ? "/access" : "/changes"), access ? "PUT" : "POST", {
          ...body,
          mutationId,
        });
        retry.current.delete(payload);
        try {
          const next = await request<Snapshot>(path);
          setSaved((previous) => (previous && previous.revision > next.revision ? previous : next));
        } catch {
          setNotice("Saved. Refresh to see the latest changes.");
          resource.refresh();
        }
        // A blur starts a background write. Its receipt must never clear the next cell's draft.
        if (operation !== "update_task" || invocation)
          form.change({ edit: [], expectedRevision: 0, ...(access ? { personId: null } : {}) });
        return result;
      } catch (e) {
        if (e instanceof ApiError && e.status < 500 && e.status !== 408) retry.current.delete(payload);
        resource.refresh();
        throw e;
      }
    };
  }
  const form = usePageForm({
    page: taskListPage,
    view: "main",
    embedded,
    ready: !!snapshot,
    error: !snapshot ? resource.error : undefined,
    actions,
    queued: ["update_task"],
    options: () => ({
      people: (people.data ?? []).map((person) => ({
        value: person.id,
        label: person.displayName + " · " + person.email,
      })),
    }),
    loaded: () =>
      snapshot && {
        ...snapshot,
        ...(saving ? { pending: true } : {}),
        ...(writeError ? { error: writeError } : {}),
        visibleIds: groups.flatMap((g) => g.items.map((i) => i.id)),
      },
  });
  const groups = snapshot ? ordered(snapshot.list, form.values) : [];
  const edit = (form.values.edit as Edit[])[0];
  const stage = (draft?: Edit, revision = snapshot?.revision) =>
    form.change({ edit: draft ? [draft] : [], expectedRevision: draft ? revision : 0 });
  const commit = async (action: string, entry?: Edit, revision = snapshot?.revision) => {
    try {
      return (await form.run(
        action,
        entry ? { edit: [entry], expectedRevision: revision } : undefined,
      )) as Result;
    } catch {
      return null;
    }
  };
  function dismissWrite(key: string) {
    setWrites((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }
  async function saveCell(key: string, entry: Edit, revision: number) {
    if (writes[key] && !writes[key].error) return null;
    const write = { edit: entry, revision };
    setWrites((current) => ({ ...current, [key]: write }));
    try {
      const receipt = form.run("update_task", { edit: [entry], expectedRevision: revision });
      stage();
      const result = await receipt;
      dismissWrite(key);
      return result as Result;
    } catch (error) {
      setWrites((current) => ({ ...current, [key]: { ...write, error: (error as Error).message } }));
      return null;
    }
  }
  useOfficeDraft(
    form.pending || (writable && (!!edit || Object.keys(writes).length > 0)),
    (pathname) => pathname === location.pathname,
  );
  useSemanticObject(() => {
    if (!snapshot || snapshot.archived) return null;
    const { list, revision } = snapshot;
    const listRef = recordObject("taskList", id, list.title, revision);
    const item = list.items.find((i) => i.id === form.values.taskId);
    return item
      ? {
          ...listRef,
          path: listRef.path + "/items/" + item.id,
          type: "task",
          name: String(item.values[list.roles.title] || list.title),
        }
      : listRef;
  }, embedded?.presentation !== "preview");
  return {
    snapshot,
    writable,
    form,
    groups,
    edit,
    stage,
    commit,
    writes,
    saveCell,
    dismissWrite,
    saving,
    notice,
    error: resource.error,
    refresh: resource.refresh,
  };
}
export type Controller = ReturnType<typeof useTasks>;
