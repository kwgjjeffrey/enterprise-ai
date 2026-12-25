import { docsFixture } from "../../../support/office-docs.mjs";

export const USECASE = {
  name: "Distinguish repeated quotations in Docs",
  description:
    "Open an isolated document with two matching words. Draft a different comment on each, post only the second and let another editor insert a prefix. Reload, follow both links on a phone, resolve and reopen. Verify that deletion cannot move the comment to the other identical word. Remove the document.",
};
export const META = {
  "id": "ats.office.docs.positions",
  "module": "office/docs",
  "surface": "gui",
  "priority": "critical",
  "origin": "bug",
  "status": "active",
  "effects": "isolated-write",
  "locks": [
    "write:docs-client"
  ],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/docs",
    "server/src/documents",
    "server/migrations/0045_document_comment_positions.sql"
  ],
  "statusReason": "Reviewed Run 20261225T002917Z-ecc20c7e Round 8. Ten assertions and the screenshot distinguish identical words, verify phone navigation and remote replacement, and confirm exactly one comment before owned-file cleanup."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const p = ctx.page;
  const { api, origin, title, key, cleanup } = docsFixture(ctx);
  const editor = p.getByLabel("Document content");
  const paragraphs = editor.locator("p");
  const button = (name) => p.getByRole("button", { name, exact: true });
  const field = p.locator(".docs-selection textarea");
  const mark = editor.locator("[data-doc-comment]");
  const errors = [];
  p.on("pageerror", (error) => errors.push(error.message));
  const open = async (index) => {
    await paragraphs.nth(index).dblclick({ position: { x: 9, y: 10 } });
    await button("Comment on selection").click();
    await field.and(p.locator(":focus")).waitFor();
    await ctx.assert(
      "Selected word at paragraph " + (index + 1),
      (await p.locator(".docs-selection blockquote").innerText()).trim(),
      "Confirm",
    );
  };
  try {
    const text = "Confirm the budget with Finance.\nConfirm the timeline with Operations.";
    const { id } = await api("POST", "", { operationId: key, title, text });
    const path = "/" + id;
    await api("PUT", path + "/members", {
      userId: "collaborator",
      role: "editor",
      expectedAccessRevision: 1,
    });
    await p.setViewportSize({ width: 1350, height: 900 });
    await p.goto(origin + "/docs" + path);
    await open(0);
    await field.fill("Check the cost.");
    await p.keyboard.press("Escape");
    await open(1);
    await ctx.assert("The repeated word has its own draft", await field.inputValue(), "");
    await field.fill("Please add a deadline.");
    await p.keyboard.press("Control+Enter");
    await mark.waitFor();
    await ctx.assert(
      "The first draft is still unsent",
      await p.getByRole("article", { name: "Unsent comment" }).locator("p").innerText(),
      "Check the cost.",
    );
    await button("Discard draft").click();
    await ctx.assert(
      "Only the second identical word is marked",
      [await paragraphs.first().locator("[data-doc-comment]").count(), await mark.innerText()],
      [0, "Confirm"],
    );
    await button("Close panel").click();
    const current = await api("GET", path);
    await api(
      "PUT",
      path,
      {
        expectedRevision: current.revision,
        kind: "replaceText",
        find: "the budget",
        text: "the updated budget",
      },
      "collaborator",
    );
    await editor.getByText("Confirm the updated budget with Finance.").waitFor();
    await p.reload();
    await mark.click();
    const active = p.locator('.docs-comment[data-active="true"]');
    await ctx.assert(
      "Reopening the mark shows the right comment",
      await active.locator("p").innerText(),
      "Please add a deadline.",
    );
    await ctx.screenshot("The original passage and its linked comment after a concurrent edit");
    await p.setViewportSize({ width: 390, height: 844 });
    await button("Show in document: Confirm").click();
    await p.locator(".docs-panel").waitFor({ state: "hidden" });
    await ctx.assert("The phone reveals the marked word", await mark.innerText(), "Confirm");
    await mark.click();
    await button("Resolve comment").click();
    await mark.waitFor({ state: "hidden" });
    await button("Reopen comment").click();
    await mark.waitFor();
    await api(
      "PUT",
      path,
      {
        expectedRevision: (await api("GET", path)).revision,
        kind: "replaceText",
        find: "Confirm the timeline with Operations.",
        text: "The date is set.",
      },
      "collaborator",
    );
    await editor.getByText("The date is set.").waitFor();
    await mark.waitFor({ state: "hidden" });
    await button("Show in document: Confirm").waitFor({ state: "hidden" });
    await ctx.assert(
      "Removed text leaves only its quote",
      await p.locator(".docs-comment blockquote").innerText(),
      "Confirm",
    );
    await ctx.assert("Only one comment persisted", (await api("GET", path + "/comments")).items.length, 1);
    await ctx.assert("No editor errors", errors, []);
  } finally {
    cleanup();
  }
}
