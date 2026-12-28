import { randomUUID } from "node:crypto";
import { officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Reference authorized objects in human messages, collaborative documents and comments",
  description: `Use an isolated group, a private source document, a shared document and a workbook.
Insert references without an assistant turn, reload a draft, interrupt delivery and retry.
Inspect the message and the recipient's access, then edit it. While the document picker
is open, change the preceding text from another account. Confirm the original insertion
point, persisted links, independent comment links and no automatic page changes.`,
};

export const META = {
  "id": "ats.office.messages.inline",
  "module": "office/messages/references",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "locks": [
    "write:office-unread",
    "write:docs-client"
  ],
  "cost": "normal",
  "covers": [],
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/messages",
    "frontend/src/features/docs",
    "frontend/src/components/office-references",
    "frontend/src/components/assistant-ui/semantic-mention.tsx",
    "server/src/messages",
    "server/src/documents",
    "server/src/objects",
    "reference-text"
  ],
  "statusReason": "Reviewed Run 20261228T120802Z-872d75c5. 12 checks verified calendar addresses in messages and documents, immediate typing, drafts, retry, persisted links, denied content, anchored collaborative editing, phone comments and fixture cleanup."
};

export const REQUIREMENTS = {
  api: { state: "ready" }, database: { state: "migrated" }, fixtures: { state: "ready" },
};

export async function run(ctx) {
  const p = ctx.page;
  const { origin, key, marker, api, get, sql, cleanRooms } = officeFixture(ctx);
  const op = randomUUID(), sharedOp = randomUUID(), mutationId = randomUUID();
  const doc = "Brief " + marker, sheet = "Budget " + marker, text = "Private text " + marker;
  const action = (root, name) => root.getByRole("button", { name, exact: true });
  const box = (root, name) => root.getByRole("textbox", { name, exact: true });
  const picker = p.getByRole("dialog", { name: "Reference an object" });
  const search = picker.getByRole("combobox", { name: "Search objects and assets" });
  const editor = p.locator(".docs-prose");
  const picked = () => p.waitForFunction(() => document.activeElement?.isContentEditable);
  const choose = async name => {
    await p.keyboard.press("@");
    await search.fill(name);
    await picker.getByRole("option").filter({ hasText: name }).first().waitFor();
    await search.press("Enter");
    await picked();
  };
  const reads = [];
  const calendar = "sem://calendar/users/" + key("collaborator");
  const chooseCalendar = async () => {
    await p.keyboard.press("@");
    await action(picker, "Calendar").click();
    await search.fill(key("collaborator"));
    await picker.getByRole("option").filter({hasText:key("collaborator")}).first().click();
    await picked();
  };
  p.on("request", req => {
    if (/^\/api\/objects\/(view|resolve)$/.test(new URL(req.url()).pathname)) reads.push(req.url());
  });
  const view = path => "/api/objects/view?" + new URLSearchParams({ path });
  try {
    const { id } = await api("POST", "/api/messages", {
      name: marker + " office", clientId: randomUUID(), kind: "group", memberIds: [key("collaborator")],
    });
    const brief = await api("POST", "/api/docs", { title: doc, text, operationId: op });
    const book = await api("POST", "/api/sheets", {
      title: sheet, mutationId, tabs: [{ name: "Team", cells: [
        { address: "A1", input: "11300" }, { address: "A2", input: "=A1-7790" },
      ] }],
    });
    const address = "sem://docs/documents/" + brief.id;
    const budget = "sem://sheets/workbooks/" + book.id;
    const room = "/api/messages/" + id;
    const url = origin + "/messages/" + id;
    await p.goto(url);
    const composer = box(p, "Message");
    const chips = composer.locator(".office-ref");
    await composer.click();
    await p.keyboard.type("mail@example.org ");
    await ctx.assert("An email stays plain text", await picker.count(), 0);
    await composer.fill("  请看😀 ");
    await p.keyboard.type("@" + doc);
    await picker.getByRole("option").filter({ hasText: doc }).first().waitFor();
    await p.keyboard.press("Enter");
    await p.keyboard.insertText("和 ");
    await ctx.assert("Typing immediately after a choice stays in the draft", (await composer.innerText()).includes("和"), true);
    await choose(sheet);
    await chips.nth(1).waitFor();
    p.once("dialog", prompt => { void prompt.accept().catch(() => {}); });
    await p.reload();
    await chips.nth(1).waitFor();
    await ctx.assert("The unsent draft survives a reload", await chips.allTextContents(), ["@" + doc, "@" + sheet]);
    await ctx.assert("No implicit object reads or delivery", [reads.length, (await get(room)).items.length], [0, 0]);
    await p.route("**" + room + "/send", route => route.abort(), { times: 1 });
    await composer.press("Enter");
    const failed = p.locator('.im-outgoing[data-state="failed"]');
    await action(failed, "Retry").waitFor();
    await ctx.assert("Unconfirmed send keeps both links", await failed.locator(".office-ref").count(), 2);
    await action(failed, "Retry").click();
    const row = p.locator(".im-row").first();
    await row.locator(".office-ref").nth(1).waitFor();
    const visible = await get(room, "collaborator");
    const message = visible.items[0];
    await ctx.assert("Only labels, ordered addresses and offsets are delivered",
      [visible.items.length, message.body, message.references.map(r => r.path),
       message.references.map(r => Array.from(message.body).slice(r.start, r.end).join("")),
       JSON.stringify(visible).includes(text)],
      [1, "请看😀 @" + doc + " 和 @" + sheet, [address, budget], ["@" + doc, "@" + sheet], false]);
    await get(view(address), "collaborator", 404);
    await ctx.assert("No preview read on delivery", reads.length, 0);
    await row.locator(".office-ref").nth(1).click();
    await p.getByText("3510", { exact: true }).waitFor();
    await ctx.assert("Preview reads the workbook only and keeps the conversation open",
      [p.url(), reads.map(url => new URL(url).searchParams.get("path"))], [url, [budget]]);
    await p.keyboard.press("Escape");
    await row.locator(".im-bubble").click({ button: "right" });
    await p.getByRole("menuitem", { name: "Edit", exact: true }).click();
    const edit = p.getByRole("dialog", { name: "Edit message" });
    await box(edit, "Message").focus();
    await p.keyboard.press("ControlOrMeta+End");
    await p.keyboard.insertText(" 更新 ");
    await choose(doc);
    await p.keyboard.insertText(" ");
    await chooseCalendar();
    await action(edit, "Save changes").click();
    await row.locator(".office-ref").nth(3).waitFor();
    await ctx.assert("Message edits preserve duplicates and add a specific calendar",
      (await get(room)).items[0].references.map(r=>r.path), [address,budget,address,calendar]);
    await row.locator(".office-ref").nth(3).click();
    await action(p, "Reference calendar").waitFor();
    await p.keyboard.press("Escape");

    const shared = await api("POST", "/api/docs", { title: marker + " notes", text: "Meeting", operationId: sharedOp });
    const apiPath = "/api/docs/" + shared.id;
    await api("PUT", apiPath + "/members", {
      expectedAccessRevision: (await get(apiPath)).accessRevision, role: "editor", userId: key("collaborator"),
    });
    await p.goto(origin + "/docs/" + shared.id);
    await editor.click();
    await editor.press("End");
    await p.keyboard.insertText(" 📊 ");
    await p.keyboard.press("@");
    await search.fill(sheet);
    await picker.getByRole("option").filter({ hasText: sheet }).first().waitFor();
    await p.getByText("Saved", { exact: true }).waitFor();
    await api("PUT", apiPath, {
      expectedRevision: (await get(apiPath)).revision, kind: "replaceText", find: "Meeting", text: "Budget meeting",
    }, "collaborator");
    await editor.getByText(/Budget meeting/).waitFor();
    await search.press("Enter");
    await editor.locator(".office-ref").waitFor();
    await p.getByText("Saved", { exact: true }).waitFor();
    const resolved = await get(view("sem://docs/documents/" + shared.id), "collaborator");
    await ctx.assert("Concurrent insertions track the original trigger, including after emoji",
      [resolved.text.trimEnd(), resolved.references[0].start, resolved.references[0].path],
      ["Budget meeting 📊 @" + sheet, Array.from("Budget meeting 📊 ").length, budget]);
    await editor.press("End");
    await p.keyboard.insertText(" ");
    await chooseCalendar();
    await editor.locator(".office-ref").nth(1).waitFor();
    await p.getByText("Saved", { exact: true }).waitFor();
    await ctx.assert("Document collaborators read the same calendar address",
      (await get(view("sem://docs/documents/" + shared.id), "collaborator")).references.map(r=>r.path), [budget,calendar]);
    await action(p, "Comments").click();
    await box(p, "Comment").click();
    await choose(doc);
    await action(p, "Post comment").click();
    await p.locator(".docs-comment .office-ref").waitFor();
    await p.setViewportSize({ width: 390, height: 820 });
    await p.reload();
    await editor.locator(".office-ref").nth(1).click();
    await action(p, "Reference calendar").waitFor();
    await p.keyboard.press("Escape");
    await action(p, "Comments").click();
    await p.locator(".docs-comment .office-ref").click();
    await p.getByText(text, { exact: true }).waitFor();
    await ctx.assert("A narrow comment preview leaves the document active", new URL(p.url()).pathname, "/docs/" + shared.id);
    await p.keyboard.press("Escape");
    await ctx.screenshot("Saved comment reference at phone width");
  } finally {
    cleanRooms();
    sql("DELETE FROM sheet_workbooks WHERE owner_id='" + key("owner") + "' AND created_by_mutation='" + mutationId + "'");
    sql("DELETE FROM office_documents WHERE owner_id='" + key("owner") + "' AND create_key IN ('" + op + "','" + sharedOp + "')");
  }
}
