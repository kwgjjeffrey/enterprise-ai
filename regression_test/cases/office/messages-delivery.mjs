import { randomUUID } from "node:crypto";
import { officeBridge, officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Keep typing across a slow chat change and an interrupted send",
  description:
    "With two private fixture groups, hold the page check and then the first send. Enter two identical messages, switch rooms, send in the other room, return to the quoted draft, lose a send before commit and reload. Verify recovery, retry, search, the Agent view, cached switches and delivery to an inactive room.",
};
export const META = {
  "id": "ats.office.messages.delivery",
  "module": "office/messages",
  "surface": "gui",
  "priority": "critical",
  "origin": "bug",
  "status": "active",
  "effects": "isolated-write",
  "locks": [
    "write:office-unread"
  ],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/messages",
    "frontend/src/lib/pages/use-form.ts",
    "frontend/src/lib/page-transition.ts",
    "server/src/messages"
  ],
  "statusReason": "Reviewed isolated run 20261226T090203Z-57258bbd. All 26 assertions passed, including no reads on warm switches after receipts, one delta after an inactive delivery, fresh authorization on roster changes and preservation of unread chats. No fixture rooms remained."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const page = ctx.page;
  const { origin, marker, key, api, get, cleanRooms } = officeFixture(ctx);
  const bridge = await officeBridge(page, origin);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const field = (name) => page.getByRole("textbox", { name, exact: true });
  const composer = field("Message");
  const log = page.getByRole("log");
  const row = (body) => page.locator(".im-row").filter({ hasText: body });
  const room = (id) => page.locator('.im-sidebar a[href="/messages/' + id + '"]');
  const check = (name, actual, expected) => ctx.assert(name, actual, expected);
  const create = (suffix) =>
    api("POST", "/api/messages", {
      clientId: randomUUID(),
      name: marker + suffix,
      memberIds: [key("collaborator")],
      kind: "group",
    });
  const errors = [];
  const sent = [];
  let allow, deliver;
  const access = new Promise((resolve) => {
    allow = resolve;
  });
  const gate = new Promise((resolve) => {
    deliver = resolve;
  });
  const same = marker + " repeated";
  const other = marker + " independent";
  const fail = marker + " interrupted";
  const third = "草稿 " + marker;
  const defer = async (route) => {
    await access;
    await route.continue();
  };
  const slow = async (route) => {
    const payload = route.request().postDataJSON();
    sent.push(payload);
    if (sent.length === 1) await gate;
    if (payload.body === fail && sent.filter((item) => item.body === fail).length === 1)
      return route.abort("connectionreset");
    return route.continue();
  };
  page.on("pageerror", (e) => errors.push(e.message));
  const accessPath = "**/api/semantics/page-access?*";
  const searchPath = "**/api/messages/search?*";
  const failSearch = (route) => route.abort("connectionreset");
  let path;
  try {
    const a = (await create(" Product")).id;
    const b = (await create(" Design")).id;
    path = "/api/messages/" + a;
    const read = () => get(path, "collaborator");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(origin + "/messages?filter=all");
    await room(a).waitFor();
    await room(b).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Pin chat", exact: true }).click();
    await room(b).getByLabel("Pinned").waitFor();
    await check(
      "Pin a chat without opening or reading it",
      [new URL(page.url()).pathname, (await get("/api/messages")).rooms.find((item) => item.id === b).pinned],
      ["/messages", true],
    );
    await page.route(accessPath, defer);
    await page.route(origin + path + "/send", slow);
    await room(a).click();
    await composer.fill(same);
    await check(
      "Can draft while access is pending but cannot read or send",
      [await composer.inputValue(), await log.count(), await button("Send").isDisabled()],
      [same, 0, true],
    );
    await composer.press("Enter");
    await button("Cancel pending send").waitFor();
    await composer.press("Escape");
    await check("Escape cancels the pending intent without losing text", [sent.length, await composer.inputValue()], [0, same]);
    await composer.press("Enter");
    await button("Cancel pending send").waitFor();
    await check("Early Enter never sends before permission", sent.length, 0);
    allow();
    await log.waitFor();
    await page.unroute(accessPath, defer);
    await page.locator(".im-outgoing").first().waitFor();
    await check("Opening the room submits the early keystroke once", await composer.inputValue(), "");
    await composer.fill(same);
    await composer.press("Enter");
    await composer.fill(third);
    await check(
      "Two optimistic rows while the first request is held",
      [await page.locator(".im-outgoing").count(), await composer.inputValue(), (await read()).items.length],
      [2, third, 0],
    );
    await ctx.screenshot("Ordered optimistic sends and a third editable message");
    await room(b).click();
    await page.waitForURL("**/messages/" + b);
    await log.waitFor();
    await check(
      "Room A draft stays in the sidebar",
      [await composer.inputValue(), await room(a).getByText("Draft").isVisible()],
      ["", true],
    );
    await composer.fill(other);
    await composer.press("Enter");
    await row(other).waitFor();
    await check(
      "A slow post never locks another room",
      (await get("/api/messages/" + b)).items[0].body,
      other,
    );
    deliver();
    await room(a).click();
    await row(same).nth(1).waitFor();
    const pair = (await read()).items;
    await check(
      "Identical text has independent receipts, in order, with the next draft intact",
      [
        sent.length,
        new Set(sent.map((m) => m.clientId)).size,
        pair.map((m) => m.body),
        await composer.inputValue(),
      ],
      [2, 2, [same, same], third],
    );
    await composer.fill("");
    await row(same).first().locator(".im-bubble").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Reply", exact: true }).click();
    await composer.fill(third);
    await room(b).click();
    await page.waitForURL("**/messages/" + b);
    await room(a).click();
    await button("Cancel reply").waitFor();
    await check(
      "The original reply and draft return together",
      [
        await page
          .locator(".im-reference")
          .innerText()
          .then((text) => text.includes(same)),
        await composer.inputValue(),
      ],
      [true, third],
    );
    await composer.press("Escape");
    await composer.fill(fail);
    await composer.press("Enter");
    await button("Retry").waitFor();
    await composer.fill(third);
    page.once("dialog", (dialog) => {
      void dialog.accept().catch(() => {});
    });
    await page.reload();
    await button("Retry").waitFor();
    await check(
      "A reload restores, but never submits, unconfirmed text",
      [(await read()).items.length, await composer.inputValue()],
      [2, third],
    );
    await ctx.screenshot("Retry one failed message without losing the active draft");
    await button("Retry").click();
    await row(fail).waitFor();
    await check(
      "Retry reuses the send ID without duplicates",
      [
        sent[2].clientId === sent[3].clientId,
        (await read()).items.filter((m) => m.body === fail).length,
        await composer.inputValue(),
      ],
      [true, 1, third],
    );
    await composer.fill("");
    await composer.press("ArrowUp");
    await page.getByRole("dialog").waitFor();
    await check(
      "Up opens the latest editable message",
      await page.getByRole("dialog").getByRole("textbox").inputValue(),
      fail,
    );
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await composer.press("Control+f");
    await field("Find in chat").fill(marker);
    await page.locator(".im-find-chat .im-hit").nth(2).waitFor();
    const chat = () => bridge.invoke("recruitment/messages/conversation", "/messages/:id");
    const observed = (await chat()).state;
    await check(
      "In-chat search and the Agent see the same three results, never the other room",
      [
        observed.values.find,
        observed.matches.map((m) => m.roomId),
        await page.locator(".im-find-chat .im-hit").count(),
      ],
      [marker, [a, a, a], 3],
    );
    await field("Find in chat").press("Enter");
    await check(
      "Enter locates the newest hit",
      await page.locator("[data-highlight=true]").getAttribute("data-seq"),
      "3",
    );
    await field("Find in chat").press("Escape");
    await check(
      "Escape returns to typing",
      await composer.evaluate((el) => document.activeElement === el),
      true,
    );
    await page.route(searchPath, failSearch);
    await composer.press("Control+f");
    await field("Find in chat").fill("offline");
    await page.locator(".im-find-chat [role=alert]").waitFor();
    const unaffected = marker + " while search failed";
    await composer.fill(unaffected);
    await composer.press("Enter");
    await row(unaffected).waitFor();
    await check(
      "An independent search error cannot swallow a send",
      (await read()).items.at(-1).body,
      unaffected,
    );
    await page.unroute(searchPath, failSearch);
    await button("Close search").click();
    await composer.press("Control+k");
    const search = page.locator(".im-find input");
    await search.fill(marker + " Design");
    await search.press("ArrowDown");
    await check(
      "Keyboard search points at the intended room",
      await room(b).getAttribute("data-focused"),
      "true",
    );
    await search.press("Enter");
    await page.waitForURL("**/messages/" + b);
    await log.waitFor();
    await check(
      "Selecting the result goes directly to the composer",
      await composer.evaluate((el) => document.activeElement === el),
      true,
    );
    const visit = async (id, body) => {
      await room(id).click();
      await page.waitForURL("**/messages/" + id);
      await row(body).first().waitFor();
    };
    await visit(a, unaffected);
    await visit(b, other);
    const reads = [];
    const track = (request) => {
      if (request.method() !== "GET") return;
      const { pathname, searchParams } = new URL(request.url());
      if ([path, "/api/messages/" + b, "/api/messages", "/api/people", "/api/semantics/page-access"].includes(pathname)) {
        reads.push({ pathname, delta: searchParams.has("sinceRevision") });
      }
    };
    page.on("request", track);
    try {
      await visit(a, unaffected);
      await visit(b, other);
      await check("Warm switches need no further permission, inbox, contact or timeline reads", [...reads], []);
      const fresh = marker + " while away";
      await api("POST", path + "/send", { clientId: randomUUID(), identity: "self", body: fresh }, "collaborator");
      await room(a).getByText(fresh, { exact: false }).waitFor();
      reads.length = 0;
      const confirmedRead = page.waitForResponse(async (response) => {
        if (new URL(response.url()).pathname !== path || !response.ok()) return false;
        const window = await response.json();
        return window.members.some((m) => m.id === key("owner") && m.readSeq === window.lastSeq);
      });
      await visit(a, fresh);
      await check("An inactive room catches up from its own revision", reads.filter((r) => r.pathname === path),
        [{ pathname: path, delta: true }]);
      await check("The incoming message appears only once", await row(fresh).count(), 1);
      await confirmedRead;
      await room(a).locator(".im-count").waitFor({ state: "hidden" });
      await visit(b, other);
      reads.length = 0;
      await visit(a, fresh);
      await check("A confirmed read receipt preserves the original page authorization", [...reads], []);

      const updatedName = marker + " New roster";
      await api("PUT", path, {
        name: updatedName,
        memberIds: [key("collaborator"), key("evaluator")],
        expectedRevision: (await get(path)).membersRevision,
      });
      await page.getByRole("heading", { name: updatedName, exact: true }).locator("button:enabled").waitFor();
      await visit(b, other);
      reads.length = 0;
      await visit(a, fresh);
      await check("A changed roster requires new page access", reads.filter((r) => r.pathname === "/api/semantics/page-access").length, 1);

      const incoming = marker + " still unread";
      await api("POST", "/api/messages/" + b + "/send",
        { clientId: randomUUID(), identity: "self", body: incoming }, "collaborator");
      await page.goto(origin + "/messages");
      await page.waitForURL("**/messages/" + a);
      await row(fresh).waitFor();
      await check("Desktop resumes the latest read room without marking the newer one read",
        (await get("/api/messages")).rooms.find((item) => item.id === b).unread, 1);
    } finally {
      page.off("request", track);
    }
    await check("No uncaught errors", errors, []);
  } finally {
    allow();
    deliver();
    await page.unroute(accessPath, defer);
    await page.unroute(searchPath, failSearch);
    if (path) await page.unroute(origin + path + "/send", slow);
    cleanRooms();
  }
}
