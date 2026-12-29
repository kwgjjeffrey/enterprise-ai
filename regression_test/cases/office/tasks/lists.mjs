import { randomUUID } from "node:crypto";
import { officeFixture, officeBridge } from "../../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Edit a task list from Docs and the page Agent without losing concurrent changes",
  description:
    "Open a role-bound task list with custom IDs. Change status in the grid, write notes from the Agent and race an editor against a stale draft and option removal. Verify references, retry, sharing, deletion, archive and recovery.",
};
export const META = {
  "id": "ats.office.tasks.lists",
  "module": "office/tasks",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "cost": "normal",
  "locks": [],
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/task-lists",
    "frontend/src/features/docs",
    "server/src/task_lists",
    "server/src/workspace",
    "server/src/objects",
    "semantic-assets/recruitment/task-lists"
  ],
  "statusReason": "Reviewed Run 20261229T002742Z-1cece6cb Round 1. Fifteen assertions covered direct cell edits, blur, Escape, Agent edits, stale draft recovery, independent writes, access, archive, tombstone and cleanup."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};
export async function run(ctx) {
  const p = ctx.page;
  const { origin, key, marker, api, get, raw, sql } = officeFixture(ctx);
  const bridge = await officeBridge(p, origin);
  const title = marker + " launch",
    mutationId = randomUUID(),
    name = marker + " verify";
  const taskId = "task_1";
  const options = [
    { id: "new", name: "Ready" },
    { id: "done", name: "Complete", color: "#8ad4bc" },
  ];
  const list = {
    version: 1,
    id: "colab_list",
    title,
    roles: { title: "subject", status: "step" },
    fields: [
      { id: "subject", type: "text", name: "Work", required: true },
      { id: "step", type: "single_select", name: "Stage", options },
      { id: "notes", type: "text", name: "Remarks" },
    ],
    items: [{ id: taskId, values: { subject: name, step: "new" } }],
  };
  const check = (label, v, e) => ctx.assert(label, v, e);
  const button = (name) => p.getByRole("button", { name, exact: true });
  p.setDefaultTimeout(12500);
  await p.setViewportSize({ width: 1440, height: 900 });
  try {
    const create = () => api("POST", "/api/task-lists", { list, mutationId });
    const { id } = await create();
    await check("A repeated creation returns the same file", (await create()).id, id);
    const path = "/api/task-lists/" + id,
      route = "/tasks/" + id;
    const view = "/api/objects/view?path=sem://docs/task-lists/" + id + "/items/" + taskId;
    const invoke = (params) => bridge.invoke("recruitment/task-lists/editor", "/tasks/:id", params);
    const change = (command, expectedRevision, role = "owner", expected = 200) =>
      api("POST", path + "/changes", { mutationId: randomUUID(), command, expectedRevision }, role, expected);
    const share = async (role) =>
      api("PUT", path + "/access", {
        userId: key("collaborator"),
        role,
        mutationId: randomUUID(),
        expectedRevision: (await get(path)).revision,
      });
    await p.goto(origin + "/docs?q=" + marker);
    await p.locator('a[href="' + route + '"]').click();
    await p.getByLabel("Edit Stage", { exact: true }).click();
    await p.getByRole("option", { name: "Complete", exact: true }).click();
    await p.getByLabel("Edit Stage", { exact: true }).getByText("Complete").waitFor();
    const { state } = await invoke();
    await check("GUI option preserved its stable ID in Agent state", state.list.items[0].values.step, "done");
    const edit = await invoke({
      id,
      action: "update_task",
      expectedRevision: state.revision,
      edit: [{ taskId, changes: { notes: "From Agent" }, expected: { notes: null } }],
    });
    await check("Agent write returned the same task", edit.result.taskId, taskId);
    await p.reload();
    await button("Edit Remarks").getByText("From Agent").waitFor();
    await check(
      "Private task reference hidden",
      (await raw("GET", view, undefined, "collaborator")).status,
      404,
    );
    const viewer = await share("viewer");
    await change(
      { operation: "add_task", values: { subject: "Hidden" } },
      viewer.revision,
      "collaborator",
      403,
    );
    await check(
      "Authorized linked task after reload",
      (await get(view, "collaborator")).items[0].values.notes,
      "From Agent",
    );
    await share("editor");
    await p.waitForFunction(
      async (path) => (await (await fetch(path)).json()).members.some((m) => m.role === "editor"),
      path,
    );
    await p.reload();
    const notes = p.locator(".task-grid td textarea");
    const search = p.getByLabel("Search tasks", { exact: true });
    await button("Edit Remarks").click();
    await notes.fill("From blur");
    await check("Edit directly in the cell without a popover", await p.locator(".task-popup").count(), 0);
    await search.click();
    await button("Edit Remarks").getByText("From blur").waitFor();
    await p.locator('.task-grid [aria-busy="true"]').waitFor({ state: "hidden" });
    await p.reload();
    await button("Edit Remarks").getByText("From blur").waitFor();
    const { revision } = await get(path);
    await button("Edit Remarks").click();
    await notes.fill("Cancelled");
    await notes.press("Escape");
    await button("Edit Remarks").getByText("From blur").waitFor();
    await check("Escape discards the edit without a write", (await get(path)).revision, revision);
    await button("Edit Remarks").click();
    await notes.fill("My draft");
    const update = (changes, expected) => ({ operation: "update_task", taskId, changes, expected });
    await change(update({ notes: "Other editor" }, { notes: "From blur" }), revision, "collaborator");
    await search.click();
    await p.locator(".task-inline [role=alert]").waitFor();
    await check(
      "Stale text edit retained as a draft",
      await notes.inputValue(),
      "My draft",
    );
    await notes.press("Escape");
    await button("Edit Remarks").getByText("Other editor").waitFor();
    await change(update({ subject: name + " again" }, { subject: name }), revision);
    const latest = await get(path);
    await check("Disjoint edits merged", latest.list.items[0].values, {
      subject: name + " again",
      step: "done",
      notes: "Other editor",
    });
    const field = latest.list.fields[1];
    const removeOption = {
      operation: "update_field",
      fieldId: "step",
      expected: field,
      changes: { options: [options[0]] },
    };
    await change(removeOption, latest.revision, "owner", 400);
    await check(
      "In-use option retained after rejected edit",
      (await get(path)).list.fields[1].options,
      options,
    );
    const hits = await api(
      "POST",
      "/api/objects/search",
      { scope: "docs", q: marker, offset: 0 },
      "collaborator",
    );
    await check("Both file and task are discoverable", hits.items.map((i) => i.type).sort(), [
      "task",
      "taskList",
    ]);
    await share("remove");
    await check(
      "Removed viewer can no longer follow a saved reference",
      (await raw("GET", view, undefined, "collaborator")).status,
      404,
    );
    const archived = await change({ operation: "archive" }, (await get(path)).revision);
    await check("Archived file is hidden from references", (await raw("GET", view)).status, 404);
    const opened = await change({ operation: "restore" }, archived.revision);
    const deleted = await change(
      { operation: "remove_task", taskId, expected: latest.list.items[0].values },
      opened.revision,
    );
    await change(
      { operation: "add_task", taskId, values: { subject: name } },
      deleted.revision,
      "owner",
      409,
    );
    await check("Retired IDs cannot reappear", (await get(path)).list.items.length, 0);
  } finally {
    if (key("owner") !== "owner") throw Error("Unexpected isolated owner");
    const where = " FROM task_lists WHERE owner_id='owner' AND create_id='" + mutationId + "'";
    await check(
      "Removed test file, items, audience and receipts",
      sql("DELETE" + where + "; SELECT count(*)" + where),
      "0",
    );
  }
}
