import { randomUUID } from "node:crypto";
import { officeBridge, officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Follow a shared range through a cold or failed calculation",
  description:
    "Open an owned workbook on a non-default tab, hold the formula engine offline, and check that copy and display cannot expose a raw pending formula. Retry, copy a safe deep link, open it on a narrow screen, read the actual selection through the Page bridge, and verify that malformed links never write.",
};
export const META = {
  id: "ats.office.sheets.links",
  module: "office/sheets",
  surface: "gui",
  priority: "normal",
  origin: "bug",
  status: "active",
  effects: "isolated-write",
  locks: [],
  cost: "normal",
  requires: [],
  affectedPaths: ["frontend/src/features/sheets", "semantic-assets/recruitment/sheets/workbook.yaml"],
  statusReason:
    "Reviewed Run 20261224T162537Z-f8f41664 and round 20261224T162718Z-aacc3ab3. Nine assertions, narrow screenshot, held and interrupted WASM fetch, user-authorized API reads, matching Agent selection, invalid link safety and owned cleanup checked.",
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const p = ctx.page;
  const { api, get, sql, origin, key, marker } = officeFixture(ctx);
  const bridge = await officeBridge(p, origin);
  const mutationId = randomUUID();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const button = (name) => p.getByRole("button", { name, exact: true });
  const cell = p.locator('[data-sheet-cell="D840"]');
  const range = p.getByRole("textbox", { name: "Cell or range", exact: true });
  const formula = p.locator("#sheet-formula-bar");
  const pattern = "**/*.wasm";
  let interrupt;
  const blocked = new Promise((resolve) => {
    interrupt = resolve;
  });
  // This tab alone owns the captured copy. Do not mutate the system clipboard.
  await p.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        async writeText(text) {
          window.workbookClipboard = text;
        },
      },
    });
  });
  try {
    const { id } = await api("POST", "/api/sheets", {
      mutationId,
      title: marker + " Links",
      tabs: [
        { name: "Source", cells: [{ address: "B3", input: "8" }] },
        { name: "Report", cells: [{ address: "D840", input: "=Source!B3*5" }] },
      ],
    });
    const path = "/api/sheets/" + id;
    const initial = await get(path);
    const tabId = initial.tabs[1].id;
    const href = origin + "/sheets/" + id + "?tabId=" + tabId + "&range=D840%3AE841";
    await p.setViewportSize({ width: 1400, height: 880 });
    await p.context().route(
      pattern,
      async (route) => {
        await blocked;
        await route.abort("connectionreset");
      },
      { times: 1 },
    );
    await p.goto(href + "&input=ignored&action=clear#private", { waitUntil: "domcontentloaded" });
    await cell.and(p.locator('[aria-busy="true"]')).waitFor();
    await ctx.assert(
      "A slow formula shows a placeholder while the formula bar retains input",
      [await range.inputValue(), await cell.textContent(), await formula.inputValue()],
      ["D840:E841", "…", "=Source!B3*5"],
    );
    const clipboard = await cell.evaluate((el) => {
      const clipboardData = new DataTransfer();
      el.dispatchEvent(new ClipboardEvent("copy", { clipboardData, bubbles: true, cancelable: true }));
      return clipboardData.types;
    });
    await ctx.assert("A pending formula cannot be copied as a result", clipboard, []);
    interrupt();
    await button("Retry").waitFor();
    await ctx.assert("A failed calculation is explicitly unavailable", await cell.textContent(), "—");
    const failed = await bridge.invoke("recruitment/sheets/workbook", "/sheets/:id");
    const first = failed.state.cells[0];
    await ctx.assert(
      "The Agent receives the input and the load error, with no inferred formula result",
      [first.input, first.type, first.display, Boolean(failed.state.calculationError)],
      ["=Source!B3*5", "pending", "", true],
    );
    await button("Close assistant").click();
    await button("Retry").click();
    await cell.filter({ hasText: /^40$/ }).waitFor();
    await button("Copy workbook link").click();
    await p.waitForFunction(() => Boolean(window.workbookClipboard));
    const link = await p.evaluate(() => window.workbookClipboard);
    await ctx.assert("Only the record ID, tab ID and range are shared", link, href);
    await p.setViewportSize({ width: 390, height: 844 });
    await p.goto(link);
    await cell.filter({ hasText: /^40$/ }).waitFor();
    const state = await bridge.invoke("recruitment/sheets/workbook", "/sheets/:id");
    await button("Close assistant").click();
    await ctx.assert(
      "The Agent and the user have the same linked selection after navigation",
      [
        state.state.values.tabId,
        state.state.values.range,
        state.state.cells.length,
        state.state.cells[0].display,
        await range.inputValue(),
      ],
      [tabId, "D840:E841", 4, "40", "D840:E841"],
    );
    await ctx.assert(
      "The linked cell is visible on a narrow screen",
      await cell.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.left >= 0 && r.right <= innerWidth && r.top > 0 && r.bottom <= innerHeight;
      }),
      true,
    );
    await ctx.screenshot("Open the linked range on a narrow screen");
    await p.goto(origin + "/sheets/" + id + "?tabId=removed&range=A1&action=clear");
    await p.getByText("The linked worksheet is no longer available.", { exact: true }).waitFor();
    await ctx.assert(
      "Invalid worksheet leaves the user in a valid selection",
      await range.inputValue(),
      "A1",
    );
    await p.goto(origin + "/sheets/" + id + "?range=A1:AMJ100000");
    await p.getByText("Select at most 10,000 cells at a time.", { exact: true }).waitFor();
    await ctx.assert("Links never submit changes", (await get(path)).revision, initial.revision);
    await ctx.assert("No uncaught browser errors", errors, []);
  } finally {
    interrupt();
    await p.context().unroute(pattern);
    sql(
      "DELETE FROM sheet_workbooks WHERE owner_id='" +
        key("owner") +
        "' AND created_by_mutation='" +
        mutationId +
        "'",
    );
  }
}
