import { randomUUID } from "node:crypto";
import { officeBridge, officeFixture } from "../../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Use slash commands and edit linked files in one document",
  description:
    "Create a heading, attach a sheet and create a task list at the caret. Change a cell and task in the expanded editors and through the document page controller, reject stale and mismatched targets, then reload and compare with the originals.",
};
export const META = {
  "id": "ats.office.docs.live-blocks",
  "module": "office/docs",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "locks": [],
  "cost": "normal",
  "affectedPaths": [
    "frontend/src/features/docs",
    "frontend/src/features/sheets",
    "frontend/src/features/task-lists",
    "frontend/src/lib/pages",
    "semantic-assets/recruitment/docs"
  ],
  "statusReason": "Reviewed Run 20261229T002902Z-e15b7fe6 Round 3. The 14 checks include 30 and its doubled result 60 from human input, a rejected mismatched source, native recalculation to 90, a persisted task change to Approved, a stale write rejection, unchanged document URL, reload and zero isolated files left."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const p = ctx.page;
  const { origin, key, marker, api, get, sql } = officeFixture(ctx);
  const bridge = await officeBridge(p, origin);
  const invoke = (params = null, ok = true) =>
    bridge.invoke("recruitment/docs/document", "/docs/:id", params, ok);
  const check = (label, actual, expected) => ctx.assert(label, actual, expected);
  const button = (name) => p.getByRole("button", { name, exact: true });
  const el = p.locator(".docs-prose");
  const focus = () => p.locator(".docs-prose:focus").waitFor();
  const press = (k) => p.keyboard.press(k);
  const search = p.getByRole("combobox", { name: "Search blocks" });
  const slash = async (value) => {
    await focus();
    await press("/");
    await search.and(p.locator(":focus")).waitFor();
    await search.fill(value);
    await p.getByRole("option").first().waitFor();
    await press("Enter");
  };
  const title = marker + " costs",
    list = marker + " review",
    docKey = randomUUID(),
    bookKey = randomUUID();
  const dialog = p.getByRole("dialog");
  const source = p.getByRole("textbox", { name: "Search sources" });
  const open = (name) => button("Open " + name + " in document").click();
  p.setDefaultTimeout(11000);
  try {
    const doc = await api("POST", "/api/docs", { title: marker + " notes", text: "", operationId: docKey });
    const book = await api("POST", "/api/sheets", {
      title,
      mutationId: bookKey,
      tabs: [
        {
          name: "Costs",
          cells: [
            { address: "A1", input: "20" },
            { address: "B1", input: "=A1*2" },
          ],
        },
      ],
    });
    const path = "/docs/" + doc.id;
    await p.setViewportSize({ width: 1380, height: 880 });
    await p.goto(origin + path);
    await el.click();
    await button("Add block").click();
    await search.fill("invalid style");
    await p.getByText("No matching blocks").waitFor();
    await press("Escape");
    await focus();
    await check("Dismissal leaves the paragraph empty", (await el.innerText()).trim(), "");
    await slash("h2");
    await focus();
    await p.keyboard.type("Planning");
    await el.locator("h2", { hasText: "Planning" }).waitFor();
    await press("Enter");
    await p.keyboard.type("Milestones");
    await press("Enter");
    await slash("sheet");
    await source.fill(title);
    await button("Insert " + title).click();
    await el.getByText("40", { exact: true }).waitFor();
    await slash("task list");
    await source.fill(list);
    await button("Create “" + list + "”").click();
    await focus();
    await open(title);
    await p.locator('[data-sheet-cell="A1"]').dblclick();
    await p.locator(".sheet-cell-edit input").fill("30");
    await press("Enter");
    await p.locator('[data-sheet-cell="B1"]', { hasText: "60" }).waitFor();
    await p.locator(".sheet-save", { hasText: "Saved" }).waitFor();
    await press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await el.getByText("60", { exact: true }).waitFor();
    await p.setViewportSize({ width: 390, height: 844 });
    await open(list);
    await button("Add task").click();
    await button("Edit Task").click();
    await p.locator(".task-grid td textarea").fill("Review");
    await p.getByLabel("Search tasks", { exact: true }).click();
    await button("Edit Task").getByText("Review", { exact: true }).waitFor();
    await p.locator('.task-grid [aria-busy="true"]').waitFor({ state: "hidden" });
    await ctx.screenshot("Narrow task editor in the document");
    await press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await p.setViewportSize({ width: 1380, height: 880 });
    await el.getByText("Review", { exact: true }).waitFor();
    const { blocks, text } = (await invoke()).state.document;
    await check(
      "Two linked objects in order",
      blocks.map((b) => b.kind),
      ["spreadsheet", "taskList"],
    );
    await check(
      "Document text excludes source data and commands",
      text.trim(),
      "Planning\nMilestones\n[Spreadsheet]\n[Task list]",
    );
    const locate = ({ kind, sourceId, position }) => ({ blockKind: kind, sourceId, blockPosition: position });
    const [sheet, tasks] = blocks.map(locate);
    const read = async (b, options) =>
      (await invoke({ action: "readBlock", ...b, blockParams: options ? [options] : [] })).result.data;
    const edit = async (b, options) =>
      (await invoke({ action: "editBlock", ...b, blockParams: [options] })).result.data;
    const cells = await read(sheet, { range: "A1:B1" });
    await check(
      "Agent sees original inputs and calculations",
      cells.cells.map((c) => [c.input, c.display]),
      [
        ["30", "30"],
        ["=A1*2", "60"],
      ],
    );
    const save = { action: "save", range: "A1", input: "45" };
    const mismatch = await invoke(
      { action: "editBlock", ...sheet, blockPosition: tasks.blockPosition, blockParams: [save] },
      false,
    );
    await check("Stale locator rejected", mismatch.error.code, "ACTION_FAILED");
    await check("No write on stale locator", (await read(sheet, { range: "A1" })).cells[0].input, "30");
    const saved = await edit(sheet, save);
    await check("Cell receipt identifies the original", saved.id, book.id);
    await check(
      "Formula recalculated in the same editor",
      (await read(sheet, { range: "B1" })).cells[0].display,
      "90",
    );
    const current = await read(tasks);
    const item = current.list.items[0],
      field = current.list.roles.title;
    await check("Agent sees human task edit", item.values[field], "Review");
    const change = {
      action: "update_task",
      expectedRevision: current.revision,
      edit: [{ taskId: item.id, expected: { [field]: "Review" }, changes: { [field]: "Approved" } }],
    };
    await edit(tasks, change);
    await check(
      "Original task list changed",
      (await get("/api/task-lists/" + tasks.sourceId)).list.items[0].values[field],
      "Approved",
    );
    const stale = { ...change, edit: [{ ...change.edit[0], changes: { [field]: "Outdated" } }] };
    await invoke({ action: "editBlock", ...tasks, blockParams: [stale] }, false);
    await check(
      "A stale edit cannot overwrite the new value",
      (await read(tasks)).list.items[0].values[field],
      "Approved",
    );
    await invoke({ action: "closeBlock" });
    await invoke({ action: "formatBlock", textStyle: "bold", styleTarget: "Milestones" });
    await check("All page operations stayed in Docs", new URL(p.url()).pathname, path);
    await p.reload();
    await el.locator("strong", { hasText: "Milestones" }).waitFor();
    await el.getByText("90", { exact: true }).waitFor();
    await el.getByText("Approved", { exact: true }).waitFor();
    await check("Heading persisted", await el.locator("h2").innerText(), "Planning");
    await ctx.screenshot("Updated file previews after a full reload");
  } finally {
    if (key("owner") !== "owner" || !/^[0-9a-f]{16}$/.test(marker)) throw Error("Unexpected fixture");
    const files = [
      "office_documents WHERE create_key='" + docKey + "'",
      "sheet_workbooks WHERE created_by_mutation='" + bookKey + "'",
      "task_lists WHERE title='" + list + "'",
    ].map((expr) => " FROM " + expr + " AND owner_id='owner'");
    await check(
      "Isolated files removed",
      sql(
        files.map((expr) => "DELETE" + expr + ";").join("") +
          "SELECT " +
          files.map((expr) => "(SELECT count(*)" + expr + ")").join("+"),
      ),
      "0",
    );
  }
}
