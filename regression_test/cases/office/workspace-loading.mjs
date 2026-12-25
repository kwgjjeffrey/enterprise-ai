import { officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Keep office apps independent and retry a failed route on a phone",
  description:
    "Open Messages in the isolated workspace and inspect the actual scripts and API requests. Interrupt the lazy Docs module, verify that the shell stays usable, retry without a document reload and switch back to Messages.",
};
export const META = {
  "id": "ats.office.workspace.loading",
  "module": "office/workspace",
  "surface": "gui",
  "priority": "normal",
  "status": "active",
  "origin": "acceptance-gap",
  "effects": "read-only",
  "locks": [
    "write:client-network"
  ],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "frontend/src/main.tsx",
    "frontend/src/Workspace.tsx",
    "frontend/src/screens.ts",
    "frontend/src/lib/screen.tsx",
    "frontend/src/lib/pages/entry-routes.generated.ts",
    "frontend/scripts/screen-chunks.mjs",
    "frontend/vite.config.js",
    "frontend/src/features/workspace"
  ],
  "statusReason": "Reviewed Run 20261225T002917Z-ecc20c7e Round 1, 5 assertions, observations and cleanup. Checked The requested module was blocked and app navigation is still available, Recovery and navigation reuse the original browser document, No requests for hiring records."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const p = ctx.page;
  const { origin } = officeFixture(ctx);
  const paths = [];
  const uncaught = [];
  const documents = [];
  p.on("pageerror", (error) => uncaught.push(error.message));
  p.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin !== origin) return;
    paths.push(url.pathname);
    if (request.resourceType() === "document") documents.push(url.pathname);
  });
  const switcher = p.getByRole("button", { name: /Switch apps, current app/ });
  async function open(name) {
    await switcher.click();
    await p.getByRole("menuitem", { name, exact: true }).click();
  }

  let interrupted = 0;
  const docsModule = /\/(?:assets\/Docs-[^/]+\.js|src\/features\/docs\/Docs\.tsx)(?:\?.*)?$/;
  const block = (route) => {
    interrupted++;
    return route.abort("connectionreset");
  };
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(origin + "/messages");
  const chats = p.getByRole("heading", { name: "Chats", exact: true });
  await chats.waitFor();
  await ctx.assert("Messages loads without the Docs editor or other feature entry points",
    paths.filter(path => /^\/assets\/(?:Docs|Document|Calendar|Sheets|Workbook|AssistantPanel|People|TalentList|Applications|Leads|Jobs|Tasks)-/.test(path)),
    []);
  await p.route(docsModule, block);
  try {
    await open("Docs");
    await p.getByRole("alert").filter({ hasText: "Could not load Docs." }).waitFor();
    await ctx.assert("The requested module was blocked and app navigation is still available",
      [interrupted > 0, await switcher.isEnabled()], [true, true]);
    await ctx.screenshot("Retry a failed module with the app switcher still available");
  } finally {
    await p.unroute(docsModule, block);
  }
  await p.getByRole("button", { name: "Retry", exact: true }).click();
  await p.getByRole("heading", { name: "Docs", exact: true }).waitFor();
  await open("Messages");
  await chats.waitFor();
  await ctx.assert("Recovery and navigation reuse the original browser document", documents, ["/messages"]);
  await ctx.assert("No requests for hiring records", paths.filter(path =>
    /^\/api\/(?:talent|applications|jobs|leads|tasks)(?:\/|$)/.test(path)), []);
  await ctx.assert("No uncaught rendering error", uncaught, []);
}
