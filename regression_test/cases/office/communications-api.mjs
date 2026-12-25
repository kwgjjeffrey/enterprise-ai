import { randomUUID } from "node:crypto";
import { officeFixture } from "../../support/office-fixtures.mjs";
export const USECASE = {
  name: "Order, protect and reconcile group and direct messages",
  description:
    "Exercise a real private group under concurrent writes, stale membership edits, retries and read receipts. Confirm quotes, assistant attribution, search, attachments, reactions and removal never expose private history to other accounts. Delete only the created conversations and disposable contact.",
};
export const META = {
  "id": "ats.office.messages.api",
  "module": "office/messages",
  "surface": "integration",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "statusReason": "Reviewed Run 20261225T063049Z-cd871646 Round 1. All 38 assertions passed, including client ID visible to sender only, concurrent replay, denial after removal, and cleanup.",
  "effects": "isolated-write",
  "locks": [
    "write:office-unread"
  ],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "server/src/messages",
    "server/src/realtime.rs",
    "server/migrations/0041_messaging.sql",
    "server/migrations/0042_office_changes.sql",
    "semantic-assets/recruitment/api/messages"
  ]
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};
export async function run(ctx) {
  const { key, marker, sql, api, get, raw, addPerson, cleanPeople, cleanRooms } = officeFixture(ctx);
  const root = "/api/messages",
    viewer = "collaborator",
    outsider = "unrelated";
  const create = { kind: "group", clientId: randomUUID(), name: marker + " 研发", memberIds: [key(viewer)] };
  const check = (name, actual, expected) => ctx.assert(name, actual, expected);
  const status = async (name, method, path, data, role, want, headers) =>
    check(name, (await raw(method, path, data, role, headers)).status, want);
  try {
    await status("Anonymous inbox denied", "GET", root, undefined, null, 401);
    const person = addPerson("Direct contact");
    const direct = await Promise.all(
      Array.from({ length: 5 }, () =>
        api("POST", root, { kind: "direct", clientId: randomUUID(), memberIds: [person] }),
      ),
    );
    await check(
      "One room per direct pair",
      [new Set(direct.map((d) => d.id)).size, direct.filter((d) => d.created).length],
      [1, 1],
    );
    await status(
      "Direct chat requires a different account",
      "POST",
      root,
      { kind: "direct", clientId: randomUUID(), memberIds: [key("owner")] },
      "owner",
      400,
    );
    const { id } = await api("POST", root, create),
      path = root + "/" + id;
    const send = (values = {}, who) =>
      api("POST", path + "/send", { body: marker, identity: "self", clientId: randomUUID(), ...values }, who);
    const history = (role = "owner", query = "") => get(path + query, role);
    await check("Creation retry returns the same group", (await api("POST", root, create)).id, id);
    await status(
      "Reused creation id cannot select another group",
      "POST",
      root,
      { ...create, name: marker + " different" },
      "owner",
      409,
    );
    await check(
      "Inboxes enforce membership",
      [
        (await get(root, viewer)).rooms.some((r) => r.id === id),
        (await get(root, outsider)).rooms.some((r) => r.id === id),
      ],
      [true, false],
    );
    await status("Outsider history denied", "GET", path, undefined, outsider, 404);
    await status(
      "Foreign web origin denied",
      "POST",
      path + "/send",
      { clientId: randomUUID(), identity: "self", body: marker },
      "owner",
      403,
      { Origin: "https://invalid.example.test" },
    );
    await status(
      "Posting as assistant requires session",
      "POST",
      path + "/send",
      { clientId: randomUUID(), body: marker, identity: "agent" },
      "owner",
      400,
    );
    await status(
      "Actor cannot be assigned in request",
      "POST",
      path + "/send",
      { clientId: randomUUID(), body: marker, identity: "self", senderId: key(viewer) },
      "owner",
      422,
    );
    const baseline = (await get(root + "/unread", viewer)).count;
    const bytes = Buffer.from("Private document " + marker + " 研发");
    const payload = {
      clientId: randomUUID(),
      body: "研发 " + "%_ " + marker,
      attachment: { name: marker + "财务.txt", data: bytes.toString("base64") },
    };
    const sent = await Promise.all(Array.from({ length: 6 }, () => send(payload)));
    const first = sent[0];
    await check(
      "Only the sender can use the original client ID to reconcile an uncertain delivery",
      [(await history()).items[0].clientId, (await history(viewer)).items[0].clientId],
      [payload.clientId, null],
    );
    await check(
      "Concurrent send retries create exactly one row",
      [new Set(sent.map((r) => r.id)).size, first.seq],
      [1, 1],
    );
    await status(
      "Ambiguous retry with different text fails",
      "POST",
      path + "/send",
      { ...payload, body: marker, identity: "self" },
      "owner",
      409,
    );
    await check("Unmuted count advances", (await get(root + "/unread", viewer)).count, baseline + 1);
    await api("PUT", path + "/preferences", { pinned: true, muted: true }, viewer);
    await check(
      "Per-member preferences affect aggregate badge",
      (await get(root + "/unread", viewer)).count,
      baseline,
    );
    const file = path + "/items/" + first.id + "/file";
    const response = await raw("GET", file, undefined, viewer);
    await check(
      "File downloads are scoped and cannot render inline",
      [
        response.status,
        response.headers.get("content-type"),
        response.headers.get("x-content-type-options"),
        Buffer.compare(Buffer.from(await response.arrayBuffer()), bytes),
      ],
      [200, "application/octet-stream", "nosniff", 0],
    );
    await status("Attachment denied for outsider", "GET", file, undefined, outsider, 404);
    const search = (q, role) => get(root + "/search?" + new URLSearchParams({ q, roomId: id }), role);
    await check(
      "Literal punctuation and Chinese file names are searchable",
      [
        (await search("%_")).items.length,
        (await search("财务", viewer)).items.length,
        (await search(marker, outsider)).items.length,
      ],
      [1, 1, 0],
    );
    const origin = { agent: "codex", threadId: randomUUID() };
    const assistant = await send({ body: "Assistant " + marker, replyTo: first.id, origin, identity: "agent" });
    await send({ origin, body: "Delegated " + marker });
    const own = await history(),
      peer = await history(viewer);
    await check(
      "Both identities retain the sender's native origin",
      own.items.slice(1).map((m) => [m.senderId, m.identity, m.threadId, m.agent]),
      [
        [key("owner"), "agent", origin.threadId, "codex"],
        [key("owner"), "self", origin.threadId, "codex"],
      ],
    );
    await check(
      "Peers can see attribution without the native locator",
      [
        JSON.stringify(peer).includes(origin.threadId),
        JSON.stringify(await search(marker, viewer)).includes(origin.threadId),
        peer.items[1].reply.id,
      ],
      [false, false, first.id],
    );
    await status(
      "Quote cannot cross rooms",
      "POST",
      root + "/" + direct[0].id + "/send",
      { clientId: randomUUID(), body: marker, identity: "self", replyTo: first.id },
      "owner",
      404,
    );
    const changes = path + "/items/" + first.id;
    const edit = { body: "Edited " + marker, expectedRevision: 1 };
    await status("Only the author can edit", "PUT", changes, edit, viewer, 403);
    await api("PUT", changes, edit);
    await status("Stale edit rejected", "PUT", changes, edit, "owner", 409);
    await Promise.all(
      [1, 2, 3].map(() => api("PUT", changes + "/reaction", { reaction: "heart", active: true }, viewer)),
    );
    const delta = await history(viewer, "?sinceRevision=" + peer.revision);
    await check(
      "Deltas refresh both edited messages and quotes",
      [delta.delta, delta.items.length, delta.items[0].reactions, delta.items[1].reply.body],
      [true, 2, [{ reaction: "heart", count: 1, mine: true }], edit.body],
    );
    await api("PUT", changes, { body: "", expectedRevision: 2, remove: true });
    const recalled = (await history(viewer)).items;
    await check(
      "Recall erases body, reaction, file and quote",
      [
        recalled[0].body,
        recalled[0].reactions.length,
        recalled[0].attachment,
        recalled[1].reply.removed,
        recalled[1].reply.body,
      ],
      ["", 0, null, true, ""],
    );
    await status("File gone after recall", "GET", file, undefined, viewer, 404);
    const writes = [];
    for (let batch = 0; batch < 6; batch++)
      writes.push(
        ...(await Promise.all(
          Array.from({ length: 16 }, (_, i) =>
            send({ body: "Message " + (batch * 16 + i) + " " + marker }, i % 2 ? viewer : "owner"),
          ),
        )),
      );
    await check(
      "Concurrent writers serialize every position",
      writes.map((w) => w.seq).sort((a, b) => a - b),
      Array.from({ length: 96 }, (_, i) => 4 + i),
    );
    const newest = await history(viewer, "?sinceRevision=" + own.revision);
    await check(
      "Large gaps fall back to a complete bounded window",
      [newest.delta, newest.items.length, newest.items[0].seq, newest.items.at(-1).seq],
      [false, 60, 40, 99],
    );
    const prior = await history("owner", "?before=40"),
      around = await history("owner", "?around=" + assistant.seq);
    await check(
      "No duplicates or gaps across history cursors",
      [prior.items.length, prior.items.at(-1).seq, prior.later, around.items[1].id],
      [39, 39, true, assistant.id],
    );
    await status(
      "Invalid combined cursor is rejected",
      "GET",
      path + "?around=2&before=4",
      undefined,
      "owner",
      400,
    );
    await api("POST", path + "/read", { through: 99 }, viewer);
    await api("POST", path + "/read", { through: 2 }, viewer);
    await check("Receipts cannot regress", (await history()).members.find((m) => m.id === key(viewer)).readSeq, 99);
    const update = { name: marker + " team", memberIds: [key("evaluator")], expectedRevision: 1 };
    await status("Peer cannot change membership", "PUT", path, update, viewer, 403);
    await api("PUT", path, update);
    await status("Roster changes have a separate revision", "PUT", path, update, "owner", 409);
    await status("Removed member loses history", "GET", path, undefined, viewer, 404);
    await status(
      "Removed member cannot send",
      "POST",
      path + "/send",
      { clientId: randomUUID(), body: marker, identity: "self" },
      viewer,
      404,
    );
    await check(
      "Search follows revocation and new membership",
      [(await search(marker, viewer)).items.length, (await search(marker, "evaluator")).items.length],
      [0, 80],
    );
    await check("New member sees the latest history", (await history("evaluator")).lastSeq, 99);
  } finally {
    cleanRooms();
    cleanPeople();
    await check(
      "All owned chats cleaned up",
      sql("SELECT count(*) FROM message_rooms WHERE starts_with(name,'" + marker + "')"),
      "0",
    );
  }
}
