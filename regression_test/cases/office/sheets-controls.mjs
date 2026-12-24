import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const USECASE = {
  name: "Check spreadsheet menus, read-only access, promotion and revocation",
  description:
    "A second account shares its own test workbook with the signed-in browser. Verify viewer restrictions, live promotion to editor, worksheet and format menus, invalid input handling, saved formatting after reload, demotion, revocation, a missing link and empty and invalid import states on a phone. Delete the disposable book.",
};
export const META = {
  id: "ats.office.sheets.controls",
  module: "office/sheets",
  surface: "gui",
  priority: "normal",
  origin: "acceptance-gap",
  status: "active",
  effects: "isolated-write",
  locks: [],
  cost: "normal",
  affectedPaths: [
    "frontend/src/features/sheets",
    "frontend/src/components/omni",
    "frontend/src/components/ui/dialog.jsx",
    "frontend/src/components/ui/dropdown-menu.tsx",
    "frontend/src/lib/office-events.ts",
    "server/src/sheets",
  ],
  statusReason:
    "Reviewed Run 20261224T143916Z-b7754372 Round 20261224T144129Z-ad30d8c1. The owner's live role changes affect the signed-in user. Verified saved styles, cleared cells after revocation, keyboard menu operation, invalid input feedback and scoped cleanup. All 14 checks match screenshots and state.",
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
    marker = mutationId.slice(0, 12),
    title = "Shared forecast " + marker;
  const base = origin + "/api/sheets",
    peer = people.collaborator;
  p.setDefaultTimeout(12_000);
  const role = (role, name) => p.getByRole(role, { name, exact: true });
  const button = (name) => role("button", name),
    menu = (name) => role("menuitem", name);
  const open = async (name, choice) => {
    await button(name).click();
    await menu(choice).click();
  };
  const cell = (address) => p.locator('[data-sheet-cell="' + address + '"]');
  const exact = (text) => p.getByText(text, { exact: true });
  const api = async (method, path, body) => {
    const r = await fetch(base + path, {
      method,
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        Cookie: "ats-session=" + peer.session,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) throw Error("Fixture " + method + " failed with " + r.status());
    return r.json();
  };
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  try {
    const book = await api("POST", "", {
      title,
      mutationId,
      tabs: [
        {
          name: "Sales",
          cells: [
            { address: "A1", input: "Q1" },
            { address: "A2", input: "5" },
            { address: "A3", input: "9" },
          ],
        },
      ],
    });
    const path = "/" + book.id,
      snapshot = () => api("GET", path);
    const access = async (role) =>
      api("PUT", path + "/access", {
        expectedRevision: (await snapshot()).revision,
        userId: people.owner.id,
        role,
        mutationId: randomUUID(),
      });
    const submit = async (command, type = "changes", status = 200) => {
      const [response] = await Promise.all([
        p.waitForResponse((r) => r.request().method() === "POST" && r.url() === base + path + "/" + type),
        command(),
      ]);
      if (response.status() !== status)
        throw Error("Expected " + status + " for " + type + ", got " + response.status());
    };
    const structure = (label, status) => submit(() => button(label).click(), "structure", status);
    const edit = (label) => submit(() => button(label).click());
    await access("viewer");
    await p.setViewportSize({ width: 1400, height: 920 });
    await p.goto(origin + "/sheets?scope=shared&search=" + marker);
    await exact(title).click();
    await exact("View only").waitFor();
    await cell("A1").filter({ hasText: "Q1" }).waitFor();
    await ctx.assert(
      "Viewer mode disables write controls",
      await Promise.all([
        button("Add worksheet").isDisabled(),
        button("Bold").isDisabled(),
        p.locator("#sheet-formula-bar").isDisabled(),
        button("Share").count(),
      ]),
      [true, true, true, 0],
    );
    await ctx.screenshot("Shared view-only workbook");
    await access("editor");
    await button("Add worksheet").and(p.locator(":enabled")).waitFor();
    await ctx.assert("Editors cannot manage sharing", await button("Share").count(), 0);
    await button("Workbook menu").click();
    await menu("Download XLSX").waitFor();
    await ctx.assert("Editors cannot trash a shared workbook", await menu("Move to trash").count(), 0);
    await p.keyboard.press("Escape");
    await button("Workbook menu").and(p.locator(":focus")).waitFor();
    await open("Workbook menu", "Rename spreadsheet");
    const name = p.locator("#sheet-name");
    await name.fill("Q1 forecast " + marker);
    await structure("Rename");
    await button("Rename Q1 forecast " + marker).waitFor();
    await button("Worksheet menu").click();
    await ctx.assert(
      "Deleting the last tab is disabled",
      await menu("Delete worksheet").evaluate((el) => el.getAttribute("aria-disabled")),
      "true",
    );
    await p.keyboard.press("Escape");
    await button("Worksheet menu").and(p.locator(":focus")).waitFor();
    await open("Worksheet menu", "Rename worksheet");
    await name.fill("Sales/Invalid");
    await structure("Rename", 400);
    await p.getByRole("dialog").getByRole("alert").waitFor();
    await ctx.screenshot("Invalid worksheet name");
    await name.fill("First quarter");
    await structure("Rename");
    await role("tab", "First quarter").waitFor();
    await button("Add worksheet").click();
    await name.fill("");
    await ctx.assert("An empty name disables sheet creation", await button("Add sheet").isDisabled(), true);
    await name.fill("Temporary");
    await structure("Add sheet");
    await role("tab", "Temporary").and(p.locator('[aria-selected="true"]')).waitFor();
    await open("Worksheet menu", "Delete worksheet");
    await structure("Delete worksheet");
    await role("tab", "First quarter").and(p.locator('[aria-selected="true"]')).waitFor();
    await cell("A4").click();
    await edit("AutoSum");
    await cell("A4").filter({ hasText: "14" }).waitFor();
    await button("Number format").click();
    await menu("Two decimals").waitFor();
    await p.keyboard.press("Escape");
    await button("Number format").and(p.locator(":focus")).waitFor();
    await button("Number format").click();
    await menu("Automatic").waitFor();
    await menu("Two decimals").focus();
    await submit(() => p.keyboard.press("Enter"));
    await cell("A4").filter({ hasText: "14.00" }).waitFor();
    await button("Text and fill colors").click();
    await menu("Fill · Mint").waitFor();
    await ctx.screenshot("Color, fill and format choices");
    await submit(() => menu("Fill · Mint").click());
    await submit(() => open("Text and fill colors", "Text · Blue"));
    for (const label of ["Bold", "Italic", "Underline", "Strikethrough", "Center"]) await edit(label);
    await button("Freeze first column").click();
    await ctx.assert(
      "Frozen column option is selected",
      await button("Freeze first column").getAttribute("aria-pressed"),
      "true",
    );
    const saved = await snapshot();
    const sum = saved.cells.find((c) => c.address === "A4");
    await ctx.assert(
      "Workbook and worksheet changes are durable",
      [saved.title, saved.tabs.map((t) => t.name)],
      ["Q1 forecast " + marker, ["First quarter"]],
    );
    await ctx.assert(
      "Formula, number and text formatting use the same saved cell",
      [
        sum.input,
        sum.style.format,
        sum.style.align,
        sum.style.color,
        sum.style.fill,
        sum.style.bold,
        sum.style.italic,
        sum.style.underline,
        sum.style.strike,
      ],
      ["=SUM(A2:A3)", "decimal", "center", "#225AC2", "#D6F4E4", true, true, true, true],
    );
    await p.reload();
    await cell("A4").filter({ hasText: "14.00" }).waitFor();
    await cell("A4").click();
    await ctx.assert(
      "Reload preserves the visible value and style",
      [
        await cell("A4").textContent(),
        await button("Bold").getAttribute("aria-pressed"),
        await button("Center").getAttribute("aria-pressed"),
      ],
      ["14.00", "true", "true"],
    );
    await edit("Clear formatting");
    await cell("A4").filter({ hasText: /^14$/ }).waitFor();
    await ctx.assert(
      "Clearing formatting leaves the formula",
      (await snapshot()).cells.find((c) => c.address === "A4").input,
      "=SUM(A2:A3)",
    );
    const [csv] = await Promise.all([p.waitForEvent("download"), open("Workbook menu", "Download sheet as CSV")]);
    await ctx.assert(
      "CSV contains the visible values",
      readFileSync(await csv.path(), "utf8")
        .replace(/^\uFEFF/, "")
        .split("\r\n"),
      ["Q1", "5", "9", "14"],
    );
    await access("viewer");
    await exact("View only").waitFor();
    await access("remove");
    await p.getByRole("alert").filter({ hasText: "Workbook not found" }).waitFor();
    await ctx.assert("Revocation clears visible data", await p.locator("[data-sheet-cell]").count(), 0);
    await p.goto(origin + "/sheets/wrong-link");
    await p.getByRole("alert").filter({ hasText: "Invalid spreadsheet link" }).waitFor();
    await role("link", "All spreadsheets").click();
    await p.setViewportSize({ width: 390, height: 844 });
    await button("Import").click();
    const importer = p.getByRole("dialog").getByRole("button", { name: "Import" });
    await ctx.assert("Import requires a file", await importer.isDisabled(), true);
    await p
      .locator('input[type="file"]')
      .setInputFiles({ name: "invalid.csv", mimeType: "text/csv", buffer: Buffer.from('"unfinished') });
    await importer.click();
    await p.getByRole("dialog").getByRole("alert").filter({ hasText: "closing quote" }).waitFor();
    await ctx.screenshot("Phone import error");
    await p.keyboard.press("Escape");
    await button("Import").and(p.locator(":focus")).waitFor();
    await ctx.assert("No browser exceptions", errors, []);
  } catch (error) {
    await ctx.screenshot("Controls failure");
    if (errors.length) throw Error(error.message + " · " + errors.join(" · "));
    throw error;
  } finally {
    if (!/^[a-z0-9._-]+$/.test(peer.id)) throw Error("Invalid fixture peer.");
    execFileSync("psql", [
      databaseUrl,
      "-XAtq",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      "DELETE FROM sheet_workbooks WHERE owner_id='" + peer.id + "' AND created_by_mutation='" + mutationId + "'",
    ]);
  }
}
