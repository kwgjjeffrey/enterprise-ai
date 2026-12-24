import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { officeFixture } from "../../support/office-fixtures.mjs";
import { metrics, participants, together } from "../../support/office-concurrency.mjs";

export const USECASE = {
  name: "Keep four shared office objects consistent with concurrent writers",
  description:
    "Use 16 disposable accounts on the isolated server. Post, coedit a paragraph, update distinct cells and answer the same invitation in synchronized rounds while the owner watches the group. Retry writes, race a single cell, page back through the entire chat, verify saved and live state, then retire all owned records.",
};
export const META = {
  "id": "ats.office.workspace.concurrency",
  "module": "office/workspace",
  "surface": "gui",
  "priority": "extended",
  "origin": "acceptance-gap",
  "status": "active",
  "effects": "isolated-write",
  "locks": [
    "write:directory",
    "write:calendar-test-schedule",
    "write:office-unread"
  ],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "server/src/realtime.rs",
    "server/src/documents",
    "server/src/messages",
    "server/src/sheets",
    "server/src/calendar",
    "frontend/src/lib/office-events.ts"
  ],
  "statusReason": "Reviewed Run 20261224T183648Z-3d64ef7a, round 20261224T183818Z-746ca793. Compared 192 ordered writes per app with paginated history, the independent Yjs snapshot and text, exact Sheet delta and 16 final responses. Verified four topics in one browser, one race winner, 15 conflicts and zero owned actors and records."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

const rounds = 12;
const writers = 16;
const topics = ["messages", "docs", "sheets", "calendar"];
const total = rounds * writers;
const answer = (t, i) => (t < 0 ? "pending" : (t + i) % 2 === 0 ? "accepted" : "declined");
const label = (t, i) => "[" + (t * writers + i).toString().padStart(3, "0") + "]";
const address = (t, i) => String.fromCharCode(65 + i) + (t + 1);
const byNumber = (a, b) => a - b;
const positions = (previous) => Array.from({ length: total }, (_, i) => previous + i + 1);

function writer(Y, initial) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(initial.snapshot, "base64"));
  const line = doc.getXmlFragment("default").get(0).get(0);
  return {
    update(token) {
      const vector = Y.encodeStateVector(doc);
      line.insert(line.length, token);
      return {
        generation: initial.generation,
        since: initial.revision,
        operationId: randomUUID(),
        update: Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString("base64"),
      };
    },
    destroy: () => doc.destroy(),
  };
}

export async function run(ctx) {
  const Y = createRequire(new URL("../../../frontend/package.json", import.meta.url))("yjs");
  const f = officeFixture(ctx);
  const { origin, key, marker, raw, api, get, sql } = f;
  if (key("owner") !== "owner") throw Error("Expected the shared local owner.");
  const p = ctx.page;
  if (!p) throw Error("A browser observer is required.");
  const roomKey = randomUUID(),
    docKey = randomUUID(),
    sheetKey = randomUUID(),
    eventKey = randomUUID();
  const targets = [
    `FROM message_rooms WHERE owner_id='owner' AND create_key='${roomKey}'`,
    `FROM office_documents WHERE owner_id='owner' AND create_key='${docKey}'`,
    `FROM sheet_workbooks WHERE owner_id='owner' AND created_by_mutation='${sheetKey}'`,
    `FROM calendar_events WHERE organizer_id='owner' AND title='${marker}'`,
    `FROM calendar_creation_receipts WHERE organizer_id='owner' AND request_id='${eventKey}'`,
  ];
  const readers = [],
    times = Object.fromEntries(topics.map((k) => [k, []]));
  const { actors, removeSql, remaining } = participants(f, writers);
  const ids = actors.map((a) => a.id);
  async function post(actor, path, body, expected = [200]) {
    const response = await raw("POST", path, body, null, { Cookie: "ats-session=" + actor.session });
    const result = await response.json();
    if (!expected.includes(response.status))
      throw Error(
        path.split("/")[2] +
          " returned HTTP " +
          response.status +
          " " +
          String(result.message ?? "").slice(0, 120),
      );
    return { status: response.status, result };
  }
  try {
    const room = await api("POST", "/api/messages", {
      kind: "group",
      clientId: roomKey,
      name: marker,
      memberIds: ids,
    });
    const doc = await api("POST", "/api/docs", { operationId: docKey, title: marker, text: "记录" });
    const sheet = await api("POST", "/api/sheets", {
      mutationId: sheetKey,
      title: marker,
      tabs: [{ name: "Shared", cells: [] }],
    });
    const event = await api(
      "POST",
      "/api/calendar/events",
      {
        requestId: eventKey,
        title: marker,
        startDate: "2031-02-10",
        endDate: "2031-02-10",
        startTime: "10:00",
        endTime: "10:30",
        timeZone: "Asia/Shanghai",
        guestIds: ids,
      },
      "owner",
      201,
    );
    const chat = "/api/messages/" + room.id,
      document = "/api/docs/" + doc.id,
      book = "/api/sheets/" + sheet.id,
      meeting = "/api/calendar/events/" + event.id;
    let revision = sheet.revision,
      access = 1;
    for (const userId of ids) {
      access = (
        await api("PUT", document + "/members", { userId, role: "editor", expectedAccessRevision: access })
      ).accessRevision;
      revision = (
        await api("PUT", book + "/access", {
          userId,
          role: "editor",
          expectedRevision: revision,
          mutationId: randomUUID(),
        })
      ).revision;
    }
    const initial = await get(document + "?since=0");
    const tabId = (await get(book)).tabs[0].id;
    for (const actor of actors) readers.push(writer(Y, initial));
    const seen = new Set();
    const expectedIds = { messages: room.id, docs: doc.id, sheets: sheet.id, calendar: event.id };
    const sockets = [];
    let unexpected = false;
    p.on("websocket", (ws) => {
      if (new URL(ws.url()).pathname !== "/api/events") return;
      sockets.push(ws);
      ws.on("framereceived", ({ payload }) => {
        const frame = JSON.parse(payload);
        if (frame.topic === "sync") return;
        if (Object.keys(frame).sort().join(",") !== "id,topic") unexpected = true;
        if (expectedIds[frame.topic] === frame.id) seen.add(frame.topic);
      });
    });
    await p.goto(origin + "/messages/" + room.id);
    await p.getByRole("textbox", { name: "Message", exact: true }).waitFor();
    const receipts = { messages: [], docs: [], sheets: [] };
    const lastRequests = [];
    const cells = {},
      senders = {};
    const endpoints = {
      messages: chat + "/send",
      docs: document + "/updates",
      sheets: book + "/changes",
      calendar: meeting + "/respond",
    };
    await ctx.measure(
      "12 synchronized rounds of 64 writes, including Yjs encoding and the browser observer",
      async () => {
        for (let t = 0; t < rounds; t++) {
          const work = actors.flatMap((actor, i) => {
            const token = label(t, i);
            senders[token] = actor.id;
            cells[address(t, i)] = token;
            const bodies = {
              messages: { clientId: randomUUID(), identity: "self", body: token },
              docs: readers[i].update(token),
              sheets: {
                mutationId: randomUUID(),
                tabId,
                expectedRevision: revision,
                cells: [{ address: address(t, i), input: token }],
              },
              calendar: { expectedRevision: 1, expectedResponse: answer(t - 1, i), response: answer(t, i) },
            };
            if (t === rounds - 1) lastRequests.push({ actor, bodies });
            return topics.map(async (topic) => {
              const start = performance.now();
              const { result } = await post(actor, endpoints[topic], bodies[topic]);
              times[topic].push(performance.now() - start);
              if (topic === "messages") receipts.messages.push(result.seq);
              else if (topic !== "calendar") receipts[topic].push(result.revision);
              else if (result.guests.find((g) => g.id === actor.id)?.response !== answer(t, i))
                throw Error("Incorrect response in calendar receipt.");
            });
          });
          await together(work);
        }
      },
    );
    for (const topic of topics)
      await ctx.assert(
        topic + " HTTP milliseconds " + JSON.stringify(metrics(times[topic])),
        times[topic].length,
        total,
      );
    for (const [topic, start] of [
      ["messages", 0],
      ["docs", initial.revision],
      ["sheets", revision],
    ])
      await ctx.assert(
        topic + " returned each serial position once",
        receipts[topic].sort(byNumber),
        positions(start),
      );
    await together(
      lastRequests.flatMap(({ actor, bodies }) =>
        topics.map((topic) =>
          post(actor, endpoints[topic], bodies[topic], topic === "calendar" ? [409] : [200]),
        ),
      ),
    );
    const history = [];
    for (let page = 0; page < Math.ceil(total / 60); page++) {
      const older = await get(chat + (history.length ? "?before=" + history[0].seq : ""));
      history.unshift(...older.items);
    }
    await ctx.assert(
      "Reload all group pages after retries, verifying every position, sender and text",
      [
        history.map((m) => m.seq).join(","),
        new Set(history.map((m) => m.body)).size,
        history.every((m) => senders[m.body] === m.senderId),
      ],
      [positions(0).join(","), total, true],
    );
    await p
      .locator(".im-row")
      .filter({ hasText: history.at(-1).body })
      .waitFor();
    await ctx.assert(
      "The live browser saw only object hints for all four records on the same connection",
      [sockets.length, [...seen].sort(), unexpected],
      [1, [...topics].sort(), false],
    );
    // The sync API returns the Yjs snapshot, while the semantic read returns plain text.
    const [result, projection] = await together([get(document + "?since=0"), get(document)]);
    const merged = new Y.Doc();
    Y.applyUpdate(merged, Buffer.from(result.snapshot, "base64"));
    const text = merged.getXmlFragment("default").get(0).get(0).toString();
    merged.destroy();
    await ctx.assert(
      "Independent Yjs clients merged exactly once and the snapshot matches the text projection",
      [
        result.revision,
        projection.revision === result.revision && projection.text === text,
        text.length,
        text.match(/\[\d{3}\]/g)?.sort(),
      ],
      [initial.revision + total, true, 2 + 5 * total, Object.keys(senders).sort()],
    );
    const saved = await get(book + "?since=" + revision);
    await ctx.assert(
      "Sheet delta preserved every disjoint cell despite sharing a base revision",
      [
        saved.revision,
        saved.full,
        saved.cells.length,
        saved.cells.every((c) => cells[c.address] === c.input),
        new Set(saved.cells.map((c) => c.address)).size,
      ],
      [revision + total, false, total, true, total],
    );
    const replies = (await get(meeting)).guests;
    await ctx.assert(
      "Stale response retries left the final choice of each attendee unchanged",
      ids.map((id) => replies.find((g) => g.id === id)?.response),
      ids.map((_, i) => answer(rounds - 1, i)),
    );
    const collision = await together(
      actors.map((actor, i) =>
        post(
          actor,
          endpoints.sheets,
          {
            tabId,
            expectedRevision: saved.revision,
            mutationId: randomUUID(),
            cells: [{ address: "Z1", input: String(i) }],
          },
          [200, 409],
        ),
      ),
    );
    const final = await get(book + "?since=" + saved.revision);
    await ctx.assert(
      "A conflicting update yields one winner, explicit conflicts and one persisted change",
      [
        collision.filter((r) => r.status === 409).length,
        final.revision,
        final.cells.map((c) => [c.address, c.input]),
      ],
      [writers - 1, saved.revision + 1, [["Z1", String(collision.findIndex((r) => r.status === 200))]]],
    );
  } finally {
    for (const reader of readers) reader.destroy();
    await p.goto("about:blank").catch(() => {});
    sql("BEGIN;" + targets.map((t) => "DELETE " + t + ";").join("") + removeSql + "COMMIT;");
  }
  await ctx.assert(
    "Retire every temporary actor, record and creation receipt",
    [remaining(), sql(targets.map((t) => "SELECT count(*) " + t + ";").join("")).split("\n")],
    ["0", targets.map(() => "0")],
  );
}
