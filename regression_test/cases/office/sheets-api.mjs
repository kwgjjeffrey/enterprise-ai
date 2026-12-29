import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

export const USECASE = {
  name: "Share, coedit and restore a workbook",
  description:
    "Use the real isolated API as owner, editor, viewer and unrelated accounts. Verify atomic formulas, safe retries, merging disjoint changes, conflicts, tombstones, worksheet references, access revocation and trash. Delete only this case's workbook.",
};
export const META = {
  id: "ats.office.sheets.api",
  module: "office/sheets",
  surface: "integration",
  priority: "critical",
  origin: "requirement",
  status: "active",
  effects: "isolated-write",
  locks: [],
  cost: "fast",
  requires: [],
  affectedPaths: [
    "server/src/sheets",
    "server/migrations/0039_sheets.sql",
    "semantic-assets/recruitment/api/sheets",
  ],
  statusReason:
    "Reviewed Run 20261224T135320Z-2543d08a Round 20261224T135421Z-0f8f3062. Four isolated identities, persisted formulas, atomic stale and disjoint edits, revocation and restore checked. All 14 assertions match the API. Confirmed scoped cleanup with zero matching rows.",
};

export const REQUIREMENTS = { api: { state: "ready" }, database: { state: "ready" }, fixtures: { state: "ready" } };

export async function run(ctx) {
  const { databaseUrl, fixtureDirectory, apiOrigin } = ctx.parameters;
  const { origin, people } = JSON.parse(readFileSync(join(fixtureDirectory, "bindings.json"), "utf8"));
  const db = new URL(databaseUrl);
  if (
    origin !== apiOrigin ||
    new URL(origin).hostname !== "127.0.0.1" ||
    db.hostname !== "127.0.0.1" ||
    !db.pathname.startsWith("/ats_domain_")
  )
    throw Error("Use an isolated local database and API.");
  const creation = randomUUID();
  const title = "Workbook test " + creation;
  const api = async (method, path, body, actor = "owner", expected = 200) => {
    const response = await fetch(origin + "/api/sheets" + path, {
      method,
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        ...(actor ? { Cookie: "ats-session=" + people[actor].session } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const raw = await response.text();
    if (response.status !== expected)
      throw Error(
        method + " " + path + " expected " + expected + " got " + response.status + " " + raw.slice(0, 200),
      );
    return raw ? JSON.parse(raw) : {};
  };
  const create = {
    title,
    mutationId: creation,
    tabs: [
      {
        name: "Data",
        cells: [
          { address: "A1", input: "25" },
          { address: "A2", input: "50" },
        ],
      },
      { name: "Report", cells: [{ address: "A1", input: "=SUM(Data!A1:A2)", style: { bold: true } }] },
    ],
  };
  try {
    await api("GET", "", undefined, null, 401);
    const first = await api("POST", "", create);
    const path = "/" + first.id;
    const again = await api("POST", "", create);
    await ctx.assert("A retry uses the same workbook", again.id, first.id);
    await api("POST", "", { ...create, title: "Different" }, "owner", 409);
    const initial = await api("GET", path);
    const [data, report] = initial.tabs;
    await ctx.assert(
      "Initial tabs persisted in order",
      initial.tabs.map((t) => t.name),
      ["Data", "Report"],
    );
    await ctx.assert("Imported three cells", initial.cellCount, 3);
    await api("GET", path, undefined, "unrelated", 404);
    const matches = await api("GET", "?q=" + creation, undefined, "unrelated");
    await ctx.assert("Private workbook stays undiscoverable", matches.items.length, 0);

    const access = (role, expectedRevision, who = "collaborator") =>
      api("PUT", path + "/access", { expectedRevision, role, userId: people[who].id, mutationId: randomUUID() });
    const shared = await access("editor", first.revision);
    const viewed = await access("viewer", shared.revision, "evaluator");
    const write = (cells, expectedRevision = viewed.revision) => ({
      tabId: data.id,
      expectedRevision,
      mutationId: randomUUID(),
      cells,
    });
    const patch = (body, actor = "owner", status = 200) => api("POST", path + "/changes", body, actor, status);
    const change = write([{ address: "A1", input: "33" }]);
    await patch(change, "evaluator", 403);
    await patch(change, "unrelated", 404);
    await api(
      "PUT",
      path + "/access",
      { expectedRevision: viewed.revision, userId: people.unrelated.id, role: "editor", mutationId: randomUUID() },
      "collaborator",
      403,
    );
    const [a, b] = await Promise.all([
      patch(change),
      patch(write([{ address: "B3", input: "=A1+A2" }]), "collaborator"),
    ]);
    const revision = Math.max(a.revision, b.revision);
    await ctx.assert("Disjoint concurrent edits merge", revision, viewed.revision + 2);
    await ctx.assert("Lost response safely retried", (await patch(change)).revision, a.revision);
    await patch({ ...change, cells: [{ address: "A1", input: "44" }] }, "owner", 409);
    await patch(
      write([
        { address: "A1", input: "45" },
        { address: "C1", input: "should roll back" },
      ]),
      "collaborator",
      409,
    );
    await patch(
      write(
        [
          { address: "A1", input: "1" },
          { address: "a1", input: "2" },
        ],
        revision,
      ),
      "owner",
      400,
    );
    await patch(write([{ address: "A0", input: "0" }], revision), "owner", 400);
    const delta = await api("GET", path + "?since=" + viewed.revision, undefined, "evaluator");
    await ctx.assert(
      "Incremental snapshot excludes rejected edits",
      delta.cells.map((cell) => cell.address).sort(),
      ["A1", "B3"],
    );
    await ctx.assert("Delta contains current revision", [delta.full, delta.revision], [false, revision]);
    const raced = await Promise.all([
      patch(write([{ address: "B4", input: "one" }], revision))
        .then(() => "ok")
        .catch((e) => {
          if (e.message.includes("got 409")) return "conflict";
          throw e;
        }),
      patch(write([{ address: "B4", input: "two" }], revision), "collaborator")
        .then(() => "ok")
        .catch((e) => {
          if (e.message.includes("got 409")) return "conflict";
          throw e;
        }),
    ]);
    await ctx.assert("Exactly one simultaneous write to B4 commits", raced.sort(), ["conflict", "ok"]);
    const clear = await patch(write([{ address: "B4", input: "" }], revision + 1));
    const tombstones = await api("GET", path + "?since=" + (revision + 1), undefined, "collaborator");
    await ctx.assert(
      "Cleared cells synchronize",
      tombstones.cells.map((c) => [c.address, c.input]),
      [["B4", ""]],
    );
    await patch(write([{ address: "B4", input: "stale" }], revision + 1), "collaborator", 409);
    const structure = (expectedRevision, fields, status = 200) =>
      api("POST", path + "/structure", { expectedRevision, mutationId: randomUUID(), ...fields }, "owner", status);
    const renamed = await structure(clear.revision, { action: "renameTab", tabId: data.id, name: "Q1's Data" });
    await patch(write([{ address: "D1", input: "stale tab name" }], clear.revision), "owner", 409);
    const range = await api("GET", path + "/range?tabId=" + report.id + "&range=A1:B2");
    await ctx.assert(
      "Direct cross-sheet references are rewritten",
      range.cells.map((c) => [c.input, c.style.bold]),
      [["=SUM('Q1''s Data'!A1:A2)", true]],
    );
    await structure(renamed.revision, { action: "deleteTab", tabId: data.id }, 409);
    const third = await structure(renamed.revision, { action: "addTab", name: "Draft" });
    const removed = await structure(third.revision, { action: "deleteTab", tabId: third.tabId });
    const revoked = await access("remove", removed.revision);
    await api("GET", path, undefined, "collaborator", 404);
    await patch(write([{ address: "A2", input: "no" }], revoked.revision), "collaborator", 404);
    const deleted = await structure(revoked.revision, { action: "archive" });
    await api("GET", path, undefined, "evaluator", 404);
    const trash = await api("GET", "?scope=trash&q=" + creation);
    await ctx.assert(
      "Only owner sees the workbook in trash",
      trash.items.map((row) => row.id),
      [first.id],
    );
    const restored = await structure(deleted.revision, { action: "restore" });
    const final = await api("GET", path, undefined, "evaluator");
    await ctx.assert(
      "Restore preserves content and viewer membership",
      [final.cellCount, final.role, final.revision],
      [4, "viewer", restored.revision],
    );
    await ctx.assert(
      "Original formula and accepted values survive",
      final.cells
        .filter((c) => c.tabId === data.id)
        .map((c) => c.input)
        .sort(),
      ["33", "50", "=A1+A2"],
    );
  } finally {
    if (!/^[a-z0-9._-]+$/.test(people.owner.id)) throw Error("Invalid fixture owner.");
    execFileSync("psql", [
      databaseUrl,
      "-XAtq",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      "DELETE FROM sheet_workbooks WHERE owner_id='" +
        people.owner.id +
        "' AND created_by_mutation='" +
        creation +
        "'",
    ]);
  }
}
