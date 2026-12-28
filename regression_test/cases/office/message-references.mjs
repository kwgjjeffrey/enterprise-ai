import { randomUUID } from "node:crypto";
import { officeBridge, officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Read messages, a document and a calculated workbook without leaving the conversation",
  description: `Use an isolated group with three messages and an owned document and workbook.
Check the third and first messages, keep an unrelated chat draft, then type @ and search Docs.
Retry a failed search and press Enter to select. Confirm one authorized batch, original order,
the actual contents and a computed total. Probe an old page read and verify the chat does not move.`,
};

export const META = {
  id: "ats.office.messages.references",
  module: "office/messages/references",
  surface: "gui",
  priority: "critical",
  origin: "bug",
  status: "active",
  statusReason:
    "Reviewed run 20261228T120802Z-872d75c5. All 17 assertions passed, including search retry, one ordered batch, a calculated workbook, preserved chat draft, no navigation and an unmodified next turn.",
  effects: "isolated-write",
  locks: ["write:office-unread"],
  cost: "normal",
  covers: [],
  requires: [],
  affectedPaths: [
    "frontend/src/features/messages",
    "frontend/src/features/chat",
    "frontend/src/components/assistant-ui",
    "server/src/objects",
    "server/src/sheets",
  ],
};

export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const p = ctx.page;
  const { origin, marker, key, api, cleanRooms, sql } = officeFixture(ctx);
  const operationId = randomUUID();
  const mutationId = randomUUID();
  const title = "Team budget " + marker;
  const doc = "Brief " + marker;
  const contents = "Schedule 📅 " + marker;
  const texts = ["First", "Skip", "Last"].map((item) => item + " " + marker);
  const button = (root, name) => root.getByRole("button", { name, exact: true });
  const outbox = [];
  const bridge = await officeBridge(p, origin, (event) => outbox.push(event));
  const batches = [];
  p.on("request", (request) => {
    if (request.url() === origin + "/api/objects/resolve") batches.push(request.postDataJSON().references);
  });
  try {
    const { id } = await api("POST", "/api/messages", {
      name: marker + " design",
      clientId: randomUUID(),
      kind: "group",
      memberIds: [key("collaborator")],
    });
    for (const body of texts)
      await api("POST", "/api/messages/" + id + "/send", { body, identity: "self", clientId: randomUUID() });
    const record = await api("POST", "/api/docs", { title: doc, text: contents, operationId });
    const sheet = await api("POST", "/api/sheets", {
      title, mutationId,
      tabs: [{ name: "Team budget", cells: [
        { address: "A1", input: "Planned" }, { address: "B1", input: "11300" },
        { address: "B2", input: "7790" },
        { address: "B3", input: "=IFERROR(B2/B1,0)", style: { format: "percent" } },
        { address: "B7", input: "=" },
      ] }],
    });
    await p.goto(origin + "/messages/" + id);
    const rows = p.locator(".im-row");
    await rows.nth(2).waitFor();
    const input = p.getByRole("textbox", { name: "Message", exact: true });
    await input.fill("Keep my draft");
    await button(p.locator(".im-compose-area"), "Reference in assistant").click();
    await p.getByRole("menuitem", { name: "Select messages" }).click();
    const confirm = button(p.getByRole("group", { name: "Selected messages" }), "Reference in assistant");
    ctx.assert("Nothing selected", await confirm.isDisabled(), true);
    await rows.nth(2).getByRole("checkbox").check();
    await rows.first().click();
    await confirm.click();
    const editor = p.getByRole("textbox", { name: "Message input", exact: true });
    const chips = editor.locator('[data-kind="object"]');
    await chips.nth(1).waitFor();
    ctx.assert("Selection preserves the chat composer", await input.inputValue(), "Keep my draft");
    ctx.assert("References do not start a turn", outbox.length, 0);
    const inEditor = () =>
      p.waitForFunction(() => document.activeElement?.classList.contains("structured-prompt-editor"));
    await inEditor();
    await p.keyboard.press("@");
    const picker = p.getByRole("dialog", { name: "Reference an object" });
    const find = picker.getByRole("combobox", { name: "Search objects and assets" });
    await button(picker, "Docs").click();
    await p.route("**/api/objects/search", (route) =>
      route.request().postDataJSON().q === doc
        ? route.fulfill({ status: 503, json: { message: "Search fixture failure" } })
        : route.continue(),
    );
    await find.fill(doc);
    await picker.getByRole("alert").waitFor();
    ctx.assert("Error preserves both references", await chips.count(), 2);
    await p.unroute("**/api/objects/search");
    await button(picker, "Retry").click();
    await picker.getByRole("option").filter({ hasText: doc }).waitFor();
    await find.press("Enter");
    await chips.nth(2).waitFor();
    await inEditor();
    await p.keyboard.press("@");
    await find.fill(title);
    await picker.getByRole("option").filter({ hasText: title }).waitFor();
    await find.press("Enter");
    await chips.nth(3).waitFor();
    await inEditor();
    ctx.assert("Picking an object does not send", outbox.length, 0);
    await p.keyboard.insertText(" Check these");
    await ctx.screenshot("Two selected messages, a document and a workbook");
    await editor.press("Enter");
    await p.locator(".prompt-sent-object").nth(3).waitFor();
    ctx.assert("One turn", outbox.length, 1);
    ctx.assert("One batch", batches.length, 1);
    ctx.assert("Four identities", batches[0].length, 4);
    const { text } = outbox[0];
    const objects = text
      .split("## Referenced Enterprise AI object:\n")
      .slice(1)
      .map(part => part.split("\n").filter(line => line.startsWith("> ")).map(line => line.slice(2)));
    ctx.assert("Each reading is bound to its exact mention",objects.map(parts=>parts[0]),batches[0].map(ref=>ref.path));
    ctx.assert(
      "Timeline order and document body",
      [objects[0][1].endsWith(" — " + texts[0]),objects[1][1].endsWith(" — " + texts[2]),objects[2][2]],
      [true, true, contents],
    );
    const book=objects[3].join("\n");
    ctx.assert("Complete sheet with no transport fields", [objects[3][0],book.includes("A1:B7"),book.includes("cursor="),text.includes('"revision"')],
      ["sem://sheets/workbooks/"+sheet.id,true,false,false]);
    ctx.assert("Default includes display and literal text, omits formula and send times",
      [book.includes("68.94%"),book.includes("=IFERROR(B2/B1,0)"),/7\t\t=$/.test(book),objects[0][1].includes(" UTC  ")],
      [true,false,true,false]);
    const tabId=sql("SELECT id FROM sheet_tabs WHERE workbook_id='"+sheet.id+"' AND ordinal=1");
    const probe = await bridge.invoke("recruitment/sheets/workbook", "/sheets/:id", {
      id: sheet.id, tabId, range: "A1:Z100",
    }, false);
    ctx.assert("A legacy range request cannot navigate", probe.error.code, "REFERENCE_READ_ONLY");
    ctx.assert("The route and draft survive", [new URL(p.url()).pathname, await input.inputValue()], ["/messages/" + id, "Keep my draft"]);
    bridge.finish();
    ctx.assert("The selected document", objects[2][0], "sem://docs/documents/" + record.id);
    ctx.assert(
      "No unselected text or implied action",
      text.includes(texts[1]) || /Draft a reply|Summarize decisions/.test(text),
      false,
    );
    const followUp = "How did you get that?";
    await editor.click();
    await p.keyboard.insertText(followUp);
    await editor.press("Enter");
    await p.getByText(followUp, {exact:true}).first().waitFor();
    ctx.assert("No appended instructions or stale context", [outbox[1].text, outbox[1].pageContext.asset_path, batches.length],
      [followUp, "recruitment/messages/conversation", 1]);
    bridge.finish();
  } finally {
    cleanRooms();
    sql("DELETE FROM sheet_workbooks WHERE owner_id='" + key("owner") + "' AND created_by_mutation='" + mutationId + "'");
    sql(
      "DELETE FROM office_documents WHERE owner_id='" +
        key("owner") +
        "' AND create_key='" +
        operationId +
        "'",
    );
  }
}
