import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { officeFixture } from "../../support/office-fixtures.mjs";
export const USECASE = {
  name: "Recover interrupted spreadsheet changes on this device",
  description:
    "Fail cell saves, ensure an active tab keeps its own draft and another account does not see it. After reloading, compare a concurrent edit, keep or discard explicitly, and verify that a formatting change never rolls back a new value.",
};
export const META = {
  id: "ats.office.sheets.recovery",
  module: "office/sheets",
  priority: "critical",
  surface: "gui",
  origin: "requirement",
  status: "active",
  statusReason: "Reviewed Run 20261224T154036Z-9367cdcb round 20261224T154734Z-cc128898. Nine assertions use real API writes and two accounts. Closed tabs reopen into an explicit review. Verified formatting-only recovery, durable discard, idempotent lost response and case-owned cleanup.",
  effects: "isolated-write",
  cost: "normal",
  locks: ["write:client-session"],
  requires: [],
  affectedPaths: [
    "frontend/src/features/sheets/store.ts",
    "frontend/src/features/sheets/journal.ts",
    "frontend/src/lib/office-journal.ts",
    "frontend/src/features/sheets/Dialogs.tsx",
  ],
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};
export async function run(ctx) {
  await ctx.page.setViewportSize({ width: 1440, height: 960 });
  let p = await ctx.newPage();
  const { api, get, sql, origin, key, marker } = officeFixture(ctx);
  const { people } = JSON.parse(readFileSync(join(ctx.parameters.fixtureDirectory, "bindings.json"), "utf8"));
  const session = async (role) =>
    ctx.page
      .context()
      .addCookies([
        { name: "ats-session", value: people[role].session, url: origin, httpOnly: true, sameSite: "Lax" },
      ]);
  const mutationId = randomUUID();
  const button = (name) => p.getByRole("button", { name, exact: true });
  const review = () => button("Review changes");
  const local = (page) => page.locator('[data-sheet-cell="A1"]');
  const fail = async (route) => route.abort("connectionreset");

  let other;
  try {
    const item = await api("POST", "/api/sheets", {
      title: "Recovery " + marker,
      mutationId,
      tabs: [{ name: "Data", cells: [{ address: "A1", input: "Saved" }] }],
    });
    const path = "/api/sheets/" + item.id,
      address = origin + "/sheets/" + item.id;
    const endpoint = path + "/changes";
    const tabId = (await get(path)).tabs[0].id;
    const peer = async (input) =>
      api(
        "POST",
        endpoint,
        {
          mutationId: randomUUID(),
          tabId,
          expectedRevision: (await get(path)).revision,
          cells: [{ address: "A1", input }],
        },
        "collaborator",
      );
    const value = async () => (await get(path)).cells.find((c) => c.address === "A1");
    await api("PUT", path + "/access", {
      userId: key("collaborator"),
      role: "editor",
      mutationId: randomUUID(),
      expectedRevision: item.revision,
    });
    await p.goto(address);
    const reopen = async (main = false) => {
      // Simulate the tab being killed without a beforeunload dialog.
      if (p !== ctx.page) await p.close({ runBeforeUnload: false });
      else await p.goto(origin + "/sheets");
      p = main ? ctx.page : await ctx.newPage();
      await p.goto(address);
    };
    const draft = async (input, interrupt = fail) => {
      await p.route(origin + endpoint, interrupt);
      await local(p).click();
      const formula = p.locator("#sheet-formula-bar");
      await formula.fill(input);
      await formula.press("Enter");
      await review().waitFor();
      await p.unroute(origin + endpoint, interrupt);
    };
    const show = async (text) => local(p).filter({ hasText: text }).waitFor();
    await show("Saved");
    await draft("My interrupted draft");
    await ctx.assert("Unacknowledged input has not reached the server", (await value()).input, "Saved");
    other = await ctx.newPage();
    await other.goto(address);
    await local(other).filter({ hasText: "Saved" }).waitFor();
    await ctx.assert(
      "A live writer is not mistaken for a crashed tab",
      await other.getByRole("button", { name: "Review changes" }).count(),
      0,
    );
    await other.close();
    other = undefined;
    await peer("Peer edit");
    await session("collaborator");
    await reopen();
    await show("Peer edit");
    await ctx.assert("Same device, different account does not see the draft", await review().count(), 0);
    await session("owner");
    await reopen(true);
    await show("Peer edit");
    await review().click();
    await button("Use saved version").waitFor();
    await ctx.assert(
      "Recovering never overwrites a concurrent save",
      await p.locator(".sheet-review code").allTextContents(),
      ["Peer edit", "My interrupted draft"],
    );
    await ctx.screenshot("Recovered changes require a choice");
    const commit = p.waitForResponse((r) => r.url() === origin + endpoint && r.status() === 200);
    await button("Keep my changes").click();
    await commit;
    await p.getByText("Saved", { exact: true }).first().waitFor();
    await show("My interrupted draft");
    await ctx.assert("Reviewed change is durable", (await value()).input, "My interrupted draft");
    await reopen();
    await show("My interrupted draft");
    await ctx.assert("An acknowledged batch is not recovered again", await review().count(), 0);
    await draft("Discard me");
    await reopen();
    await review().click();
    await button("Use saved version").click();
    await p.getByRole("dialog").waitFor({ state: "hidden" });
    await review().waitFor({ state: "hidden" });
    await reopen();
    await show("My interrupted draft");
    await ctx.assert("Discard persists across reload", await review().count(), 0);
    await p.route(origin + endpoint, fail);
    await local(p).click();
    await button("Bold").click();
    await review().waitFor();
    await p.unroute(origin + endpoint, fail);
    await peer("New number");
    await reopen();
    await show("New number");
    await review().click();
    await button("Keep my changes").waitFor();
    const change = p.waitForResponse((r) => r.url() === origin + endpoint && r.status() === 200);
    await button("Keep my changes").click();
    await change;
    const cell = await value();
    await ctx.assert(
      "Recovered formatting preserves a peer's newer value",
      [cell.input, cell.style.bold],
      ["New number", true],
    );
    await reopen();
    await show("New number");
    const version = (await get(path)).revision;
    let alreadySent = false;
    await draft("Saved but disconnected", async (route) => {
      if (!alreadySent) {
        alreadySent = true;
        await route.fetch();
      }
      await route.abort("connectionreset");
    });
    await reopen();
    await show("Saved but disconnected");
    await ctx.assert(
      "A lost acknowledgement with matching persisted values needs no replay",
      [(await get(path)).revision, await review().count()],
      [version + 1, 0],
    );
  } finally {
    if (other) await other.close();
    if (p !== ctx.page && !p.isClosed()) await p.close({ runBeforeUnload: false });
    await session("owner");
    sql(
      "DELETE FROM sheet_workbooks WHERE owner_id='" +
        key("owner") +
        "' AND created_by_mutation='" +
        mutationId +
        "'",
    );
  }
}
