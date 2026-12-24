import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const USECASE = {
  name: "Open and edit a workbook at its 100,000 cell limit",
  description:
    "Create 90,000 inputs and 10,000 independent formulas in an isolated database. Open the workbook, edit one input, verify a one-cell delta, reject overflow atomically, and jump to the bottom. Record runner durations for these operations without a hard timing threshold. Remove the generated workbook.",
};
export const META = {
  id: "ats.office.sheets.scale",
  module: "office/sheets",
  surface: "gui",
  priority: "extended",
  origin: "requirement",
  status: "active",
  effects: "isolated-write",
  locks: [],
  cost: "slow",
  affectedPaths: ["frontend/src/features/sheets", "server/src/sheets", "server/migrations/0039_sheets.sql"],
  statusReason:
    "Reviewed 20261224T143042Z-606e5733 round 20261224T143621Z-6060f9e6. The generated 100,000 cells were persisted and rendered in the real local browser. Verified the independent final formula, bounded DOM, one-cell delta, failed-batch rollback and zero generated workbooks left. Durations are runner observations.",
};
export const REQUIREMENTS = { api: { state: "ready" }, database: { state: "ready" }, fixtures: { state: "ready" } };

export async function run(ctx) {
  const p = ctx.page,
    { databaseUrl, fixtureDirectory, apiOrigin } = ctx.parameters;
  const { origin, people } = JSON.parse(readFileSync(join(fixtureDirectory, "bindings.json"), "utf8"));
  const db = new URL(databaseUrl);
  if (
    origin !== apiOrigin ||
    new URL(origin).hostname !== "127.0.0.1" ||
    db.hostname !== "127.0.0.1" ||
    !db.pathname.startsWith("/ats_domain_")
  )
    throw Error("Use an isolated local database and API.");
  const mutationId = randomUUID(),
    base = origin + "/api/sheets";
  const cells = [];
  for (let row = 1; row <= 10_000; row++) {
    for (let col = 1; col <= 9; col++)
      cells.push({ address: String.fromCharCode(64 + col) + row, input: String(col + row - 1) });
    cells.push({ address: "J" + row, input: "=SUM(A" + row + ":I" + row + ")" });
  }
  const headers = { Origin: origin };
  const data = { mutationId, title: "Sheets load " + mutationId, tabs: [{ name: "Totals", cells }] };
  const cell = (address) => p.locator('[data-sheet-cell="' + address + '"]');
  const total = (address, expected) =>
    cell(address)
      .filter({ hasText: new RegExp("^" + expected + "$") })
      .waitFor();
  const uiErrors = [];
  p.on("pageerror", (e) => uiErrors.push(e.message));
  try {
    await p.setViewportSize({ width: 1660, height: 940 });
    const created = await ctx.measure("Create and persist 100,000 cells", async () => {
      const r = await p.request.post(base, { data, headers });
      if (!r.ok()) throw Error("Creation failed with " + r.status() + " " + (await r.text()).slice(0, 180));
      return r.json();
    });
    const url = base + "/" + created.id;
    await ctx.measure("Navigate to 100,000 cells through first calculated total", async () => {
      await p.goto(origin + "/sheets/" + created.id);
      await total("J1", 45);
      await p.getByText("100,000 populated cells", { exact: true }).waitFor();
    });
    await ctx.assert("J1 shows the sum of A1 through I1", await cell("J1").textContent(), "45");
    const rendered = await p.locator("[data-sheet-cell]").count();
    await ctx.assert("Only visible cells and overscan mount", rendered > 10 && rendered < 1500, true);
    await cell("A1").click();
    const input = p.locator("#sheet-formula-bar");
    await input.fill("100");
    await ctx.measure("Submit one cell through saved response and recalculation", async () => {
      const [response] = await Promise.all([
        p.waitForResponse((r) => r.request().method() === "POST" && r.url() === url + "/changes"),
        input.press("Enter"),
      ]);
      if (!response.ok()) throw Error("Changing the first input failed.");
      await total("J1", 144);
    });
    const changes = await ctx.measure("Read changed cells since the opening snapshot", async () => {
      const r = await p.request.get(url + "?since=" + created.revision);
      return r.json();
    });
    await ctx.assert(
      "The delta contains only the changed input",
      [changes.full, changes.cellCount, changes.cells.map((c) => [c.address, c.input])],
      [false, 100000, [["A1", "100"]]],
    );
    const overflow = await p.request.post(url + "/changes", {
      headers,
      data: {
        tabId: created.tabId,
        expectedRevision: changes.revision,
        mutationId: randomUUID(),
        cells: [
          { address: "A1", input: "0" },
          { address: "Z1", input: "overflow" },
        ],
      },
    });
    await ctx.assert("An over-capacity write is rejected", overflow.status(), 400);
    const range = await (await p.request.get(url + "/range?tabId=" + created.tabId + "&range=A1:Z1")).json();
    await ctx.assert(
      "Over-capacity batch leaves the revision and A1 untouched",
      [range.revision, range.cells.length, range.cells[0].input],
      [changes.revision, 10, "100"],
    );
    const locator = p.getByRole("textbox", { name: "Cell or range", exact: true });
    await ctx.measure("Jump to the 10,000th computed row", async () => {
      await locator.fill("J10000");
      await locator.press("Enter");
      await total("J10000", 90036);
    });
    await ctx.assert(
      "Bottom row retains its own independent formula",
      await input.inputValue(),
      "=SUM(A10000:I10000)",
    );
    await ctx.screenshot("10,000th independently calculated row");
    await ctx.assert("No browser exceptions while calculating", uiErrors, []);
  } finally {
    if (!/^[a-z0-9._-]+$/.test(people.owner.id)) throw Error("Invalid fixture owner.");
    execFileSync("psql", [
      databaseUrl,
      "-XAtq",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      "DELETE FROM sheet_workbooks WHERE owner_id='" +
        people.owner.id +
        "' AND created_by_mutation='" +
        mutationId +
        "'",
    ]);
  }
}
