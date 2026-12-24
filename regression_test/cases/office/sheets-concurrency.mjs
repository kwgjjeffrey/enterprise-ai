import { createHash, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Keep workbook writes serializable during simultaneous cursor updates",
  description:
    "On the isolated API compare two sequences of 100 writes, the second while 24 distinct editors move their cursors in bursts. Verify all receipts, saved input and revocation. Durations describe local HTTP requests, without a cross-machine latency limit.",
};
export const META = {
  "id": "ats.office.sheets.concurrency",
  "module": "office/sheets",
  "surface": "integration",
  "priority": "extended",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "cost": "normal",
  "locks": [
    "write:directory"
  ],
  "requires": [],
  "affectedPaths": [
    "server/src/sheets",
    "server/migrations/0043_sheet_presence.sql",
    "server/src/realtime.rs"
  ],
  "statusReason": "Reviewed Run 20261224T170659Z-4ab656f8. Six checks cover 205 ordered saves with and without 24-editor bursts, 288 measured cursor updates, final values, removal and cleanup. No orphan load accounts, workbooks or positions remained."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

function metrics(times) {
  const sorted = times.toSorted((a, b) => a - b);
  return Object.fromEntries(
    [50, 95, 100].map((p) => ["p" + p, Number(sorted[Math.ceil((p * sorted.length) / 100) - 1].toFixed(2))]),
  );
}

export async function run(ctx) {
  const { api, get, sql, origin, marker, key } = officeFixture(ctx);
  const mutationId = randomUUID();
  const prefix = "cursor_" + marker + "_";
  const editors = Array.from({ length: 24 }, (_, i) => ({
    id: prefix + i,
    session: randomBytes(32).toString("base64url"),
    clientId: randomUUID(),
  }));
  const cleanup =
    "BEGIN;DELETE FROM sheet_workbooks WHERE owner_id='" +
    key("owner") +
    "' AND created_by_mutation='" +
    mutationId +
    "';DELETE FROM auth_users WHERE issuer='https://fixture.example.test' AND starts_with(subject,'" +
    prefix +
    "') AND starts_with(id,'" +
    prefix +
    "');COMMIT;";
  try {
    // The local test issuer permits only its fixture emails. Each simulated editor
    // has an independent immutable subject, actor ID, session, grant and cursor.
    sql(
      "BEGIN;" +
        editors
          .map(
            ({ id, session }) =>
              "INSERT INTO auth_users(id,issuer,subject,email,display_name) VALUES('" +
              id +
              "','https://fixture.example.test','" +
              id +
              "','collaborator@regression.example.test','Cursor participant');" +
              "INSERT INTO auth_sessions(token_hash,user_id,provider_id,expires_at) VALUES('" +
              createHash("sha256").update(session).digest("base64url") +
              "','" +
              id +
              "','fixture',now()+interval '10 minutes');",
          )
          .join("") +
        "COMMIT;",
    );
    const book = await api("POST", "/api/sheets", {
      title: prefix,
      mutationId,
      tabs: [{ name: "Inputs", cells: [{ address: "B1", input: "=A1*2" }] }],
    });
    const path = "/api/sheets/" + book.id;
    const tabId = (await get(path)).tabs[0].id;
    let revision = book.revision,
      value = 0;
    async function access(userId, role) {
      const result = await api("PUT", path + "/access", {
        userId,
        role,
        mutationId: randomUUID(),
        expectedRevision: revision,
      });
      revision = result.revision;
    }
    for (const actor of editors) await access(actor.id, "editor");
    async function cursor(actor, range, expected = 200) {
      const response = await fetch(origin + path + "/presence", {
        method: "PUT",
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          Cookie: "ats-session=" + actor.session,
        },
        body: JSON.stringify({ clientId: actor.clientId, tabId, action: "move", range }),
        signal: AbortSignal.timeout(15000),
      });
      if (response.status !== expected)
        throw Error("Cursor returned HTTP " + response.status + " expected " + expected);
      return response.json();
    }
    async function together(work) {
      const results = await Promise.allSettled(work);
      const failure = results.find((r) => r.status === "rejected");
      if (failure) throw failure.reason;
    }
    async function burst(round, times) {
      await together(
        editors.map(async (actor, i) => {
          const start = performance.now();
          const state = await cursor(actor, "C" + (round * editors.length + i + 1));
          times.push(performance.now() - start);
          if (state.participants.some((p) => p.userId === actor.id))
            throw Error("Returned own cursor as another editor.");
        }),
      );
    }
    async function write() {
      const start = performance.now();
      const result = await api("POST", path + "/changes", {
        tabId,
        mutationId: randomUUID(),
        expectedRevision: revision,
        cells: [{ address: "A1", input: String(++value) }],
      });
      if (result.revision !== ++revision) throw Error("An edit skipped or reused a revision.");
      return performance.now() - start;
    }
    await burst(0, []);
    for (let i = 0; i < 5; i++) await write();
    for (const concurrent of [false, true]) {
      const times = [],
        moves = [];
      const name = concurrent ? "Writes during cursor bursts" : "Writes before cursor bursts";
      await ctx.measure(name, async () =>
        together([
          (async () => {
            for (let i = 0; i < 100; i++) {
              times.push(await write());
              await pause(10);
            }
          })(),
          (async () => {
            if (concurrent)
              for (let j = 1; j <= 12; j++) {
                await burst(j, moves);
                await pause(96);
              }
          })(),
        ]),
      );
      await ctx.assert(name + " · HTTP milliseconds " + JSON.stringify(metrics(times)), times.length, 100);
      if (concurrent)
        await ctx.assert("Cursor HTTP milliseconds " + JSON.stringify(metrics(moves)), moves.length, 288);
    }
    const result = await get(path);
    await ctx.assert(
      "Only 24 grants and the 205 saved edits advance the revision",
      [result.revision, result.cells.find((c) => c.address === "A1").input],
      [book.revision + 24 + 205, "205"],
    );
    await access(editors[0].id, "remove");
    await cursor(editors[0], "D3", 404);
    const remaining = await cursor(editors[1], "B4");
    await ctx.assert(
      "The removed editor disappears for the remaining users",
      [remaining.participants.length, remaining.participants.some((p) => p.userId === editors[0].id)],
      [22, false],
    );
  } finally {
    sql(cleanup);
  }
  await ctx.assert(
    "All temporary load identities were released",
    sql("SELECT count(*) FROM auth_users WHERE starts_with(id,'" + prefix + "')"),
    "0",
  );
}
