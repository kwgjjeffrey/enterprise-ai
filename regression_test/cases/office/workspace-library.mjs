import { randomUUID } from "node:crypto";
import { officeBridge, officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Use one access-filtered library for both Docs types",
  description:
    "Create two private files with a shared search token. Verify access, filtering, legacy routes, archive, Agent discovery and direct spreadsheet creation. Revoke access and remove the case-owned files.",
};
export const META = {
  "id": "ats.office.workspace.library",
  "module": "office/workspace",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "statusReason": "Reviewed Run 20261225T002917Z-ecc20c7e Round 7, 16 assertions, observations and cleanup. Checked Invalid types rejected, Both types and title search, Type filter returns only the spreadsheet.",
  "effects": "isolated-write",
  "locks": [],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/docs",
    "frontend/src/features/sheets",
    "server/src/workspace",
    "semantic-assets/recruitment/api/workspace"
  ]
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};
export async function run(ctx) {
  const p = ctx.page;
  const { origin, key, sql, marker, api, get, raw } = officeFixture(ctx);
  const docKey = randomUUID(),
    receipts = [randomUUID()];
  const bridge = await officeBridge(p, origin);
  const library = "/api/workspace/files?q=" + marker;
  const list = async (actor = "owner", query = "") => (await get(library + query, actor)).items;
  const types = async (actor, query) => (await list(actor, query)).map((x) => x.kind).sort();
  const button = (name) => p.getByRole("button", { name, exact: true });
  const check = (name, actual, expected) => ctx.assert(name, actual, expected);
  const docName = "Brief " + marker,
    sheetName = "Forecast " + marker;
  const both = ["document", "spreadsheet"];
  p.on("request", (r) => {
    if (r.url() === origin + "/api/sheets" && r.method() === "POST")
      receipts.push(r.postDataJSON().mutationId);
  });
  p.setDefaultTimeout(10000);
  try {
    const doc = await api("POST", "/api/docs", {
      title: docName,
      text: "private_" + marker,
      operationId: docKey,
    });
    const sheet = await api("POST", "/api/sheets", {
      title: sheetName,
      tabs: [{ name: "Start", cells: [] }],
      mutationId: receipts[0],
    });
    const bookPath = "/api/sheets/" + sheet.id;
    await check("Authentication required", (await raw("GET", library, undefined, null)).status, 401);
    await check("Invalid types rejected", (await raw("GET", library + "&kind=unknown")).status, 400);
    await check("Both types and title search", await types("owner", "&scope=mine"), both);
    await check("Type filter returns only the spreadsheet", await types("owner", "&kind=spreadsheet"), [
      "spreadsheet",
    ]);
    await check(
      "The text search includes the document body",
      (await get("/api/workspace/files?q=private_" + marker)).items.map((x) => x.id),
      [doc.id],
    );
    await check("Private files excluded", await list("collaborator"), []);
    await api("PUT", "/api/docs/" + doc.id + "/members", {
      userId: key("collaborator"),
      role: "viewer",
      expectedAccessRevision: 1,
    });
    await check("Sharing text does not expose a spreadsheet", await types("collaborator", "&scope=shared"), [
      "document",
    ]);
    const access = await api("PUT", bookPath + "/access", {
      userId: key("collaborator"),
      role: "editor",
      expectedRevision: sheet.revision,
      mutationId: randomUUID(),
    });
    await check(
      "Shared roles are per file",
      (await list("collaborator", "&scope=shared")).map((x) => x.role).sort(),
      ["editor", "viewer"],
    );
    await p.setViewportSize({ width: 1380, height: 900 });
    await p.goto(origin + "/docs?q=" + marker);
    await p.getByText(sheetName, { exact: true }).waitFor();
    await p.getByText(docName, { exact: true }).waitFor();
    await ctx.screenshot("A document and spreadsheet together in Docs");
    const state = await bridge.invoke("recruitment/docs/list", "/docs");
    await check(
      "Agent sees both editor types in the same results",
      state.state.items.map((row) => row.kind).sort(),
      both,
    );
    await bridge.invoke("recruitment/docs/list", "/docs", { fileId: sheet.id, action: "open" });
    await p.locator('[data-sheet-cell="A1"]').waitFor();
    await check("Agent opens the correct editor", new URL(p.url()).pathname, "/sheets/" + sheet.id);
    await p.goto(origin + "/sheets?search=" + marker);
    await p.getByText(sheetName, { exact: true }).waitFor();
    await p.getByText(docName, { exact: true }).waitFor();
    await check(
      "The legacy bookmark also opens Docs",
      await p.getByRole("heading", { name: "Docs", exact: true }).count(),
      1,
    );
    await button("New spreadsheet").click();
    await p.locator('[data-sheet-cell="A1"]').waitFor();
    await check("New spreadsheet immediately shows the grid", await p.getByRole("dialog").count(), 0);
    await p.locator('[role="gridcell"]:focus [data-sheet-cell="A1"]').waitFor();
    await p.keyboard.type("42");
    const saved = p.waitForResponse((r) => r.url().endsWith("/changes") && r.request().method() === "POST");
    await p.keyboard.press("Enter");
    await check("First keystrokes save in A1", (await saved).status(), 200);
    await p.locator('.sheet-save[data-state="ok"]').waitFor();
    await p.locator('[data-sheet-cell="A1"]').filter({ hasText: "42" }).waitFor();
    await p.reload();
    await p.locator('[data-sheet-cell="A1"]').filter({ hasText: "42" }).waitFor();
    const archived = await api("POST", bookPath + "/structure", {
      action: "archive",
      expectedRevision: access.revision,
      mutationId: randomUUID(),
    });
    await check(
      "The owner alone sees the archived spreadsheet",
      [
        await types("owner", "&scope=archived"),
        await types("collaborator", "&scope=archived"),
        await types("collaborator"),
      ],
      [["spreadsheet"], [], ["document"]],
    );
    const restored = await api("POST", bookPath + "/structure", {
      action: "restore",
      expectedRevision: archived.revision,
      mutationId: randomUUID(),
    });
    await api("PUT", bookPath + "/access", {
      userId: key("collaborator"),
      role: "remove",
      expectedRevision: restored.revision,
      mutationId: randomUUID(),
    });
    await check("Revocation takes effect for the merged list", await types("collaborator"), ["document"]);
  } finally {
    if (key("owner") !== "owner" || receipts.some((id) => !/^[0-9a-f-]{36}$/.test(id)))
      throw Error("Invalid creation receipt.");
    const docs = " FROM office_documents WHERE owner_id='owner' AND create_key='" + docKey + "'";
    const books =
      " FROM sheet_workbooks WHERE owner_id='owner' AND created_by_mutation IN ('" +
      receipts.join("','") +
      "')";
    await check(
      "All test files removed",
      sql(
        "DELETE" +
          docs +
          "; DELETE" +
          books +
          "; SELECT (SELECT count(*)" +
          docs +
          ") + (SELECT count(*)" +
          books +
          ")",
      ),
      "0",
    );
  }
}
