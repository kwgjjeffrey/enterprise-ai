import { docsFixture } from "../../../support/office-docs.mjs";

export const USECASE = {
  name: "Edit, share, disconnect and restore a Docs page",
  description:
    "Sign into an isolated account, create a document with the visible controls, edit text, apply marks, insert a table and comment on a selection. Share through the directory, observe a collaborator's change, interrupt a local save and recover it on reload. Inspect the narrow layout and restore the first named version. Remove the case-owned document.",
};
export const META = {
  "id": "ats.office.docs.gui",
  "module": "office/docs",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "locks": [
    "write:docs-client"
  ],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/docs",
    "frontend/src/lib/office-events.ts",
    "frontend/src/lib/office-draft.ts",
    "server/src/documents"
  ],
  "statusReason": "Reviewed Run 20261227T145038Z-cba8df59 Round 5. 19 checks covered editing, sharing, real interrupted retry before reconnect, saved journal replay exactly once, narrow view and version restore."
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
  let createdKey;
  p.on("request", (request) => {
    if (request.method() === "POST" && request.url() === origin + "/api/docs")
      createdKey = request.postDataJSON().operationId;
  });
  const firstBody = "Launch outline\nReview meeting";
  const interrupted = "**/api/docs/*/updates";
  try {
    await p.setViewportSize({ width: 1350, height: 900 });
    await p.goto(origin + "/docs");
    await textbox("Search documents").fill(key);
    await exact("No matching documents").waitFor();
    await button("New document").click();
    await p.waitForURL("**/docs/*");
    const path = "/" + new URL(p.url()).pathname.split("/")[2];
    const read = () => api("GET", path);
    await editor.waitFor();
    await p.waitForFunction(() => document.activeElement?.matches(".docs-prose"));
    await ctx.assert("New document starts in the text editor", await dialog.count(), 0);
    await p.keyboard.type("Launch outline");
    await p.keyboard.press("Enter");
    await p.keyboard.type("Review meeting");
    await saved();
    await button("Rename document").click();
    await textbox("Document title").fill("");
    await ctx.assert("An empty rename is disabled", await button("Rename").isDisabled(), true);
    await textbox("Document title").fill(title);
    await button("Rename").click();
    await dialog.waitFor({ state: "hidden" });
    await saved();
    const firstRevision = (await read()).revision;
    await ctx.assert("Text entered before naming is persisted", (await read()).text, firstBody);
    await editor.getByText("Launch outline").dblclick({ position: { x: 7, y: 10 } });
    await button("Comment on selection").waitFor();
    const nearby = await p.locator(".docs-selection").evaluate((element) => {
      const text = window.getSelection().getRangeAt(0).getBoundingClientRect();
      const menu = element.getBoundingClientRect();
      const scroll = document.querySelector(".docs-scroll").getBoundingClientRect();
      const gap = Math.max(menu.top - text.bottom, text.top - menu.bottom);
      return (
        gap >= 4 && gap <= 14 &&
        menu.left <= text.right && menu.right >= text.left &&
        menu.top >= scroll.top && menu.bottom <= scroll.bottom &&
        menu.left >= scroll.left && menu.right <= scroll.right
      );
    });
    await ctx.assert("First selection has a nearby comment action inside the editor", nearby, true);
    await ctx.screenshot("Comment action at the first selected word");
    await button("Bold").click();
    await editor.locator("strong").filter({ hasText: "Launch" }).waitFor();
    await saved();
    await editor.getByText("Review meeting").click();
    await editor
      .locator("strong")
      .first()
      .dblclick({ position: { x: 6, y: 9 } });
    await button("Comment on selection").click();
    await textbox("Comment").and(p.locator(":focus")).waitFor();
    await ctx.assert(
      "The text stays highlighted while writing a comment",
      await editor.locator(".docs-comment-target").innerText(),
      "Launch",
    );
    await ctx.assert(
      "The inline composer quotes the selected word",
      await p.locator(".docs-selection blockquote").innerText(),
      "Launch",
    );
    await ctx.screenshot("Write a comment at the selection without opening a sidebar");
    await p.keyboard.press("Escape");
    await editor.and(p.locator(":focus")).waitFor();
    await editor.locator(".docs-comment-target").waitFor({ state: "detached" });
    await editor.getByText("Review meeting").dblclick({ position: { x: 7, y: 10 } });
    await p.keyboard.press("Control+Alt+m");
    await textbox("Comment").and(p.locator(":focus")).waitFor();
    await ctx.assert(
      "Shortcut uses the new selection",
      await p.locator(".docs-selection blockquote").innerText(),
      "Review",
    );
    await textbox("Comment").fill("Unsent review note");
    await editor
      .locator("strong")
      .first()
      .dblclick({ position: { x: 6, y: 9 } });
    await button("Comment on selection").click();
    await ctx.assert(
      "A different selection starts its own comment",
      await textbox("Comment").inputValue(),
      "",
    );
    await ctx.assert("Blank comments are disabled", await button("Post comment").isDisabled(), true);
    await textbox("Comment").fill("Verify next steps.");
    await p.keyboard.press("Control+Enter");
    await p.getByRole("article").filter({ hasText: "Verify next steps." }).waitFor();
    await ctx.assert(
      "The other quote still owns the unsent draft",
      await p.getByRole("article", { name: "Unsent comment" }).locator("blockquote").innerText(),
      "Review",
    );
    await button("Resume draft").click();
    await ctx.assert(
      "Resume restores the unsent text",
      await textbox("Comment").inputValue(),
      "Unsent review note",
    );
    await textbox("Comment").fill("");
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
    await p.route(interrupted, (route) =>
      route.fulfill({ status: 503, json: { message: "Sync interrupted." } }),
    );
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
    // A top-level navigation may carry the same protected read in the HTML.
    // Check the actual snapshot in either transport, before the local replay.
    const url = origin + "/api/docs" + path + "?since=0";
    const fresh = await read();
    let delivered;
    const capture = (r) => {
      if (r.ok() && r.url() === url) delivered = r;
    };
    p.on("response", capture);
    const navigation = await p.reload();
    await editor.waitFor();
    p.off("response", capture);
    const payload = (await navigation.text()).match(/<script id="docs-entry" type="application\/json">([^<]*)<\/script>/);
    const entry = payload && JSON.parse(payload[1]);
    const snapshot = delivered ? await delivered.json() :
      entry?.session.pageAccess?.allowed && origin + entry.path === url ? entry.data : null;
    await ctx.assert("Recovery opens a fresh authenticated snapshot",
      [snapshot.id, snapshot.revision, Boolean(snapshot.snapshot)], [fresh.id, fresh.revision, true]);
    await editor.getByText("Added by a collaborator. Offline draft.").waitFor();
    await button("Retry").waitFor();
    // Keep the failure in place until the click. Auto-recovery can otherwise
    // remove Retry between Playwright's actionability check and the click.
    await Promise.all([
      p.waitForResponse((response) => response.url() === origin + "/api/docs" + path + "/updates" && response.status() === 503),
      button("Retry").click(),
    ]);
    await p.unroute(interrupted);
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
    await exact("Version " + firstRevision).click();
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
    cleanup(createdKey);
  }
}
