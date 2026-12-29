import { randomUUID } from "node:crypto";
import { officeBridge, officeFixture } from "../../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Edit linked sources directly while the document stays active",
  description:
    "Link two workbooks and a task list in Docs. Through the page Agent, change a collapsed sheet and create and update a task without opening a dialog. Keep a human formula draft intact during a task edit, reject a competing write to that draft, and verify the original files and reloaded previews.",
};
export const META = {
  "id": "ats.office.docs.direct-blocks",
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
    "semantic-assets/recruitment/docs"
  ],
  "statusReason": "Reviewed Run 20261229T020731Z-18d535a2 Round 4 on the release build. The 15 assertions cover a direct write before readBlock, the untouched sibling workbook, preserved caret and collapsed state, rejection of a competing draft, an independent task update, a mobile reload and zero remaining fixtures."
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
  const docKey = randomUUID(),
    keys = [randomUUID(), randomUUID()],
    title = marker + " work";
  const dialog = p.getByRole("dialog");
  const sheets = p.locator('.document-preview[data-kind="spreadsheet"]');
  const tasks = p.locator('.document-preview[data-kind="taskList"]');
  p.setDefaultTimeout(12000);
  try {
    const doc = await api("POST", "/api/docs", { title: marker, operationId: docKey, text: "Plan" });
    const books = await Promise.all(
      keys.map((mutationId, i) =>
        api("POST", "/api/sheets", {
          mutationId,
          title: marker + " budget " + i,
          tabs: [
            {
              name: "Costs",
              cells: [
                { address: "A1", input: String(10 + i) },
                { address: "A2", input: "=A1*2" },
              ],
            },
          ],
        }),
      ),
    );
    await p.setViewportSize({ width: 1380, height: 880 });
    await p.goto(origin + "/docs/" + doc.id);
    await p.locator(".docs-prose").waitFor();
    for (const book of books)
      await invoke({ action: "insertBlock", blockKind: "spreadsheet", sourceId: book.id });
    const list = (await invoke({ action: "createBlock", blockKind: "taskList", blockTitle: title })).result;
    const blocks = (await invoke()).state.document.blocks;
    const locator = (id) => {
      const b = blocks.find((v) => v.sourceId === id);
      return { blockKind: b.kind, blockPosition: b.position, sourceId: b.sourceId };
    };
    const edit = async (id, values, ok = true) =>
      invoke({ action: "editBlock", ...locator(id), blockParams: [values] }, ok);
    const read = async (id, params = {}) =>
      (await invoke({ action: "readBlock", ...locator(id), blockParams: [params] })).result.data;
    const second = sheets.filter({ hasText: marker + " budget 1" });
    await second.getByText("22", { exact: true }).waitFor();
    await second.getByRole("button", { name: "Collapse preview" }).click();
    const body = p.locator(".docs-prose");
    await body.focus();
    const selection = (await invoke()).state.selection;
    const receipt = await edit(books[1].id, { action: "save", range: "A1", input: "47" });
    await check("Direct write identified the second file", receipt.result.data.id, books[1].id);
    await check("Second sheet recomputed", (await read(books[1].id, { range: "A2" })).cells[0].display, "94");
    await check(
      "First workbook untouched",
      (await get("/api/sheets/" + books[0].id)).revision,
      books[0].revision,
    );
    await check("Collapsed preview stayed collapsed", await second.locator(".preview-body").count(), 0);
    const original = await read(list.sourceId);
    const field = original.list.roles.title;
    await edit(list.sourceId, {
      action: "add_task",
      expectedRevision: original.revision,
      edit: [{ values: { [field]: "Prepare" } }],
    });
    const added = await read(list.sourceId);
    await tasks.getByText("Prepare", { exact: true }).waitFor();
    await check("No dialog after direct reads and writes", await dialog.count(), 0);
    await check("Document retains focus", await body.evaluate((e) => e === document.activeElement), true);
    await check("Caret is unchanged", (await invoke()).state.selection, selection);
    await second.getByRole("button", { name: "Expand preview" }).click();
    await second.getByText("94", { exact: true }).waitFor();
    await ctx.screenshot("Recalculated budget and new task without a dialog");

    await p.getByRole("button", { name: "Close assistant" }).click();
    await p.setViewportSize({ width: 390, height: 844 });
    await second.getByRole("button", { name: /in document$/ }).click();
    const input = dialog.locator("#sheet-formula-bar");
    await input.fill("853");
    const conflict = await edit(books[1].id, { action: "save", range: "A1", input: "99" }, false);
    await check("Another write cannot replace the draft", conflict.error.code, "ACTION_FAILED");
    const taskId = added.list.items[0].id;
    await edit(list.sourceId, {
      action: "update_task",
      expectedRevision: added.revision,
      edit: [{ taskId, expected: { [field]: "Prepare" }, changes: { [field]: "Ready" } }],
    });
    await invoke({ action: "closeBlock" });
    await check("Human draft remains open", await input.inputValue(), "853");
    await check("Human input keeps focus", await input.evaluate((e) => e === document.activeElement), true);
    await check(
      "Task updated in its own file",
      (await get("/api/task-lists/" + list.sourceId)).list.items[0].values[field],
      "Ready",
    );
    await input.press("Escape");
    await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
    await dialog.waitFor({ state: "hidden" });
    await p.reload();
    await second.getByText("94", { exact: true }).waitFor();
    await tasks.getByText("Ready", { exact: true }).waitFor();
    await check(
      "Reloaded block reads the saved input",
      (await read(books[1].id, { range: "A1" })).cells[0].input,
      "47",
    );
    await check("Reloaded page stays in Docs", new URL(p.url()).pathname, "/docs/" + doc.id);
    await check("Read after reload is still non-modal", await dialog.count(), 0);
  } finally {
    if (key("owner") !== "owner" || !/^[0-9a-f]{16}$/.test(marker)) throw Error("Unexpected fixture");
    const files = [
      "office_documents WHERE create_key='" + docKey + "'",
      ...keys.map((k) => "sheet_workbooks WHERE created_by_mutation='" + k + "'"),
      "task_lists WHERE title='" + title + "'",
    ].map((expr) => " FROM " + expr + " AND owner_id='owner'");
    await check(
      "Owned fixtures removed",
      sql(
        files.map((expr) => "DELETE" + expr + ";").join("") +
          "SELECT " +
          files.map((expr) => "(SELECT count(*)" + expr + ")").join("+"),
      ),
      "0",
    );
  }
}
