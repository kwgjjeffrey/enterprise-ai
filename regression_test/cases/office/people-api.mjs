import { departments, officeFixture } from "../../support/office-fixtures.mjs";
export const USECASE = {
  name: "Maintain the organization tree and independent reporting lines",
  description:
    "Create and reorganize a private three-level fixture. Verify administrator checks, version conflicts and cyclic concurrent manager assignments. Confirm complete reporting paths and prevent deletion of assigned departments. Restore the original configuration and remove temporary accounts.",
};
export const META = {
  "id": "ats.office.people.api",
  "module": "office/people",
  "surface": "integration",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "statusReason": "Reviewed Run 20261225T002917Z-ecc20c7e Round 1, 20 assertions, observations and cleanup. Checked Application registration and the original ATS entry agree, No anonymous enterprise directory, All new identities visible before assignment.",
  "effects": "isolated-write",
  "locks": [
    "write:departments",
    "write:directory"
  ],
  "cost": "fast",
  "requires": [],
  "affectedPaths": [
    "server/src/people",
    "server/src/department",
    "server/migrations/0037_people.sql",
    "server/src/workspace.rs",
    "semantic-assets/recruitment/api/people",
    "server/config/applications.json"
  ]
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};
export async function run(ctx) {
  const fixture = officeFixture(ctx),
    dept = departments(fixture);
  const { addPerson, marker, cleanPeople, api, get, key, raw, sql } = fixture;
  const check = (label, actual, expected) => ctx.assert(label, actual, expected);
  const apiRoot = "/api/people",
    read = (id) => get(apiRoot + "/" + id);
  const edit = (id, changes, status = 200, role = "owner") => api("PUT", apiRoot + "/" + id, changes, role, status);
  const empty = {
    departmentId: null,
    managerId: null,
    title: "",
    employeeNumber: "",
    location: "",
    expectedRevision: 0,
  };
  const prior = await dept.read();
  try {
    const director = addPerson("Director"),
      lead = addPerson("Manager"),
      member = addPerson("Engineer"),
      other = addPerson("Designer");
    const domains = (await get("/api/workspace/apps")).domains;
    await check(
      "Applications are grouped and ordered by domain",
      domains.map((d) => [d.id, d.applications.map((a) => a.id)]),
      [
        ["collaboration", ["messages", "docs", "calendar"]],
        ["people", ["people", "ats"]],
      ],
    );
    await check(
      "Application registration and the original ATS entry agree",
      domains[1].applications[1].home,
      "/recruitment/talent",
    );
    await check("No anonymous enterprise directory", (await raw("GET", apiRoot, undefined, null)).status, 401);
    const people = await get(apiRoot);
    await check(
      "All new identities visible before assignment",
      people.people.filter((p) => p.id.startsWith("office_" + marker + "_")).map((p) => p.revision),
      [0, 0, 0, 0],
    );
    await check(
      "Existing access administrator controls editing",
      [people.canEdit, (await get(apiRoot, "unrelated")).canEdit],
      [true, false],
    );
    const business = await dept.edit("Research"),
      section = await dept.edit("Engineering", business),
      unit = await dept.edit("开发组", section);
    const before = (await dept.read()).nodes.find((d) => d.id === unit);
    await check("Materialized path includes each ancestor", before.fullPath, [business, section, unit]);
    await dept.edit("Research", unit, business, 400);
    await check(
      "Invalid moves do not change the path",
      (await dept.read()).nodes.find((d) => d.id === unit).fullPath,
      before.fullPath,
    );
    const record = {
      ...empty,
      managerId: lead,
      departmentId: unit,
      employeeNumber: "E-" + marker,
      location: "上海",
      title: "工程师",
    };
    await edit(member, record, 403, "collaborator");
    await check("Non-admin cannot alter a personnel record", (await read(member)).person.revision, 0);
    await edit(member, { ...record, managerId: member }, 400);
    await edit(member, { ...record, managerId: "missing_" + marker }, 400);
    await edit(member, { ...record, departmentId: "00000000-0000-0000-0000-000000000001" }, 400);
    await edit(member, { ...record, displayName: "Forged identity" }, 422);
    await edit(member, { ...record, departmentId: undefined }, 422);
    await check("Invalid input is atomic", (await read(member)).person.revision, 0);
    await edit(lead, { ...empty, managerId: director, departmentId: section });
    const result = await edit(member, record);
    await check(
      "Direct manager first, department root first",
      [result.managerChain, result.departmentPath],
      [
        [lead, director],
        [business, section, unit],
      ],
    );
    const tree = await read(director);
    await check(
      "Direct reports and transitive reports are distinct",
      [tree.directReports, tree.allReports],
      [[lead], [lead, member]],
    );
    await check(
      "Account and business attributes stay independent",
      [result.person.id, result.person.displayName, result.person.location, result.person.title],
      [member, "Engineer " + marker, "上海", "工程师"],
    );
    await edit(director, { ...empty, managerId: member }, 400);
    await edit(member, record, 409);
    await edit(other, { ...empty, employeeNumber: record.employeeNumber.toLowerCase() }, 409);
    await check(
      "Cycle, duplicate number and stale updates roll back",
      [
        (await read(director)).person.revision,
        (await read(other)).person.revision,
        (await read(member)).person.revision,
      ],
      [0, 0, 1],
    );
    await dept.remove(unit, 409);
    await dept.remove(section, 409);
    await dept.edit("开发组", business, unit);
    const updated = await read(member);
    await check(
      "A department move updates the path without changing managers",
      [updated.departmentPath, updated.managerChain],
      [
        [business, unit],
        [lead, director],
      ],
    );
    const races = await Promise.all([
      raw("PUT", apiRoot + "/" + director, { ...empty, managerId: other }),
      raw("PUT", apiRoot + "/" + other, { ...empty, managerId: director }),
    ]);
    await check(
      "Concurrent opposite assignments cannot create a cycle",
      races.map((r) => r.status).sort(),
      [200, 400],
    );
    const saves = await Promise.all(
      ["One", "Two"].map((title) => raw("PUT", apiRoot + "/" + member, { ...record, title, expectedRevision: 1 })),
    );
    await check("Only one writer commits a revision", saves.map((r) => r.status).sort(), [200, 409]);
    const cleared = await edit(member, { ...empty, expectedRevision: 2 });
    await check(
      "Explicit null clears both references",
      [cleared.managerChain, cleared.departmentPath, cleared.person.revision],
      [[], [], 3],
    );
    await dept.remove(unit);
    await check(
      "Administrator is recorded",
      sql("SELECT updated_by FROM org_people WHERE user_id='" + member + "'"),
      key("owner"),
    );
  } finally {
    cleanPeople();
    await dept.clean();
    await check("Preserved all original departments", (await dept.read()).nodes, prior.nodes);
    await check(
      "No disposable profiles remain",
      sql("SELECT count(*) FROM auth_users WHERE starts_with(id,'office_" + marker + "_')"),
      "0",
    );
  }
}
