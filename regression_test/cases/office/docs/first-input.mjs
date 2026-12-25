import { docsFixture } from "../../../support/office-docs.mjs";

export const USECASE = {
  name: "Write on the first click even when document creation is delayed",
  description:
    "Hold a successful create response, enter text before it arrives, lose the response and recover on a phone. Retry during composition. The first input and selection must survive one handoff, one persisted creation and reload.",
};
export const META = {
  "id": "ats.office.docs.first-input",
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
    "frontend/src/Workspace.tsx",
    "frontend/src/lib/page-transition.ts",
    "server/src/documents"
  ],
  "statusReason": "Reviewed Run 20261225T065858Z-6a0d068c Round 3, 9 assertions, offline phone capture, simulated connection reset and owned cleanup. Checked typing under delay, retry, IME selection, server readback and reload."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const { page } = ctx;
  const { origin, api, cleanup } = docsFixture(ctx);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const input = page.locator(".docs-instant");
  const editor = page.locator(".docs-prose");
  const create = origin + "/api/docs";
  const requests = [];
  const errors = [];
  let release, retry;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const resume = new Promise((resolve) => {
    retry = resolve;
  });
  const control = async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const first = !requests.length;
    requests.push(route.request().postDataJSON().operationId);
    const res = await route.fetch();
    if (first) {
      await gate;
      return route.abort("connectionreset");
    }
    await resume;
    await route.fulfill({ response: res });
  };
  page.on("pageerror", (e) => errors.push(e.message));
  const first = "第一行 <b>literal</b> 🚀";
  const original = first + "\n第二行";
  try {
    await page.route(create, control);
    await page.goto(origin + "/docs");
    await button("New document").click();
    await ctx.assert(
      "Body has focus while the first request is held",
      await input.evaluate((el) => el === document.activeElement),
      true,
    );
    await page.keyboard.insertText(first);
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("第二行");
    await ctx.assert("No network completion is needed to type", await input.inputValue(), original);
    release();
    await button("Retry").waitFor();
    await ctx.assert(
      "A lost response never claims the draft was saved",
      await page.getByText("Saved", { exact: true }).count(),
      0,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await ctx.screenshot("Private first input can be retried on a phone");
    await button("Back to documents").click();
    await page.reload();
    await button("Resume draft").click();
    await input.dispatchEvent("compositionstart", { data: "第" });
    const ready = page.waitForResponse((r) => r.ok() && /\/api\/docs\/[a-f0-9-]{36}\?since=0$/.test(r.url()));
    retry();
    await ready;
    await ctx.assert("Composition prevents an editor swap", await input.inputValue(), original);
    await input.evaluate((el) => el.setSelectionRange(el.value.length - 3, el.value.length, "backward"));
    await input.dispatchEvent("compositionend", { data: "" });
    await editor.waitFor();
    await ctx.assert(
      "The real editor retains focus, literal text and the selection",
      await editor.evaluate((el) => [
        el === document.activeElement,
        el.querySelector("b") === null,
        getSelection().toString(),
      ]),
      [true, true, "第二行"],
    );
    await page.keyboard.insertText("替换后");
    await page.getByText("Saved", { exact: true }).waitFor();
    const path = new URL(page.url()).pathname.slice(5);
    await ctx.assert(
      "Only the original creation was retried",
      [requests.length, new Set(requests).size],
      [2, 1],
    );
    await ctx.assert(
      "The server received exactly two paragraphs",
      (await api("GET", path)).text,
      first + "\n替换后",
    );
    await page.reload();
    await editor.waitFor();
    await ctx.assert("Reload preserves both paragraphs", await editor.locator("p").allTextContents(), [
      first,
      "替换后",
    ]);
    await ctx.assert("No failed editor handoff", errors, []);
  } finally {
    release();
    retry();
    await page.unroute(create, control);
    for (const key of new Set(requests)) cleanup(key);
  }
}
