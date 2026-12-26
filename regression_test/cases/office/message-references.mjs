import { randomUUID } from "node:crypto";
import { officeBridge, officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Mix selected messages and a document in one assistant draft",
  description: `Use an isolated group with three messages and an owned document.
Check the third and first messages, keep an unrelated chat draft, then type @ and search Docs.
Retry a failed search and press Enter to select. Confirm one authorized batch, original order,
the actual contents, no middle message, and no action inferred from the references.`,
};

export const META = {
  id: "ats.office.messages.references",
  module: "office/messages/references",
  surface: "gui",
  priority: "critical",
  origin: "bug",
  status: "active",
  statusReason:
    "Reviewed Run 20261226T151436Z-796b06f0, Round 2. All 11 assertions passed after targeting the selectable row. Retry preserved the two references, the submitted turn matched the three authorized objects and no test records remained.",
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
    ctx.assert("Picking an object does not send", outbox.length, 0);
    await p.keyboard.insertText(" Check these");
    await ctx.screenshot("Two selected messages and one document");
    await editor.press("Enter");
    await p.locator(".prompt-sent-object").nth(2).waitFor();
    ctx.assert("One turn", outbox.length, 1);
    bridge.finish();
    ctx.assert("One batch", batches.length, 1);
    ctx.assert("Three identities", batches[0].length, 3);
    const { text } = outbox[0];
    const objects = text
      .split("## Referenced Enterprise AI object:\n")
      .slice(1)
      .map((part) => JSON.parse(part.split("\n")[0]));
    ctx.assert(
      "Timeline order and document body",
      objects.map((item) => item.text),
      [texts[0], texts[2], contents],
    );
    ctx.assert("The selected document", objects[2].path, "sem://docs/documents/" + record.id);
    ctx.assert(
      "No unselected text or implied action",
      text.includes(texts[1]) || /Draft a reply|Summarize decisions/.test(text),
      false,
    );
  } finally {
    cleanRooms();
    sql(
      "DELETE FROM office_documents WHERE owner_id='" +
        key("owner") +
        "' AND create_key='" +
        operationId +
        "'",
    );
  }
}
