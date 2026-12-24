import { docsFixture } from "../../../support/office-docs.mjs";

export const USECASE = {
  name: "Edit, share, disconnect and restore a Docs page",
  description:
    "Sign into an isolated account, create a document with the visible controls, edit text, apply marks, insert a table and comment on a selection. Share through the directory, observe a collaborator's change, interrupt a local save and recover it on reload. Inspect the narrow layout and restore version 1. Remove the case-owned document.",
};
export const META = {
  id: "ats.office.docs.gui",
  module: "office/docs",
  surface: "gui",
  priority: "critical",
  origin: "requirement",
  status: "active",
  effects: "isolated-write",
  locks: ["write:docs-client"],
  cost: "normal",
  requires: [],
  affectedPaths: [
    "frontend/src/features/docs",
    "frontend/src/lib/office-events.ts",
    "frontend/src/lib/office-draft.ts",
    "server/src/documents",
  ],
  statusReason:
    "Reviewed browser evidence for toolbar marks, table persistence, sharing, interrupted writes, IndexedDB reload, narrow layout, restore and fixture cleanup in run 20261224T141838Z-21d58d12.",
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const p = ctx.page;
  const { api, origin, title, key, cleanup } = docsFixture(ctx);
  const textbox = (name) => p.getByRole("textbox", { name, exact: true });
  const button = (name) => p.getByRole("button", { name, exact: true });
  const combo = (name) => p.getByRole("combobox", { name, exact: true });
  const editor = p.getByLabel("Document content");
  const saved = () => p.getByText("Saved", { exact: true }).waitFor({ timeout: 8000 });
  const dialog = p.getByRole("dialog");
  const exact = (text) => p.getByText(text, { exact: true });
  const firstBody = "Launch outline\nReview meeting";
  const interrupted = "**/api/docs/*/updates";
  try {
    await p.setViewportSize({ width: 1350, height: 900 });
    await p.goto(origin + "/docs");
    await textbox("Search documents").fill(key);
    await exact("No matching documents").waitFor();
    await button("New document").click();
    await textbox("Document title").fill("");
    await ctx.assert("Empty titles cannot be submitted", await button("Create document").isDisabled(), true);
    await combo("Template").press("ArrowDown");
    await p.getByRole("option", { name: "Meeting notes" }).waitFor();
    await p.waitForFunction(() => document.activeElement?.getAttribute("role") === "option");
    await p.keyboard.press("Escape");
    await p.getByRole("option", { name: "Meeting notes" }).waitFor({ state: "hidden" });
    await p.waitForFunction(() => document.activeElement?.getAttribute("role") === "combobox", undefined, {
      timeout: 2500,
    });
    await ctx.assert(
      "Escape returns focus to the template control",
      await combo("Template").evaluate((el) => el === document.activeElement),
      true,
    );
    await p.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await button("Blank document").click();
    await textbox("Document title").fill(title);
    await textbox("Text").fill(firstBody);
    await button("Create document").click();
    await p.waitForURL("**/docs/*");
    const path = "/" + new URL(p.url()).pathname.split("/")[2];
    const read = () => api("GET", path);
    await editor.getByText("Launch outline").waitFor();
    await ctx.assert("Initial content is already persisted", (await read()).text, firstBody);
    await editor.getByText("Launch outline").dblclick({ position: { x: 7, y: 10 } });
    await button("Bold").click();
    await editor.locator("strong").filter({ hasText: "Launch" }).waitFor();
    await saved();
    await button("Comments").click();
    await ctx.assert("Blank comments are disabled", await button("Post comment").isDisabled(), true);
    await textbox("Comment").fill("Verify next steps.");
    await button("Post comment").click();
    await p.getByRole("article").filter({ hasText: "Verify next steps." }).waitFor();
    await ctx.assert(
      "Comment preserves the selected quote",
      (await api("GET", path + "/comments")).items[0].quote,
      "Launch",
    );
    await button("Resolve comment").click();
    await exact("Resolved").waitFor();
    await button("Close panel").click();

    await editor.getByText("Review meeting").click();
    // Wait for ProseMirror's selectionchange event to move off the bold word
    // before issuing a second, synthetic keyboard command in the same frame.
    await p.locator('button[aria-label="Bold"][aria-pressed="false"]').waitFor();
    await p.keyboard.press("End");
    await p.keyboard.press("Enter");
    await button("Table").click();
    await button("3 rows × 2 columns").click();
    await editor.locator("th").first().click();
    await p.keyboard.insertText("Owner");
    await saved();
    await p.reload();
    await editor.getByText("Owner", { exact: true }).waitFor();
    await ctx.assert(
      "Both marks and table structure survive reloading",
      [
        await editor.locator("strong").textContent(),
        await editor.locator("th").count(),
        await editor.locator("td").count(),
      ],
      ["Launch", 2, 4],
    );

    await button("Share document").click();
    const submit = dialog.getByRole("button", { name: "Share document" });
    await ctx.assert("Sharing requires an account", await submit.isDisabled(), true);
    await combo("Person").click();
    await textbox("Search people").fill(key);
    await exact("No matching people").waitFor();
    await textbox("Search people").fill("collaborator");
    await p.getByRole("option", { name: /Regression Collaborator/ }).click();
    await submit.click();
    await button("Change access for Regression Collaborator").waitFor();
    await ctx.screenshot("Shared document and named access on desktop");
    await p.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    const current = await read();
    await api(
      "PUT",
      path,
      { expectedRevision: current.revision, kind: "append", text: "Added by a collaborator." },
      "collaborator",
    );
    await editor.getByText("Added by a collaborator.").waitFor();

    // Only fail the local POST. The database stays available, so checking the
    // server before reload distinguishes a journal recovery from a prior save.
    await p.route(interrupted, (route) => route.fulfill({ status: 503, json: { message: "Sync interrupted." } }));
    await editor.getByText("Added by a collaborator.").click();
    await p.keyboard.press("End");
    await p.keyboard.insertText(" Offline draft.");
    await button("Retry").waitFor();
    await ctx.assert(
      "No false acknowledgment on an interrupted edit",
      (await read()).text.includes("Offline draft."),
      false,
    );
    await ctx.screenshot("Interrupted save keeps the local draft");
    p.once("dialog", (prompt) => {
      void prompt.accept().catch(() => {});
    });
    const snapshot = p.waitForResponse((r) => r.url() === origin + "/api/docs" + path + "?since=0");
    await p.reload();
    await ctx.assert("Recovery opens a fresh authenticated snapshot", (await snapshot).status(), 200);
    await editor.getByText("Added by a collaborator. Offline draft.").waitFor();
    await button("Retry").waitFor();
    await p.unroute(interrupted);
    await button("Retry").click();
    await saved();
    await ctx.assert(
      "Reloaded draft saves once on reconnect",
      (await read()).text.split("Offline draft.").length,
      2,
    );

    await p.setViewportSize({ width: 390, height: 844 });
    await ctx.assert(
      "Narrow editor stays within the viewport",
      await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      true,
    );
    await ctx.screenshot("Narrow editor after reconnect");
    await button("Version history").click();
    await exact("Version 1").click();
    await button("Restore version").waitFor();
    await ctx.screenshot("Narrow version preview");
    await button("Restore version").click();
    await button("Restore").click();
    await editor.getByText("Launch outline").waitFor();
    await editor.locator("table").waitFor({ state: "detached" });
    await saved();
    await ctx.assert(
      "Restore preserves the initial body as a new generation",
      [(await read()).text, (await read()).generation],
      [firstBody, 2],
    );
    await p.getByRole("link", { name: "Back to documents" }).click();
    await textbox("Search documents").fill(key);
    await p.getByRole("link", { name: new RegExp(key) }).waitFor();
    await ctx.screenshot("Restored document in narrow library");
  } finally {
    await p.unroute(interrupted);
    cleanup();
  }
}
