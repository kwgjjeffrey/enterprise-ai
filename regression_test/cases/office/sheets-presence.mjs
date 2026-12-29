import { randomUUID } from "node:crypto";
import { officeBridge, officeFixture } from "../../support/office-fixtures.mjs";
export const USECASE = {
  name: "Follow another spreadsheet editor without exposing drafts or changing workbook revisions",
  description:
    "Use a private two-tab workbook and isolated accounts to exercise presence authorization, two tabs of one editor, expiry, active ranges, keyboard navigation, desktop and narrow layouts, Agent state, hidden draft protection, downgrade and cleanup.",
};
export const META = {
  "id": "ats.office.sheets.presence",
  "module": "office/sheets",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "locks": [],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/sheets",
    "server/src/sheets",
    "server/migrations/0043_sheet_presence.sql",
    "frontend/src/lib/office-events.ts",
    "semantic-assets/recruitment/sheets/workbook.yaml",
    "semantic-assets/recruitment/api/sheets/presence.yaml"
  ],
  "statusReason": "Reviewed Run 20261224T165646Z-58d003ca round 20261224T165853Z-b369d2b9 and Run 20261224T170659Z-4ab656f8. Verified all 16 assertions, user and Agent drafts, membership changes, keyboard follow, expiry and both screenshots. Scoped cleanup checks found zero cursors or workbooks."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const p = ctx.page,
    { api, sql, key, marker, get, origin } = officeFixture(ctx);
  const bridge = await officeBridge(p, origin);
  const mutationId = randomUUID(),
    clientId = randomUUID(),
    another = randomUUID();
  const errors = [];
  const received = [];
  p.on("pageerror", (err) => errors.push(err.message));
  p.on("websocket", (socket) => {
    if (!socket.url().includes("/api/events")) return;
    socket.on("framereceived", ({ payload }) => {
      const data = JSON.parse(payload);
      if (data.topic === "sheet-presence") received.push(data);
    });
  });
  const button = (name) => p.getByRole("button", { name, exact: true });
  const cell = (addr) => p.locator('[data-sheet-cell="' + addr + '"]');
  const active = button("Active editors");
  const bar = p.locator("#sheet-formula-bar");
  const pointer = p.locator(".sheet-peer-range");
  try {
    const created = await api("POST", "/api/sheets", {
      title: "Pointers " + marker,
      mutationId,
      tabs: [
        { name: "Data", cells: [{ address: "A1", input: "12" }] },
        { name: "Report", cells: [{ address: "B2", input: "=Data!A1*10" }] },
      ],
    });
    if (!/^[a-f0-9-]{36}$/.test(created.id)) throw Error("Unexpected workbook ID");
    const path = "/api/sheets/" + created.id;
    const [data, report] = (await get(path)).tabs;
    const presence = (patch, role = "collaborator", status = 200) =>
      api(
        "PUT",
        path + "/presence",
        { clientId, tabId: data.id, range: "b2:c3", action: "move", ...patch },
        role,
        status,
      );
    const access = async (role) =>
      api("PUT", path + "/access", {
        expectedRevision: (await get(path)).revision,
        userId: key("collaborator"),
        role,
        mutationId: randomUUID(),
      });
    const count = () =>
      Number(sql("SELECT count(*) FROM sheet_presence WHERE workbook_id='" + created.id + "'"));
    await presence({}, null, 401);
    await presence({}, "unrelated", 404);
    await access("viewer");
    await presence({}, "collaborator", 403);
    await ctx.assert("No cursor accepted for a non-editor", count(), 0);
    const shared = await access("editor");
    await presence({ tabId: randomUUID() }, "collaborator", 409);
    await presence({ range: "A1:AZ9000" }, "collaborator", 400);
    await presence({ userId: key("owner") }, "collaborator", 422);
    await ctx.assert("Invalid selection or caller-supplied identity cannot create presence", count(), 0);
    await presence({});
    await presence({ clientId: another, range: "A9" });
    await presence({ action: "refresh" });
    await presence({ action: "leave" });
    const peer = await presence({}, "owner");
    await ctx.assert(
      "An obsolete tab cannot move or withdraw the active client's selection",
      [count(), peer.revision, peer.participants.map((x) => [x.userId, x.range])],
      [2, shared.revision, [[key("collaborator"), "A9"]]],
    );
    await ctx.assert(
      "The public projection has no client key or unsaved inputs",
      Object.keys(peer.participants[0]).sort(),
      ["name", "range", "tabId", "userId"],
    );
    sql(
      "UPDATE sheet_presence SET seen_at=now()-interval '35 seconds' WHERE workbook_id='" + created.id + "'",
    );
    const expired = await presence({ action: "refresh" }, "owner");
    await ctx.assert(
      "Expired cursors disappear without a close event",
      [expired.participants, count()],
      [[], 1],
    );
    await presence({ action: "leave" }, "owner");
    await p.setViewportSize({ width: 1420, height: 900 });
    const posted = p.waitForResponse(
      (r) => r.url().endsWith(path + "/presence") && r.request().method() === "PUT",
    );
    await p.goto(origin + "/sheets/" + created.id);
    await cell("A1").waitFor();
    await ctx.assert("Live editor publishes its actual selection", (await posted).status(), 200);
    await presence({});
    await cell("C3").locator(".sheet-peer-range").waitFor();
    await ctx.assert("A remote rectangle marks exactly the four visible cells", await pointer.count(), 4);
    await ctx.assert(
      "The event stream only carries a workbook invalidation",
      received.find((x) => x.id === created.id),
      { topic: "sheet-presence", id: created.id },
    );
    const state = (await bridge.invoke("recruitment/sheets/workbook", "/sheets/:id")).state;
    await ctx.assert(
      "The live Agent observes exactly the other editor, sheet and canonical range",
      state.participants.map((x) => [x.userId, x.tabId, x.range]),
      [[key("collaborator"), data.id, "B2:C3"]],
    );
    await button("Close assistant").click();
    await active.click();
    const item = p.getByRole("menuitem").filter({ hasText: "B2:C3" });
    await item.waitFor();
    await ctx.screenshot("Collaborator is on a four-cell range");
    await p.keyboard.press("Escape");
    await active.and(p.locator(":focus")).waitFor();
    await cell("A1").click();
    await bar.fill("Unsaved " + marker);
    await presence({ tabId: report.id, range: "B2" });
    await pointer.first().waitFor({ state: "detached" });
    await ctx.assert(
      "A moving peer cannot submit or replace a human formula draft",
      [await bar.inputValue(), (await get(path)).revision],
      ["Unsaved " + marker, shared.revision],
    );
    // Leaving a focused cell normally commits it. Cancel that edit and use
    // an unsubmitted Page draft to check navigation without a blur commit.
    await bar.press("Escape");
    await bridge.invoke("recruitment/sheets/workbook", "/sheets/:id", {
      id: created.id,
      range: "A1",
      input: "Unsaved " + marker,
    });
    await active.click();
    const follow = p.getByRole("menuitem").filter({ hasText: "Report" });
    await follow.waitFor();
    await ctx.assert(
      "Following is disabled while the formula bar holds a draft",
      [await follow.getAttribute("aria-disabled"), await bar.inputValue(), (await get(path)).revision],
      ["true", "Unsaved " + marker, shared.revision],
    );
    await p.keyboard.press("Escape");
    await bar.focus();
    await bar.press("Escape");
    await active.click();
    await follow.focus();
    await p.keyboard.press("Enter");
    await cell("B2").filter({ hasText: /^120$/ }).waitFor();
    await cell("B2").locator(".sheet-peer-range").waitFor();
    await ctx.assert(
      "Keyboard follow navigates to the exact cell without a save",
      [await bar.inputValue(), (await get(path)).revision],
      ["=Data!A1*10", shared.revision],
    );
    await p.setViewportSize({ width: 390, height: 844 });
    await active.click();
    await follow.waitFor();
    await ctx.assert(
      "Editor menu and grid fit a phone",
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
    await ctx.screenshot("Narrow workbook and active editor");
    await p.keyboard.press("Escape");
    await presence({ action: "leave" });
    await active.waitFor({ state: "detached" });
    await ctx.assert("A clean leave removes the editor's position", await pointer.count(), 0);
    await presence({ tabId: report.id, range: "C3" });
    await active.waitFor();
    await access("viewer");
    await active.waitFor({ state: "detached" });
    await presence({}, "collaborator", 403);
    await ctx.assert("Downgrade removes the cursor and disables future heartbeats", await pointer.count(), 0);
    await ctx.assert("No uncaught page errors", errors, []);
  } catch (error) {
    await ctx.screenshot("Workbook state before cleanup");
    throw error;
  } finally {
    sql(
      "DELETE FROM sheet_workbooks WHERE owner_id='" +
        key("owner") +
        "' AND created_by_mutation='" +
        mutationId +
        "'",
    );
  }
}
