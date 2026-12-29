import { randomUUID } from "node:crypto";
import { officeBridge, officeFixture } from "../../../support/office-fixtures.mjs";

export const USECASE = {
  name: "File a shared document and edit its previews alongside an Agent",
  description:
    "Create two nested folders and a mixed library. Insert a computed sheet preview, type after it, and let the page Agent add and remove a conversation. Reload and check that a document reader gets neither the folder nor its private source.",
};
export const META = {
  "id": "ats.office.docs.tree-blocks",
  "module": "office/docs",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "locks": [],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/docs",
    "server/src/documents",
    "server/src/workspace",
    "semantic-assets/recruitment/docs"
  ],
  "statusReason": "Reviewed Run 20261228T134136Z-02e4d75a Round 6. Nine assertions covered disabled creation, cycle rejection, both kinds, editing and reload through both controllers, separate access and zero fixture files or folders remaining."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};
export async function run(ctx) {
  const p = ctx.page;
  const { origin, key, sql, marker, api, get, raw, cleanRooms } = officeFixture(ctx);
  const bridge = await officeBridge(p, origin);
  const button = (name) => p.getByRole("button", { name, exact: true });
  const check = (label, actual, expected) => ctx.assert(label, actual, expected);
  const root = marker + " research",
    child = marker + " interviews",
    sheet = marker + " plan";
  const docKey = randomUUID(),
    bookKey = randomUUID();
  p.setDefaultTimeout(12000);
  await p.setViewportSize({ width: 1400, height: 900 });
  try {
    await p.goto(origin + "/docs");
    await button("New folder").click();
    await check("Blank name cannot be submitted", await button("Create").isDisabled(), true);
    await p.getByRole("textbox", { name: "Folder name" }).fill(root);
    await button("Create").click();
    await p.getByRole("heading", { name: root, exact: true }).waitFor();
    const list = (params) => bridge.invoke("recruitment/docs/list", "/docs", params);
    const state = (await list()).state;
    const parent = state.folders.find((f) => f.name === root).id;
    await list({ action: "createFolder", folderId: parent, folderName: child });
    await button("Options for " + child).waitFor();
    const folderId = (await list()).state.folders.find((f) => f.name === child).id;
    await check(
      "Cycles rejected",
      (await raw("POST", "/api/workspace/folders", { action: "move", id: parent, parentId: folderId }))
        .status,
      400,
    );
    const book = await api("POST", "/api/sheets", {
      title: sheet,
      mutationId: bookKey,
      folderId,
      tabs: [
        {
          name: "Plan",
          cells: [
            { address: "A1", input: "390" },
            { address: "A2", input: "=A1+3" },
          ],
        },
      ],
    });
    const doc = await api("POST", "/api/docs", {
      title: marker + " brief",
      folderId,
      text: "Agenda",
      operationId: docKey,
    });
    const room = await api("POST", "/api/messages", {
      name: marker + " discussion",
      kind: "group",
      memberIds: [key("collaborator")],
      clientId: randomUUID(),
    });
    const files = "/api/workspace/files";
    await check(
      "Two file types in the same folder",
      (await get(files + "?folderId=" + folderId)).items.map((f) => f.kind).sort(),
      ["document", "spreadsheet"],
    );
    const route = "/docs/" + doc.id;
    const invoke = (params) => bridge.invoke("recruitment/docs/document", "/docs/:id", params);
    await p.goto(origin + route);
    await p.locator(".docs-prose").waitFor();
    await button("Insert block").click();
    await p.getByRole("textbox", { name: "Search sources" }).fill(sheet);
    await button("Insert " + sheet).click();
    const grid = p.locator('.document-preview[data-kind="spreadsheet"]');
    await grid.getByText("393", { exact: true }).waitFor();
    await p.getByRole("dialog").waitFor({ state: "hidden" });
    await p.locator(".docs-prose:focus").waitFor();
    await p.keyboard.type("Next steps");
    await p.locator(".docs-prose").getByText("Next steps", { exact: false }).first().waitFor();
    await p.locator(".docs-save").filter({ hasText: "Saved" }).waitFor();
    await invoke({ action: "insertBlock", blockKind: "conversation", sourceId: room.id });
    const chat = p.locator('.document-preview[data-kind="conversation"]');
    await chat.getByText(marker + " discussion", { exact: true }).waitFor();
    await p.reload();
    await grid.getByText("393", { exact: true }).waitFor();
    await chat.waitFor();
    const { blocks, text } = (await invoke()).state.document;
    await check(
      "Agent and screen agree after reload",
      blocks.map((b) => b.sourceId).sort(),
      [book.id, room.id].sort(),
    );
    await check(
      "Typing did not replace the block or copy its data",
      text.includes("Next steps") && !text.includes("393"),
      true,
    );
    const block = blocks.find((b) => b.kind === "conversation");
    await invoke({
      action: "removeBlock",
      blockKind: block.kind,
      sourceId: block.sourceId,
      blockPosition: block.position,
    });
    await chat.waitFor({ state: "hidden" });
    await grid.getByText("393", { exact: true }).waitFor();
    await check(
      "Only the targeted preview was removed",
      (await invoke()).state.document.blocks.map((b) => b.sourceId),
      [book.id],
    );
    await api("PUT", "/api/docs/" + doc.id + "/members", {
      userId: key("collaborator"),
      role: "viewer",
      expectedAccessRevision: 1,
    });
    const shared = await get(files + "?q=" + marker, "collaborator");
    await check(
      "Filing is personal",
      [shared.folders.some((f) => f.id === folderId), shared.items.find((i) => i.id === doc.id).folderId],
      [false, null],
    );
    await check(
      "Sharing the containing document does not grant sheet access",
      (
        await raw(
          "GET",
          "/api/objects/view?path=sem://sheets/workbooks/" + book.id,
          undefined,
          "collaborator",
        )
      ).status,
      404,
    );
  } finally {
    cleanRooms();
    if (key("owner") !== "owner" || !/^[a-f0-9]{16}$/.test(marker)) throw Error("Invalid fixture key");
    const docs = " FROM office_documents WHERE owner_id='owner' AND create_key='" + docKey + "'";
    const books = " FROM sheet_workbooks WHERE owner_id='owner' AND created_by_mutation='" + bookKey + "'";
    const folders = " FROM docs_folders WHERE user_id='owner' AND starts_with(name,'" + marker + "')";
    await check(
      "Fixture files and folders removed",
      sql(
        "DELETE" +
          docs +
          ";DELETE" +
          books +
          ";DELETE" +
          folders +
          ";SELECT (SELECT count(*)" +
          docs +
          ")+(SELECT count(*)" +
          books +
          ")+(SELECT count(*)" +
          folders +
          ")",
      ),
      "0",
    );
  }
}
