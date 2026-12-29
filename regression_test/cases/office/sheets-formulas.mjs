import { officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Compose formulas from suggested functions, clicks and ranges",
  description:
    "In an isolated Team budget workbook, type in-cell and in the formula bar. Use Tab and the full function catalog, reference two cells, drag a range and enter an absolute reference. Verify live values, cancellation and exactly one write per committed formula, including reload. Delete by creation receipt.",
};
export const META = {
  "id": "ats.office.sheets.formulas",
  "module": "office/sheets",
  "surface": "gui",
  "priority": "critical",
  "origin": "bug",
  "status": "active",
  "statusReason": "Reviewed Run 20261225T002917Z-ecc20c7e Round 7, 23 assertions, observations and cleanup. Checked Two picked references stay local until Enter, References are highlighted, Calculated value at D9.",
  "effects": "isolated-write",
  "locks": [],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/sheets",
    "frontend/scripts/sheet-functions.mjs",
    "frontend/src/features/docs/Library.tsx"
  ]
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const p = ctx.page;
  const { origin, key, sql } = officeFixture(ctx);
  const base = origin + "/api/sheets";
  const cell = (address) => p.locator('[data-sheet-cell="' + address + '"]');
  const bar = p.locator("#sheet-formula-bar");
  const button = (name) => p.getByRole("button", { name, exact: true });
  const option = (name) => p.getByRole("option", { name, exact: true });
  const press = (key) => p.keyboard.press(key);
  const type = (value) => p.keyboard.type(value);
  const writes = [],
    errors = [];
  const check = (name, actual, expected) => ctx.assert(name, actual, expected);
  const output = async (address, value) => {
    await cell(address).filter({ hasText: value }).waitFor();
    await check("Calculated value at " + address, await cell(address).textContent(), value);
  };
  const draft = async (name, text, field, count) => {
    await check(
      name,
      [await bar.inputValue(), await p.evaluate(() => document.activeElement.id), writes.length],
      [text, field, count],
    );
  };
  let receipt;
  p.setDefaultTimeout(12000);
  p.on("request", (r) => {
    if (r.method() !== "POST") return;
    if (r.url() === base) receipt = r.postDataJSON().mutationId;
    if (r.url().startsWith(base + "/") && r.url().endsWith("/changes"))
      writes.push(r.postDataJSON().cells[0].input);
  });
  p.on("pageerror", (e) => errors.push(e.message));
  try {
    await p.setViewportSize({ width: 1440, height: 950 });
    await p.goto(origin + "/docs");
    await button("Team budget").click();
    await cell("C6").filter({ hasText: "$7,790.00" }).waitFor();
    await cell("D9").click();
    await type("=su");
    await option("SUM").waitFor();
    await ctx.screenshot("Keyboard suggestion and signature before the function is complete");
    await press("Tab");
    await cell("B2").click();
    await draft("Click keeps the in-cell edit open", "=SUM(B2", "edit-D9", 0);
    await type("+");
    await cell("C2").click();
    await p.locator(".sheet-preview-result").filter({ hasText: "$4,090.00" }).waitFor();
    await draft("Two picked references stay local until Enter", "=SUM(B2+C2", "edit-D9", 0);
    await check("References are highlighted", await p.locator("[data-reference]").count(), 2);
    await ctx.screenshot("Live preview and two highlighted references");
    await type(")");
    await press("Enter");
    await output("D9", "$4,090.00");
    await cell("F2").click();
    await bar.click();
    await type("=SUM(");
    const start = await cell("B2").boundingBox(),
      end = await cell("B5").boundingBox();
    await p.mouse.move(start.x + 25, start.y + 12);
    await p.mouse.down();
    await p.mouse.move(end.x + 30, end.y + 15, { steps: 16 });
    await p.mouse.up();
    await draft("Range drag never changes the formula target", "=SUM(B2:B5", "sheet-formula-bar", 1);
    await press("Enter");
    await output("F2", "$11,300.00");
    await cell("H9").click();
    await button("Insert function").click();
    await p.locator(".sheet-function-title").filter({ hasText: "493 functions" }).waitFor();
    await check("Every implemented function can be browsed", await p.getByRole("option").count(), 493);
    const search = p.getByLabel("Find a function");
    await search.fill("ZZZZ_UNKNOWN");
    await p.locator(".sheet-function-help").filter({ hasText: "No matching function" }).waitFor();
    await search.fill("aver");
    await option("AVERAGE").click();
    await cell("C2").click();
    await press("F4");
    await draft("Catalog insertion returns focus and supports F4", "=AVERAGE($C$2", "sheet-formula-bar", 2);
    await press("Enter");
    await output("H9", "$1,690.00");
    await cell("D10").click();
    await type("=SU");
    await option("SUM").click();
    await press("ArrowLeft");
    await press("Shift+ArrowDown");
    await draft("Arrow selection expands the range", "=SUM(C10:C11", "edit-D10", 3);
    await bar.click();
    await cell("B2").click();
    await draft(
      "Moving to the formula bar does not submit the grid editor",
      "=SUM(B2",
      "sheet-formula-bar",
      3,
    );
    await press("Escape");
    await cell("D11").click();
    await type("=MISSPELLED(");
    await p.locator(".sheet-formula-problem").filter({ hasText: "Unknown function MISSPELLED." }).waitFor();
    await ctx.screenshot("Unknown function is reported while editing");
    await press("Escape");
    await p.reload();
    await output("D9", "$4,090.00");
    await output("F2", "$11,300.00");
    await output("H9", "$1,690.00");
    await check("Only the three explicit commits were persisted", writes, [
      "=SUM(B2+C2)",
      "=SUM(B2:B5)",
      "=AVERAGE($C$2)",
    ]);
    await check(
      "Both cancelled drafts are blank",
      [await cell("D10").textContent(), await cell("D11").textContent()],
      ["", ""],
    );
    await cell("D10").click();
    await type("=");
    await cell("B2").dblclick();
    await draft("Fast repeated taps never open the source editor", "=B2", "edit-D10", 3);
    await press("Escape");
    await button("Add worksheet").click();
    await p.locator("#sheet-name").fill("Summary");
    await button("Add sheet").click();
    const tab = (name) => p.getByRole("tab", { name, exact: true });
    await tab("Summary").and(p.locator('[aria-selected="true"]')).waitFor();
    await cell("B2").click();
    await type("=SUM(");
    await tab("Team budget").click();
    await cell("B2").click();
    await type(",");
    await cell("C2").click();
    await draft(
      "Picking from a different worksheet retains the original target",
      "=SUM('Team budget'!B2,'Team budget'!C2",
      "sheet-formula-bar",
      3,
    );
    await ctx.screenshot("Two references on the source worksheet");
    await press("Enter");
    await tab("Summary").and(p.locator('[aria-selected="true"]')).waitFor();
    await output("B2", "$4,090.00");
    await p.locator('.sheet-save[data-state="ok"]').waitFor();
    await p.reload();
    await tab("Summary").click();
    await output("B2", "$4,090.00");
    await check("One additional cross-sheet formula was committed", writes.slice(3), [
      "=SUM('Team budget'!B2,'Team budget'!C2)",
    ]);
    await check("No browser exceptions", errors, []);
  } finally {
    await p.keyboard.press("Escape").catch(() => {});
    await p.keyboard.press("Escape").catch(() => {});
    if (receipt) {
      if (!/^[0-9a-f-]{36}$/.test(receipt) || key("owner") !== "owner")
        throw Error("Unexpected workbook receipt.");
      const where = " FROM sheet_workbooks WHERE owner_id='owner' AND created_by_mutation='" + receipt + "'";
      await check(
        "Removed the case-owned workbook",
        sql("DELETE" + where + "; SELECT count(*)" + where),
        "0",
      );
    }
  }
}
