import { randomUUID } from "node:crypto";
import { officeFixture } from "../../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Apply consecutive slash commands while Docs is saving",
  description:
    "Hold the first heading update while typing another heading, inline markup and a divider. Confirm the next command keeps focus and all formats survive a real save and reload.",
};
export const META = {
  "id": "ats.office.docs.consecutive-formats",
  "module": "office/docs",
  "surface": "gui",
  "priority": "normal",
  "origin": "bug",
  "status": "active",
  "effects": "isolated-write",
  "locks": [],
  "cost": "normal",
  "affectedPaths": [
    "frontend/src/features/docs",
    "frontend/src/lib/pages/use-form.ts"
  ],
  "statusReason": "Reviewed Run 20261229T002902Z-e15b7fe6 Round 5. The first real POST remained held through the two headings, bold, divider and code. DOM lists matched before release and after a fresh load, with no test document left."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const p = ctx.page;
  const { origin, key, sql, marker, api } = officeFixture(ctx);
  const operationId = randomUUID();
  const release = Promise.withResolvers();
  const editor = p.locator(".docs-prose");
  const command = async (label) => {
    await p.keyboard.press("/");
    const input = p.getByRole("combobox", { name: "Search blocks" });
    await input.and(p.locator(":focus")).waitFor();
    await input.fill(label);
    await p.getByRole("option", { name: label, exact: true }).click();
    await p.locator(".docs-prose:focus").waitFor();
  };
  const line = async (label, value) => {
    await command(label);
    await p.keyboard.type(value);
    await p.keyboard.press("Enter");
  };
  const formats = () =>
    editor
      .locator("h3, h4, strong, hr, pre")
      .evaluateAll((nodes) => nodes.map((node) => [node.tagName, node.textContent]));
  const expected = [
    ["H3", "Scope"],
    ["H4", "Notes"],
    ["STRONG", "Ready"],
    ["HR", ""],
    ["PRE", "x = 1"],
  ];
  p.setDefaultTimeout(12000);
  try {
    const doc = await api("POST", "/api/docs", { title: marker + " styles", text: "", operationId });
    await p.goto(origin + "/docs/" + doc.id);
    await editor.click();
    await p.route("**/api/docs/" + doc.id + "/updates", async (route) => {
      if (route.request().method() === "POST") {
        await release.promise;
      }
      await route.continue();
    });
    const held = p.waitForRequest(
      (r) => r.method() === "POST" && r.url().endsWith("/api/docs/" + doc.id + "/updates"),
    );
    await line("Heading 3", "Scope");
    await held;
    await line("Heading 4", "Notes");
    await line("Bold", "Ready");
    await command("Divider");
    await command("Code block");
    await p.keyboard.type("x = 1");
    await ctx.assert("Formats applied before the first acknowledgment", await formats(), expected);
    release.resolve();
    await p.locator(".docs-save", { hasText: "Saved" }).waitFor();
    await p.reload();
    await editor.waitFor();
    await ctx.assert("Saved server copy has all formats", await formats(), expected);
  } finally {
    release.resolve();
    if (key("owner") !== "owner") throw Error("Unexpected isolated owner");
    const where = " FROM office_documents WHERE owner_id='owner' AND create_key='" + operationId + "'";
    await ctx.assert("Temporary document removed", sql("DELETE" + where + "; SELECT count(*)" + where), "0");
  }
}
