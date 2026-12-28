import { departments, officeFixture, officeBridge } from "../../support/office-fixtures.mjs";
export const USECASE = {
  name: "Switch applications and manage a reporting line from the directory",
  description:
    "From the authenticated ATS, navigate the domain picker with mouse and keyboard. Set a department and manager, confirm guarded drafts, reload and read the same profile from the assistant, protect against concurrent writes, start a direct chat and return to ATS at phone width.",
};
export const META = {
  "id": "ats.office.people.gui",
  "module": "office/people",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "statusReason": "Reviewed Run 20261225T002917Z-ecc20c7e Round 2, 15 assertions, observations and cleanup. Checked Escape returns focus to the switcher, Directory has no second app navigation, Draft retained after staying.",
  "effects": "isolated-write",
  "locks": [
    "write:directory",
    "write:departments"
  ],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "frontend/src/features/people",
    "frontend/src/features/workspace",
    "frontend/src/main.tsx",
    "frontend/src/components/semantic-control.tsx",
    "frontend/src/lib/office-draft.ts",
    "server/src/people",
    "server/src/workspace.rs"
  ]
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};
export async function run(ctx) {
  const f = officeFixture(ctx),
    dept = departments(f),
    p = ctx.page;
  const { key, marker, origin, api, get, addPerson, cleanPeople, cleanRooms } = f;
  const { invoke } = await officeBridge(p, origin);
  const check = (label, actual, expected) => ctx.assert(label, actual, expected);
  const button = (name) => p.getByRole("button", { name, exact: true }),
    field = (name) => p.getByRole("textbox", { name, exact: true });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const fits = () =>
    p.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector("main").scrollWidth <= document.querySelector("main").clientWidth + 1,
    );
  const profile = (params) => invoke("recruitment/people/profile", "/people/:personId", params);
  const list = (params) => invoke("recruitment/people/directory", "/people", params);
  try {
    const member = addPerson("Directory Member"),
      path = "/api/people/" + member;
    const company = await dept.edit("Design"),
      unit = await dept.edit("Illustration", company);
    await p.setViewportSize({ width: 1360, height: 900 });
    const switcher = p.getByRole("button", { name: /Switch apps, current app/ });
    await switcher.click();
    await p.getByRole("menuitem", { name: "Directory", exact: true }).waitFor();
    await check(
      "All five applications are available from ATS",
      await p.getByRole("menuitem").evaluateAll((els) => els.map((x) => x.dataset.application)),
      ["messages", "docs", "calendar", "people", "ats"],
    );
    await ctx.screenshot("Domain switcher on the original ATS page");
    await p.keyboard.press("ArrowDown");
    await p.keyboard.press("Escape");
    await p.waitForFunction(() => document.activeElement?.getAttribute("aria-label")?.startsWith("Switch apps"));
    await check(
      "Escape returns focus to the switcher",
      await switcher.evaluate((el) => el === document.activeElement),
      true,
    );
    await switcher.click();
    await p.getByRole("menuitem", { name: "Directory", exact: true }).click();
    await p.locator(".directory-results").waitFor();
    await check("Directory has no second app navigation", await p.locator(".workspace-nav,.app-rail").count(), 0);
    await field("Search people").fill("absent_" + marker);
    await p.getByText("No matches", { exact: true }).waitFor();
    await button("Show everyone").click();
    await field("Search people").fill(marker);
    await p.locator(".directory-row", { hasText: "Directory Member " + marker }).click();
    await button("Edit profile").click();
    await field("Job title").fill("产品设计师");
    await field("Employee number").fill("ID-" + marker);
    await field("Work location").fill("Shanghai");
    await p.getByRole("combobox", { name: "Department", exact: true }).click();
    await field("Search options").fill("Illustration " + marker);
    await p.getByRole("treeitem", { name: new RegExp("Illustration " + marker) }).waitFor();
    await ctx.screenshot("Authenticated department path lookup");
    await p.keyboard.press("Escape");
    await p.getByRole("combobox", { name: "Department", exact: true }).click();
    await field("Search options").fill("Illustration " + marker);
    await p.getByRole("treeitem", { name: new RegExp("Illustration " + marker) }).click();
    await p.getByRole("combobox", { name: "Reports to", exact: true }).click();
    await field("Search people").fill("not-a-user-" + marker);
    await p.getByText("No matching people").waitFor();
    await field("Search people").fill("owner@regression");
    await p.getByRole("option").filter({ hasText: "Regression Owner" }).waitFor();
    await p.keyboard.press("ArrowDown");
    await p.keyboard.press("Enter");
    await switcher.click();
    await p.getByRole("menuitem", { name: "Calendar", exact: true }).click();
    await p.getByRole("dialog", { name: "Leave before saving?" }).waitFor();
    await button("Stay here").click();
    await check(
      "Draft retained after staying",
      [await field("Work location").inputValue(), (await get(path)).person.revision],
      ["Shanghai", 0],
    );
    await button("Save changes").click();
    await p.getByText("Profile saved.").waitFor();
    await p.reload();
    await p.getByText("产品设计师", { exact: true }).waitFor();
    const saved = await get(path);
    await check(
      "Manual edits persist with stable IDs",
      [saved.person.employeeNumber, saved.managerChain, saved.departmentPath],
      ["ID-" + marker, [key("owner")], [company, unit]],
    );
    await ctx.screenshot("Profile with a department and manager");
    const current = await profile();
    await check(
      "Assistant reads the employee and the same hierarchy",
      [current.state.person.id, current.state.managerChain, current.state.departmentPath],
      [member, [key("owner")], [company, unit]],
    );
    await profile({ title: "UX Lead" });
    await check(
      "Assistant draft is visible and still unsaved",
      [await field("Job title").inputValue(), (await get(path)).person.title],
      ["UX Lead", "产品设计师"],
    );
    const savedByAgent = await profile({ action: "save" });
    await check(
      "Assistant saves only the located profile",
      [savedByAgent.result.id, (await get(path)).person.title],
      [member, "UX Lead"],
    );
    await button("Close assistant").click();
    await button("Edit profile").click();
    await field("Work location").fill("London");
    const existing = (await get(path)).person;
    await api("PUT", path, {
      title: existing.title,
      employeeNumber: existing.employeeNumber,
      managerId: existing.managerId,
      departmentId: existing.departmentId,
      location: "Tokyo",
      expectedRevision: existing.revision,
    });
    await button("Reload profile").waitFor();
    await button("Save changes").click();
    await p.getByText(/Reload before saving/).waitFor();
    await check(
      "Remote save keeps stale draft and rejects overwrite",
      [await field("Work location").inputValue(), (await get(path)).person.location],
      ["London", "Tokyo"],
    );
    await button("Reload profile").click();
    await p.getByText("Tokyo", { exact: true }).waitFor();
    await p.locator(".person-back").click();
    await p.locator(".directory-results").waitFor();
    const results = await list({ departmentId: company, q: marker });
    await check(
      "Parent filter includes a descendant employee",
      results.state.items.map((p) => p.id),
      [member],
    );
    const team = await list({ departmentId: null, scope: "team", q: marker });
    await check(
      "My team follows the reporting chain",
      team.state.items.map((p) => p.id),
      [member],
    );
    await p.locator(".directory-row").filter({ hasText: "Directory Member" }).click();
    await button("Message").click();
    await p.getByRole("log").waitFor();
    const direct = (await get("/api/messages")).rooms.find((r) => r.peerId === member);
    await check("Message opens the right direct conversation", new URL(p.url()).pathname, "/messages/" + direct.id);
    await p.setViewportSize({ width: 390, height: 844 });
    await switcher.click();
    await p.getByRole("menuitem", { name: "Directory", exact: true }).click();
    await p.locator(".directory-results").waitFor();
    await check("Directory fits 390 pixels", await fits(), true);
    await ctx.screenshot("Phone directory");
    await switcher.click();
    await p.getByRole("menuitem", { name: "ATS", exact: true }).click();
    await p.locator('[aria-label="Candidate directory"]').waitFor();
    await check("ATS remains available on return", new URL(p.url()).pathname, "/recruitment/talent");
    await check("No browser errors", errors, []);
  } finally {
    cleanRooms();
    cleanPeople();
    await dept.clean();
  }
}
