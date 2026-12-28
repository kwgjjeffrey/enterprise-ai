import { applicationTrigger, openApplicationActions } from "../../support/application_menu.mjs";
export const USECASE = {
  name: "Archive reasons inside the tag input",
  description:
    "Archive owned application with presets and custom inline chips; verify empty validation, Enter, deduplication/removal, disabled save, Escape/focus, desktop/narrow and persistence, then cleanup.",
};
export const META = {
  id: "ats.recruiting.archive-tags.gui",
  module: "recruiting/application/archive-tags",
  surface: "gui",
  priority: "critical",
  origin: "bug",
  status: "active",
  effects: "isolated-write",
  locks: [],
  cost: "fast",
  affectedPaths: [
    "frontend/src/components/omni/field-controls.tsx",
    "frontend/src/components/schema-fields.tsx",
    "frontend/src/features/application/record.schema.ts",
    "frontend/src/features/application/ApplicationMenu.tsx",
  ],
  statusReason:
    "Reviewed 22 assertions in Run 20261224T151742Z-aba4270c, round 20261224T152701Z-577fd963. Opened Archive and Restore through the Application picker. Verified preset and inline tags, focus return, held submission, responsive reloading and cleanup.",
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};
export async function run(ctx) {
  const p = ctx.page,
    origin = ctx.resources.api.origin,
    args = [
      "--database-url",
      ctx.parameters.databaseUrl,
      "--api-origin",
      origin,
      "--fixture-directory",
      ctx.resources.fixtures.directory,
    ];
  async function command(op, data) {
    const r = await ctx.command(
      op,
      "python3",
      ["regression_test/support/fixture.py", op, ...(op === "fixture" ? ["archive-tags"] : []), ...args],
      data ? { input: JSON.stringify(data) } : {},
    );
    ctx.assert(op + " succeeded", r.code, 0);
    return JSON.parse(r.stdout);
  }
  let release;
  const f = await command("fixture"),
    path = "/api/applications/" + f.applicationId;
  async function state() {
    const r = await p.request.get(origin + path);
    ctx.assert("Application read succeeds", r.ok(), true);
    return r.json();
  }
  const trigger = applicationTrigger(p);
  async function archive() {
    await trigger.waitFor();
    await openApplicationActions(p);
    await p.getByRole("menuitem", { name: "Archive application", exact: true }).click();
  }
  async function archived() {
    await p.getByRole("dialog", { name: "Archive application", exact: true }).waitFor({ state: "hidden" });
    await trigger.waitFor();
    await openApplicationActions(p);
    const restore = p.getByRole("menuitem", { name: "Restore application", exact: true });
    await restore.waitFor();
    return restore;
  }
  async function submit() {
    const [r] = await Promise.all([
      p.waitForResponse((r) => new URL(r.url()).pathname === path + "/status" && r.request().method() === "PATCH"),
      p.getByRole("button", { name: "Archive application", exact: true }).click(),
    ]);
    ctx.assert("Archive write succeeds", r.status(), 200);
    await archived();
  }
  try {
    await p.setViewportSize({ width: 1360, height: 900 });
    await p.goto(origin + "/recruitment/applications/" + f.applicationId + "/talent/" + f.talentId);
    await archive();
    const dialog = p.getByRole("dialog", { name: "Archive application", exact: true }),
      input = dialog.getByRole("textbox", { name: "Custom archive reasons", exact: true }),
      shell = dialog.locator('[data-tags-input="inline"]');
    await input.waitFor();
    ctx.assert(
      "Duplicate Archive reasons label removed",
      await dialog
        .locator("label")
        .filter({ hasText: /^Archive reasons$/ })
        .count(),
      0,
    );
    ctx.assert("Add button removed", await dialog.getByRole("button", { name: /^Add / }).count(), 0);
    await p.getByRole("button", { name: "Archive application", exact: true }).click();
    await dialog
      .getByText("Archived applications need a reason; active applications have no archive reasons.", {
        exact: true,
      })
      .waitFor();
    await dialog.getByRole("checkbox", { name: "Not a fit", exact: true }).press("Space");
    await input.fill("  Later start  ");
    await input.press("Enter");
    ctx.assert("Enter adds without submitting", (await state()).status, "active");
    ctx.assert(
      "Selected preset and custom chip share input shell",
      await shell.getByRole("button", { name: /^Remove / }).count(),
      2,
    );
    await input.fill("Later start");
    await input.press("Enter");
    ctx.assert(
      "Duplicate custom tags ignored",
      await shell.getByRole("button", { name: "Remove Later start", exact: true }).count(),
      1,
    );
    await shell.getByRole("button", { name: "Remove Not a fit", exact: true }).click();
    ctx.assert(
      "Chip removal unchecks preset",
      await dialog.getByRole("checkbox", { name: "Not a fit", exact: true }).isChecked(),
      false,
    );
    ctx.assert("Removal returns input focus", await input.evaluate((el) => el === document.activeElement), true);
    await dialog.getByRole("checkbox", { name: "Offer declined", exact: true }).check();
    await ctx.screenshot("Archive tags and input share one border");
    await p.keyboard.press("Escape");
    await trigger.and(p.locator(":focus")).waitFor();
    ctx.assert(
      "Escape returns focus to Application",
      await trigger.evaluate((el) => el === document.activeElement),
      true,
    );
    await archive();
    await input.waitFor();
    while (await shell.getByRole("button", { name: /^Remove / }).count())
      await shell
        .getByRole("button", { name: /^Remove / })
        .first()
        .click();
    await dialog.getByRole("checkbox", { name: "Not a fit", exact: true }).check();
    await input.fill("Saved custom reason");
    await input.press("Enter");
    const gate = new Promise((resolve) => (release = resolve));
    await p.route("**" + path + "/status", async (route) => {
      await gate;
      await route.continue();
    });
    const response = p.waitForResponse((r) => new URL(r.url()).pathname === path + "/status");
    await p.getByRole("button", { name: "Archive application", exact: true }).click();
    await dialog.getByRole("button", { name: "Archive application", exact: true, disabled: true }).waitFor();
    ctx.assert("Inline input disabled during save", await input.isDisabled(), true);
    release();
    ctx.assert("Pending save succeeds", (await response).status(), 200);
    await p.unroute("**" + path + "/status");
    await archived();
    await p.reload();
    await archived();
    ctx.assert("Preset/custom canonical values persist", (await state()).archiveReasons, [
      "Not a fit",
      "Saved custom reason",
    ]);
    const responseRestore = p.waitForResponse(
      (r) => new URL(r.url()).pathname === path + "/status" && r.request().method() === "PATCH",
    );
    await p.getByRole("menuitem", { name: "Restore application", exact: true }).click();
    ctx.assert("Restore succeeded", (await responseRestore).status(), 200);
    await p.setViewportSize({ width: 390, height: 844 });
    await archive();
    await dialog.getByRole("checkbox", { name: "Candidate withdrew", exact: true }).check();
    await input.fill("Narrow custom reason with a long label");
    await input.press("Enter");
    await ctx.screenshot("Inline archive tags at 390px");
    ctx.assert(
      "Narrow dialog has no horizontal overflow",
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
    const bounds = await shell.boundingBox(),
      tag = await shell
        .getByRole("button", { name: "Remove Narrow custom reason with a long label", exact: true })
        .boundingBox(),
      entry = await input.boundingBox();
    ctx.assert(
      "Chips and input remain within shared border",
      tag.x >= bounds.x &&
        tag.x + tag.width <= bounds.x + bounds.width &&
        entry.x >= bounds.x &&
        entry.x + entry.width <= bounds.x + bounds.width,
      true,
    );
    await submit();
    await p.reload();
    await archived();
    ctx.assert("Narrow save persists", (await state()).archiveReasons, [
      "Candidate withdrew",
      "Narrow custom reason with a long label",
    ]);
    await p.goto(origin + "/recruitment/applications/" + f.applicationId + "/talent/" + f.talentId + "?tab=resume_evaluation");
    await p.getByRole("button", { name: "Add evaluation", exact: true }).click();
    await p.getByRole("textbox", { name: "Custom reasons", exact: true }).waitFor();
    ctx.assert(
      "Other multi-choice consumers retain their existing presentation",
      await p.locator("[data-tags-input=stacked]").count(),
      1,
    );
    await p.getByRole("textbox", { name: "Custom reasons", exact: true }).fill("Legacy field check");
    await p.getByRole("textbox", { name: "Custom reasons", exact: true }).press("Enter");
    await p.getByRole("button", { name: "Remove Legacy field check", exact: true }).waitFor();
  } finally {
    release?.();
    await p.unroute("**" + path + "/status");
    await command("cleanup", f);
  }
}
