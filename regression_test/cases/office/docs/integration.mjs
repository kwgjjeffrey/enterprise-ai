import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { docsFixture } from "../../../support/office-docs.mjs";

export const USECASE = {
  name: "Coedit a private document and recover an exact version",
  description:
    "Use isolated owner, editor, viewer and unrelated accounts. Merge concurrent Yjs clients through the real API, verify projection, cursor and comment identity, exercise conflicts, replay history across a checkpoint, restore, archive and revoke. Remove the case-owned document.",
};
export const META = {
  "id": "ats.office.docs.api",
  "module": "office/docs",
  "surface": "integration",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "locks": [],
  "cost": "normal",
  "requires": [],
  "affectedPaths": [
    "server/src/documents",
    "server/migrations/0038_documents.sql",
    "server/migrations/0045_document_comment_positions.sql",
    "semantic-assets/recruitment/api/docs"
  ],
  "statusReason": "Reviewed Run 20261225T002917Z-ecc20c7e Round 8 with 22 assertions, including viewer cursor IDs, malformed endpoints, retry mismatch, generation restore and cleanup."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};

export async function run(ctx) {
  const Y = createRequire(new URL("../../../../frontend/package.json", import.meta.url))("yjs");
  const { api, key, title, cleanup } = docsFixture(ctx);
  const create = { title, text: "👩‍💻 计划\nSecond line", operationId: key };
  try {
    await api("GET", "", undefined, null, 401);
    const initial = await api("POST", "", create);
    const path = "/" + initial.id;
    const read = (suffix = "", actor, expected) => api("GET", path + suffix, undefined, actor, expected);
    const edit = (kind, expectedRevision, fields = {}, actor, expected) =>
      api("PUT", path, { kind, expectedRevision, ...fields }, actor, expected);
    const share = (userId, role, expectedAccessRevision, actor, expected) =>
      api("PUT", path + "/members", { userId, role, expectedAccessRevision }, actor, expected);

    await ctx.assert("Lost creation reply is safe to retry", (await api("POST", "", create)).id, initial.id);
    await read("", "unrelated", 404);
    await read("/versions", "unrelated", 404);
    await ctx.assert(
      "Search never discloses a private body",
      (await api("GET", "?q=" + key, undefined, "unrelated")).items,
      [],
    );
    await share("collaborator", "editor", 1);
    await share("evaluator", "viewer", 1, "owner", 409);
    await share("evaluator", "viewer", 2);
    await share("unrelated", "viewer", 3, "collaborator", 403);
    await edit("append", 1, { text: "not allowed" }, "evaluator", 403);
    await ctx.assert("Viewer reads the same semantic text", (await read("", "evaluator")).text, create.text);
    const snapshot = await read("?since=0");
    const copy = () => {
      const client = new Y.Doc();
      Y.applyUpdate(client, Buffer.from(snapshot.snapshot, "base64"));
      return client;
    };
    const delta = (apply) => {
      const doc = copy();
      const vector = Y.encodeStateVector(doc);
      const root = doc.getXmlFragment("default");
      apply(root.get(0).get(0), root.get(1).get(0));
      const update = Buffer.from(Y.encodeStateAsUpdate(doc, vector)).toString("base64");
      doc.destroy();
      return { generation: snapshot.generation, since: snapshot.revision, operationId: randomUUID(), update };
    };
    const send = (body, actor, expected) => api("POST", path + "/updates", body, actor, expected);
    const a = delta((first) => first.insert(first.length, " approved", { bold: {} }));
    const b = delta((_, second) => second.insert(0, "Review "));
    await send(a, "evaluator", 403);
    await send({ ...a, update: "not-base64" }, "owner", 400);
    await send(
      delta((first) => first.insert(0, "Link", { link: { href: "invalid" } })),
      "owner",
      400,
    );
    const replies = await Promise.all([send(a), send(b, "collaborator")]);
    await ctx.assert(
      "Concurrent independent edits each commit once",
      replies.map((x) => x.revision).sort(),
      [2, 3],
    );
    await ctx.assert("Replayed operation yields the current state", (await send(a)).revision, 3);
    await ctx.assert(
      "Repeated Yjs update is a no-op",
      (await send({ ...a, operationId: randomUUID() })).revision,
      3,
    );
    await send({ ...a, update: b.update }, "owner", 409);
    const merged = "👩‍💻 计划 approved\nReview Second line";
    await ctx.assert("Unicode and both edits survive the server projection", (await read()).text, merged);
    const catchup = await read("?since=1&generation=1", "evaluator");
    const reader = copy();
    for (const update of catchup.updates.reverse()) Y.applyUpdate(reader, Buffer.from(update, "base64"));
    const rich = reader.getXmlFragment("default").toString();
    await ctx.assert(
      "Late reader converges out of order with rich text",
      rich.includes("<bold> approved</bold>") && rich.includes("Review Second"),
      true,
    );
    const second = reader.getXmlFragment("default").get(1).get(0);
    const position = {
      anchor: Y.createRelativePositionFromTypeIndex(second, "Review ".length, 0),
      head: Y.createRelativePositionFromTypeIndex(second, second.length, -1),
    };
    reader.destroy();

    const cursor = {
      clientId: 81,
      generation: 1,
      position: { anchor: { tname: "default" }, head: { tname: "default" } },
    };
    const presence = (body, actor, expected) => api("PUT", path + "/presence", body, actor, expected);
    await presence(cursor, "collaborator");
    await presence(cursor, "owner", 409);
    const participants = (await presence({ ...cursor, clientId: 82 })).participants;
    await ctx.assert(
      "Cursor identity comes from the signed session",
      participants.map((p) => p.userId),
      ["collaborator"],
    );
    const note = { body: "Confirm the date.", quote: "Second line", operationId: randomUUID() };
    const comment = { ...note, generation: 1, position };
    const post = (body, actor = "collaborator", expected) =>
      api("POST", path + "/comments", body, actor, expected);
    await post(comment, "evaluator", 403);
    await post({ ...comment, actorId: "owner" }, "collaborator", 422);
    await post({ ...note, position }, "collaborator", 400);
    await post({ ...comment, position: { ...position, head: { user: "other" } } }, "collaborator", 400);
    await post({ ...comment, quote: " " }, "collaborator", 400);
    const posted = await post(comment);
    await post({ ...comment, position: cursor.position }, "collaborator", 409);
    await ctx.assert("Posting a comment is idempotent", (await post(comment)).id, posted.id);
    const saved = (await read("/comments", "evaluator")).items[0];
    await ctx.assert(
      "The viewer receives the same Yjs selection",
      [saved.generation, saved.position.anchor.item.clock, saved.position.head.item.clock],
      [1, position.anchor.item.clock, position.head.item.clock],
    );
    await ctx.assert(
      "A comment has the editor's verified identity",
      (await read("/comments")).items[0].actorId,
      "collaborator",
    );
    await api("PUT", path + "/comments/" + posted.id, { resolved: true });
    await ctx.assert("Resolved comments leave the open count", (await read()).commentCount, 0);

    await edit("rename", 1, { title: "Stale" }, "owner", 409);
    await edit("rename", 3, { title: title + " review" });
    await edit("replaceText", 4, { find: "计划", text: "进展" }, "collaborator");
    const expectedBody = merged.replace("计划", "进展");
    await ctx.assert("An exact edit after a multi-unit character is safe", (await read()).text, expectedBody);
    await ctx.assert(
      "Creation retry survives later title changes",
      (await api("POST", "", create)).id,
      initial.id,
    );
    for (let n = 5; n < 67; ++n) await edit("append", n, { text: "Line " + n });
    const historical = await read("/versions?revision=65&snapshot=true");
    await ctx.assert(
      "Checkpoint replay includes the intended last line only",
      historical.text.endsWith("Line 64"),
      true,
    );
    const versions = await read("/versions");
    const older = await read("/versions?before=" + versions.items.at(-1).revision);
    await ctx.assert(
      "Paginated history contains each revision once",
      [...versions.items, ...older.items].map((item) => item.revision),
      Array.from({ length: 67 }, (_, i) => 67 - i),
    );
    await ctx.assert(
      "Very old replicas get one snapshot",
      Boolean((await read("?since=1&generation=1")).snapshot),
      true,
    );
    await edit("replace", 67, { text: "Replacement" });
    await send({ ...a, operationId: randomUUID() }, "collaborator", 409);
    await edit("restore", 68, { version: 5 });
    const restored = await read();
    await ctx.assert(
      "Restoration creates a new generation with the exact historical title and body",
      [restored.generation, restored.title, restored.text],
      [3, title + " review", expectedBody],
    );
    const restoredDoc = new Y.Doc();
    Y.applyUpdate(restoredDoc, Buffer.from((await read("?since=0")).snapshot, "base64"));
    await ctx.assert(
      "Restoration preserves marks",
      restoredDoc.getXmlFragment("default").toString().includes("<bold> approved</bold>"),
      true,
    );
    restoredDoc.destroy();
    await post({ ...comment, operationId: randomUUID() }, "collaborator", 409);
    const oldComment = (await read("/comments")).items[0];
    await ctx.assert(
      "A restore preserves the quote and the original generation",
      [oldComment.quote, oldComment.generation],
      [note.quote, 1],
    );

    await edit("archive", 69, {}, "collaborator", 403);
    await edit("archive", 69);
    await read("", "collaborator", 404);
    await ctx.assert(
      "Only owner can access the archive",
      (await api("GET", "?scope=archived&q=" + key)).items.map((item) => item.id),
      [initial.id],
    );
    await edit("reopen", 70);
    await share("collaborator", "remove", 3);
    await read("", "collaborator", 404);
    await read("/versions", "collaborator", 404);
    await edit("append", 71, { text: "Not shared" }, "collaborator", 404);
    await api("POST", "", { ...create, text: "Different" }, "owner", 409);
    await api("POST", path + "/comments", { ...note, body: "Original" });
    await api("POST", path + "/comments", { ...note, body: "Different" }, "owner", 409);
  } finally {
    cleanup();
  }
}
