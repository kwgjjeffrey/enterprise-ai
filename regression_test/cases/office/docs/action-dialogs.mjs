import { officeFixture } from "../../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Keep Docs form actions aligned with the fields",
  description:
    "Open the nested folder form and both file import dialogs on desktop and phone. Check the shared footer geometry, disabled submissions and Escape focus without creating files.",
};
export const META = {
  "id": "ats.office.docs.action-dialogs",
  "module": "office/docs",
  "surface": "gui",
  "priority": "normal",
  "origin": "bug",
  "status": "active",
  "effects": "read-only",
  "locks": [],
  "cost": "fast",
  "affectedPaths": [
    "frontend/src/styles.css",
    "frontend/src/components/ui/dialog.jsx",
    "frontend/src/features/docs",
    "frontend/src/features/sheets/Import.tsx",
    "frontend/src/features/task-lists/Import.tsx"
  ],
  "statusReason": "Reviewed Run 20261229T002902Z-e15b7fe6 Round 1. All 14 checks matched for dialog edges, backgrounds, borders, button placement and disabled states at 1360 and 390 px. Escape returned focus each time. The case only opens, types and cancels."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const p = ctx.page;
  const { origin } = officeFixture(ctx);
  const button = (name, root = p) => root.getByRole("button", { name, exact: true });
  const dialog = p.getByRole("dialog");
  p.setDefaultTimeout(10000);
  for (const width of [1360, 390]) {
    await p.setViewportSize({ width, height: 844 });
    await p.goto(origin + "/docs");
    for (const name of ["Import spreadsheet", "Import task list", "New folder"]) {
      if (name === "New folder" && width === 390) await button("Open navigation").click();
      const trigger = button(name);
      await trigger.click();
      const label = width + " " + name;
      await dialog.getByRole("heading", { name, exact: true }).waitFor();
      const submit = button(name === "New folder" ? "Create" : "Import", dialog);
      await ctx.assert(label + " starts disabled", await submit.isDisabled(), true);
      // Measure the rendered controls after the opening transform, regardless
      // of whether the browser enables transitions or reduced motion.
      await dialog.evaluate((node) => Promise.all(node.getAnimations().map((a) => a.finished.catch(() => {}))));
      const layout = await dialog.evaluate((node) => {
        const footer = node.querySelector('[data-slot="dialog-footer"]');
        const field = node.querySelector("input").getBoundingClientRect();
        const row = footer.getBoundingClientRect();
        const buttons = [...footer.querySelectorAll("button")].map((b) => b.getBoundingClientRect());
        const style = getComputedStyle(footer);
        const near = (a, b) => Math.abs(a - b) <= 1;
        return {
          aligned: near(field.left, row.left) && near(field.right, row.right) && near(field.right, buttons.at(-1).right),
          uninterrupted: style.borderTopWidth === "0px" && style.backgroundColor === "rgba(0, 0, 0, 0)",
          inline: buttons.length === 2 && near(buttons[0].top, buttons[1].top) && buttons[0].right < buttons[1].left,
          contained: node.scrollWidth <= node.clientWidth && row.left >= 0 && row.right <= window.innerWidth,
        };
      });
      await ctx.assert(label + " uses one surface", layout, {
        aligned: true,
        uninterrupted: true,
        inline: true,
        contained: true,
      });
      if (name === "New folder") {
        const input = dialog.getByRole("textbox", { name: "Folder name" });
        await input.fill("Engineering");
        await ctx.assert(label + " enables a nonempty name", await submit.isEnabled(), true);
        await ctx.screenshot(label);
      }
      await p.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await trigger.and(p.locator(":focus")).waitFor();
    }
  }
}
