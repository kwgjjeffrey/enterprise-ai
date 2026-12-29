import { randomUUID } from "node:crypto";
import { officeBridge, officeFixture } from "../../support/office-fixtures.mjs";
export const USECASE = {
  name: "Send, quote, search and reopen assisted messages from the active group",
  description:
    "Create a group from the visible picker. Use real authenticated API and change notifications with a second member. Exercise a dropped acknowledgement, attachment, edit and recall, history, search, read receipts, keyboard, phone layout, and a controlled assistant socket to verify session attribution and protection of unsent messages. Remove all owned rooms.",
};
export const META = {
  "id": "ats.office.messages.gui",
  "module": "office/messages",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "statusReason": "Reviewed Run 20261226T041923Z-f3ff5d07 Round 4. 30 checks covered people selection, a receipt-bound group, content navigation, live delivery, signed-in Page state and responsive composition.",
  "effects": "isolated-write",
  "locks": [
    "write:office-unread"
  ],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/messages",
    "frontend/src/features/chat/CodexChat.jsx",
    "frontend/src/features/chat/page-bridge.ts",
    "frontend/src/lib/office-events.ts",
    "server/src/messages",
    "semantic-assets/recruitment/messages"
  ]
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};
export async function run(ctx) {
  const p = ctx.page,
    f = officeFixture(ctx),
    { key, marker, origin, api, get, cleanRooms } = f;
  const bridge = await officeBridge(p, origin);
  const chat = (params, ok) => bridge.invoke("recruitment/messages/conversation", "/messages/:id", params, ok);
  const inbox = (params) => bridge.invoke("recruitment/messages/inbox", "/messages", params);
  const role = (type, name) => p.getByRole(type, { name, exact: true });
  const button = (name) => role("button", name),
    box = (name) => role("textbox", name);
  const row = (text) => p.locator(".im-row").filter({ hasText: text }).last();
  const menu = async (item, action) => {
    await item.hover();
    await item.getByRole("button", { name: "More actions" }).click();
    await role("menuitem", action).click();
  };
  const check = (name, actual, expected) => ctx.assert(name, actual, expected);
  const fits = () =>
    p.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth + 1,
    );
  const fresh = async (label) => {
    await box("Message").fill(label);
    await box("Message").press("Enter");
    await row(label).waitFor();
  };
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  try {
    const name = marker + " Product";
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.goto(origin + "/messages");
    await button("New group").click();
    const modal = p.getByRole("dialog");
    await check("Creating a group needs a recipient", await button("Create group").isDisabled(), true);
    await check("No private chat mode selector", await modal.getByRole("radio").count(), 0);
    await box("Group name").fill(name);
    await box("Search people").fill("collaborator@regression");
    const choice = modal.getByRole("checkbox", { name: /Regression Collaborator/ });
    await choice.waitFor();
    await ctx.screenshot("Choose registered group members");
    await box("Search people").press("Enter");
    await check("Enter selects the matching person and leaves the group draft open",
      [await modal.isVisible(), await choice.isChecked()], [true, true]);
    // The previous read conversation may still be mounted while navigation
    // starts. Only inspect the room in this operation's own receipt.
    const receipt = p.waitForResponse((r) => r.request().method() === "POST" && r.url() === origin + "/api/messages");
    await button("Create group").click();
    const createdRoom = await (await receipt).json();
    await p.waitForURL(origin + "/messages/" + createdRoom.id);
    await p.getByRole("log").waitFor();
    const id = new URL(p.url()).pathname.split("/").at(-1),
      path = "/api/messages/" + id;
    const history = (role = "owner") => get(path, role);
    const peer = (body) =>
      api("POST", path + "/send", { body, identity: "self", clientId: randomUUID() }, "collaborator");
    await check(
      "Only the chosen members are present",
      (await history()).members.map((m) => m.id).sort(),
      [key("owner"), key("collaborator")].sort(),
    );
    await check("Empty messages are disabled", await button("Send").isDisabled(), true);
    const initial = "Weekly review " + marker;
    await box("Message").fill(initial);
    await box("Message").press("Shift+Enter");
    await box("Message").pressSequentially("Agenda");
    await check("Shift Enter keeps an unsent draft", (await history()).items.length, 0);
    await p.getByRole("button", { name: /Switch apps, current app/ }).click();
    await p.getByRole("menuitem", { name: "Docs", exact: true }).click();
    await button("Stay here").click();
    await button("Send").click();
    await row(initial).waitFor();
    await check("Send preserves line breaks", (await history("collaborator")).items[0].body, initial + "\nAgenda");
    const reply = "确认时间 " + marker;
    const original = await peer(reply);
    await row(reply).waitFor({ timeout: 4800 });
    await row(reply).hover();
    await row(reply).getByRole("button", { name: "Reply" }).click();
    await fresh("Acknowledged " + marker);
    const after = await history("collaborator");
    await check(
      "Live message can be quoted and read",
      [after.items[2].reply.id, after.members.find((m) => m.id === key("owner")).readSeq],
      [original.id, 3],
    );
    await row("Acknowledged").hover();
    await row("Acknowledged").getByRole("button", { name: "React", exact: true }).click();
    await button("heart").click();
    await button("heart 1").waitFor();
    await check("Reaction propagated", (await history("collaborator")).items[2].reactions[0].count, 1);
    let lost = false;
    await p.route(origin + path + "/send", async (route) => {
      if (!lost) {
        lost = true;
        await route.fetch();
        await route.abort("failed");
      } else await route.continue();
    });
    const retry = "Retry safely " + marker;
    await box("Message").fill(retry);
    await button("Send").click();
    await box("Message").fill("Next draft");
    await row(retry).waitFor();
    await p.locator(".im-outgoing").waitFor({ state: "detached" });
    await check("A lost response is confirmed by its live echo without touching the next draft",
      [lost, await box("Message").inputValue()], [true, "Next draft"]);
    await box("Message").fill("");
    await check(
      "A lost response never duplicates a committed post",
      (await history()).items.filter((m) => m.body === retry).length,
      1,
    );
    await p.unroute(origin + path + "/send");
    await menu(row(retry), "Edit");
    await modal.getByRole("textbox").fill("Edited " + marker);
    await button("Save changes").click();
    await row("Edited " + marker).waitFor();
    await check("Edits are persisted", (await history("collaborator")).items.at(-1).revision, 2);
    const file = p.locator('.im-tools input[type="file"]');
    await file.setInputFiles({ name: "empty.txt", mimeType: "text/plain", buffer: Buffer.from("") });
    await p.getByText(/non-empty file/).waitFor();
    await file.setInputFiles({ name: marker + " 财务.txt", mimeType: "text/plain", buffer: Buffer.from(marker) });
    await button("Send").click();
    const link = p.locator(".im-download").last();
    await link.waitFor();
    const download = await p.request.get(await link.getAttribute("href").then((url) => origin + url));
    await check(
      "Attachment bytes round trip",
      [(await download.body()).toString(), download.headers()["content-disposition"].includes("attachment")],
      [marker, true],
    );
    await menu(row("财务.txt"), "Recall");
    await modal.getByRole("button", { name: "Recall", exact: true }).click();
    await p.locator(".im-recalled").waitFor();
    await check("Recalled attachments are no longer visible", await link.count(), 0);
    await box("Search conversations and messages").fill("Edited " + marker);
    await p.locator(".im-hit").first().click();
    await p.locator("[data-highlight=true]").waitFor();
    await check(
      "Search opens the exact position",
      await p.locator("[data-highlight=true]").getAttribute("data-seq"),
      "4",
    );
    await check("Picking a message restores the chat list", await box("Search conversations and messages").inputValue(), "");
    await button("Chat options").click();
    await role("menuitem", "Pin chat").click();
    await p.locator(".im-room-link[aria-current] [aria-label=Pinned]").waitFor();
    await button("Chat options").click();
    await role("menuitem", "Mute").click();
    await p.locator(".im-room-link[aria-current] [aria-label=Muted]").waitFor();
    await p.locator(".im-header h2 button").click();
    const settings = role("complementary", "Group settings");
    await settings.waitFor();
    await check("Group title opens member search", await box("Search members").isVisible(), true);
    await check("The owner can add members", await button("Add members").isVisible(), true);
    await check("The owner can remove members", await button("Remove members").isVisible(), true);
    await button("Edit group name").click();
    await box("Group name").fill(name + " update");
    await button("Save group name").click();
    await role("heading", name + " update").waitFor();
    await check(
      "Member change does not reset preferences",
      (await get("/api/messages")).rooms.find((r) => r.id === id).pinned,
      true,
    );
    await ctx.screenshot("Group replies, edit, recall and search");
    await p.reload();
    await p.getByRole("log").waitFor();
    await check("Edited text survives reload", await row("Edited " + marker).isVisible(), true);
    const state = await chat();
    await check(
      "Agent reads the active room and quoted text",
      [state.state.room.id, state.state.items[2].reply.body],
      [id, reply],
    );
    const noSession = await chat({ action: "send", body: "No active thread" }, false);
    await check("Replayed page request cannot forge a session", noSession.ok, false);
    await box("Message input").fill("Post in this synthetic group.");
    await box("Message input").press("Enter");
    await p.waitForFunction(
      (thread) => new URLSearchParams(location.hash.slice(1)).get("thread") === thread,
      bridge.thread,
    );
    await box("Message").fill("My private draft");
    await chat({ action: "send", body: "Do not replace the draft" }, false);
    await check(
      "An assisted reply cannot overwrite the user's pending draft",
      await box("Message").inputValue(),
      "My private draft",
    );
    await box("Message").fill("");
    const written = await chat({ action: "send", body: "Assistant " + marker, replyTo: original.id });
    const delegated = await chat({ action: "send", body: "Delegated " + marker, identity: "self" });
    bridge.finish();
    await row("Delegated " + marker).waitFor();
    const saved = (await history()).items.slice(-2),
      others = (await history("collaborator")).items.slice(-2);
    await check(
      "Page sends use the actual provider and active thread",
      saved.map((m) => [m.agent, m.threadId, m.identity, m.reply?.id ?? null]),
      [
        ["codex", bridge.thread, "agent", original.id],
        ["codex", bridge.thread, "self", null],
      ],
    );
    await check(
      "Action results refer to persisted messages",
      [written.result.id, delegated.result.id],
      saved.map((m) => m.id),
    );
    await check(
      "Peers cannot recover the thread locator",
      others.map((m) => m.threadId),
      [null, null],
    );
    const target = new URL(
      await row("Assistant " + marker)
        .locator("a.im-session")
        .getAttribute("href"),
      origin,
    );
    await check(
      "Session link locates the room, position, provider and native thread",
      [
        target.pathname,
        target.searchParams.get("at"),
        new URLSearchParams(target.hash.slice(1)).get("agent"),
        new URLSearchParams(target.hash.slice(1)).get("thread"),
      ],
      ["/messages/" + id, String(written.result.seq), "codex", bridge.thread],
    );
    await ctx.screenshot("Assisted messages retain different author presentations");
    await button("Close assistant").click();
    await p.setViewportSize({ width: 390, height: 844 });
    await check("Group timeline fits phone width", await fits(), true);
    await ctx.screenshot("Group conversation on mobile");
    await role("link", "Back to chats").click();
    await button("New group").waitFor();
    await check("No redundant tabs in the mobile inbox", await p.locator(".im-sidebar [role=tab]").count(), 0);
    await check("Mobile inbox fits", await fits(), true);
    await p.setViewportSize({ width: 1360, height: 870 });
    const search = await inbox({ q: marker });
    await check(
      "Assistant can search across the same visible inbox",
      [search.state.rooms[0].id, search.state.matches.some((hit) => hit.id === written.result.id)],
      [id, true],
    );
    await check("No unhandled browser errors", errors, []);
  } finally {
    cleanRooms();
  }
}
