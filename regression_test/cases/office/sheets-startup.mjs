import { randomUUID } from "node:crypto";
import { officeBridge, officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Keep spreadsheet writes safe during a slow first download",
  description:
    "Hold the actual WASM download beyond the job deadline, save a human edit, let an assistant request expire and release the download. Verify the human result, no late Agent commit, a fresh explicit save, reload and scoped cleanup.",
};
export const META = {
  "id": "ats.office.sheets.startup",
  "module": "office/sheets",
  "surface": "gui",
  "priority": "critical",
  "origin": "bug",
  "status": "active",
  "effects": "isolated-write",
  "locks": [
    "write:client-network"
  ],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/sheets",
    "frontend/src/lib/pages/use-binding.ts",
    "frontend/src/features/chat/page-bridge.ts"
  ],
  "statusReason": "Run 20261224T180311Z-9147d5f4 reproduced a late save. Repair round 20261224T180617Z-078ac48b verifies a real download held beyond the calculation budget, restored draft, human input 26 at revision 2 and one fresh authorized save at revision 3. Reviewed nine assertions, screenshot, reload and scoped zero remaining workbooks."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const p = ctx.page;
  const { key, api, get, sql, origin, marker } = officeFixture(ctx);
  const bridge = await officeBridge(p, origin);
  const asset = "recruitment/sheets/workbook", route = "/sheets/:id";
  const mutationId = randomUUID();
  const pattern = "**/*.wasm";
  const errors = [];
  p.on("pageerror", (error) => errors.push(error.message));
  let resume, downloads = 0;
  const held = new Promise(resolve => { resume = resolve; });
  const cell = (address) => p.locator('[data-sheet-cell="' + address + '"]');
  const bar = p.locator("#sheet-formula-bar");
  try {
    const { id } = await api("POST", "/api/sheets", {
      mutationId,
      title: marker + " Startup",
      tabs: [{ name: "Data", cells: [{ address: "A1", input: "7" }, { address: "B1", input: "=A1*2" }] }],
    });
    const path = "/api/sheets/" + id;
    const base = (await get(path)).revision;
    await p.context().route(pattern, async (request) => {
      downloads++;
      await held;
      await request.continue();
    });
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.goto(origin + "/sheets/" + id, { waitUntil: "domcontentloaded" });
    const loading = p.getByText("Loading formulas…", { exact: true });
    await loading.waitFor();
    const started = Date.now();
    await cell("A1").click();
    await bar.fill("26");
    const response = p.waitForResponse(r => r.url().startsWith(origin + path) && r.request().method() === "POST");
    await bar.press("Enter");
    await ctx.assert("Cell input is independent of formula loading", (await response).ok(), true);
    await ctx.assert("Only the human edit was committed", (await get(path)).revision, base + 1);
    const previousDraft = await bar.inputValue();
    const expired = await bridge.invoke(asset, route, { id, action: "save", range: "A1", input: "99" }, false);
    await ctx.assert("The unfinished Agent action expires", expired.error.code, "PAGE_TIMEOUT");
    await ctx.assert("The expired request restores the prior formula bar", await bar.inputValue(), previousDraft);
    // Reproduce the former 15-second cold-start failure, not a speed target.
    await p.waitForTimeout(Math.max(0, 16_000 - (Date.now() - started)));
    await ctx.assert("Still fetching formulas without showing an incorrect result",
      [await loading.isVisible(), await cell("B1").textContent(), downloads], [true, "…", 1]);
    await ctx.screenshot("Cold engine with an acknowledged human edit and expired request");
    resume();
    await cell("B1").filter({ hasText: /^52$/ }).waitFor();
    const observed = await bridge.invoke(asset, route, { id, range: "A1" });
    await ctx.assert("A new read sees the saved input after startup", observed.state.cells[0].input, "26");
    await ctx.assert("The expired save never runs late", (await get(path)).revision, base + 1);
    await bridge.invoke(asset, route, { id, action: "save", range: "A1", input: "30" });
    await cell("B1").filter({ hasText: /^60$/ }).waitFor();
    await ctx.assert("A fresh request commits exactly once", (await get(path)).revision, base + 2);
    await p.reload();
    await cell("B1").filter({ hasText: /^60$/ }).waitFor();
    await ctx.assert("No uncaught browser errors", errors, []);
  } finally {
    resume();
    await p.context().unroute(pattern);
    sql("DELETE FROM sheet_workbooks WHERE owner_id='" + key("owner") + "' AND created_by_mutation='" + mutationId + "'");
  }
}
