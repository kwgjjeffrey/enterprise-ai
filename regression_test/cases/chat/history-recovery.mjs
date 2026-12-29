import { randomUUID } from "node:crypto";
import { officeFixture } from "../../support/office-fixtures.mjs";

export const USECASE = {
  name: "Recover assistant history without dropping or replaying a rejected message",
  description: "Open a saved Messages thread. Delay and fail the history list, retry, reject a draft with an image and a real chat reference on old and new transports. Test a rejected first turn after native thread creation, an explicit retry, keyboard history and ambiguous disconnects. The local daemon frames are controlled to exercise failures without disturbing a running agent.",
};

export const META = {
  id: "ats.chat.history-recovery", module: "chat/history", surface: "gui", priority: "critical",
  origin: "bug", status: "active",
  statusReason: "Reviewed Run 20261227T043800Z-9cba1e05, round 20261227T045743Z-270e41e3. All 25 checks passed with isolated room cleanup, five successful image decodes and no transport diagnostics.",
  effects: "isolated-write", cost: "normal", locks: ["write:office-unread"],
  affectedPaths: ["frontend/src/features/chat", "frontend/src/components/assistant-ui", "skill/recruitment-superpower/local-runtime/src/codex.rs"],
};

export const REQUIREMENTS = { api: { state: "ready" }, database: { state: "migrated" }, fixtures: { state: "ready" } };

export async function run(ctx) {
  const p = ctx.page;
  const { origin, marker, key, api, cleanRooms } = officeFixture(ctx);
  const first = randomUUID(), second = randomUUID();
  const attempts = [];
  let mode = "slow", channel;
  await p.routeWebSocket(/^ws:\/\/127\.0\.0\.1:\d+\/api\/chat(?:\?|$)/, ws => {
    channel = ws;
    const emit = value => ws.send(JSON.stringify(value));
    ws.onMessage(raw => {
      const event = JSON.parse(raw), { threadId } = event;
      if (event.type === "list" && mode !== "slow") {
        if (mode === "failed") emit({ type: "listError", message: "History service unavailable" });
        else emit({ type: "threads", threads: [{ id: first, title: "History QA" }, { id: second, title: "Alternate QA" }] });
      }
      if (event.type === "read") {
        if (mode === "readFailed") return emit({ type: "historyError", threadId, message: "Could not read conversation." });
        const text = threadId === first ? "Restored QA" : "Other thread";
        emit({ type: "historyItem", threadId, message: { id: "answer", role: "assistant", content: [{ type: "text", text }] } });
        emit({ type: "historyDone", threadId });
      }
      if (event.type === "send") {
        attempts.push({ threadId, images: event.images.length, mentions: event.mentions?.length ?? 0 });
        if (mode === "legacy") return emit({ type: "error", message: "This ATS conversation could not be found." });
        if (mode === "rejected") return emit({ type: "error", code: "THREAD_UNAVAILABLE", message: "Conversation unavailable." });
        if (mode === "turnRejected") {
          emit({ type: "thread", id: second });
          return emit({ type: "error", message: "Could not start a turn." });
        }
        if (mode === "disconnect") return ws.close({ code: 1011, reason: "simulate a dropped connection" });
        emit({ type: "thread", id: threadId || second });
        emit({ type: "message", message: { id: "reply", role: "assistant", content: [{ type: "text", text: "Answer QA" }] } });
        emit({ type: "done", status: "completed" });
      }
    });
    emit({ type: "ready", authenticated: true, pageBridge: true, imageInput: true, objectView: true, referenceContext: true });
  });
  const button = name => p.getByRole("button", { name, exact: true });
  const editor = p.getByRole("textbox", { name: "Message input", exact: true });
  const title = p.locator(".chat-session-title"), panel = p.locator(".chat-history");
  const feedback = text => p.locator(".chat-feedback").filter({ hasText: text }).waitFor();
  const ready = () => p.waitForFunction(() => document.querySelector(".structured-prompt-editor")?.isContentEditable);
  const preview = async label => {
    await button("Preview test.png").click();
    const dialog = p.getByRole("dialog", { name: "Preview test.png" });
    await dialog.waitFor();
    const size = await dialog.locator("img").evaluate(async image => {
      await image.decode();
      return [image.naturalWidth, image.naturalHeight];
    });
    ctx.assert(label + " can open and decode the original image", size, [1, 1]);
    await p.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  };
  const restored = () => p.getByText("Restored QA", { exact: true }).waitFor();
  const draft = async label => {
    await ready();
    await editor.filter({ hasText: "Unsaved draft" }).waitFor();
    ctx.assert(label, await p.locator('[data-slot="aui_user-message-root"]').count(), 0);
  };
  try {
    const { id } = await api("POST", "/api/messages", {
      name: marker + " continuity", kind: "group", memberIds: [key("collaborator")], clientId: randomUUID(),
    });
    await p.goto(origin + "/messages/" + id + "#thread=" + first);
    await editor.waitFor();
    await title.hover();
    await panel.getByText("Loading conversation…", { exact: true }).waitFor();
    ctx.assert("Pending list is not reported as empty", await p.getByText("No conversations yet.").count(), 0);
    channel.send(JSON.stringify({ type: "threads", threads: [] }));
    await feedback("unavailable on this device");
    ctx.assert("Missing link is not a new account", await p.getByText("No conversations yet.").count(), 0);
    await editor.click();
    await p.keyboard.insertText("Unsaved draft");
    await editor.press("Enter");
    await draft("Blocked turn stays in the composer");
    ctx.assert("No implicit substitution of another thread", attempts.length, 0);
    for (const [fault, text] of [["failed", "Could not load this conversation."], ["readFailed", "Could not read conversation."]]) {
      mode = fault;
      await button("Retry").click();
      await feedback(text);
      await draft(fault + " retained the text with no duplicate bubble");
    }
    mode = "legacy";
    await button("Retry").click();
    await restored();
    await button("Reference current chat").click();
    await p.locator(".prompt-reference").waitFor();
    const file = p.waitForEvent("filechooser");
    await button("Add Attachment").click();
    const buffer = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO3Z9rQAAAAASUVORK5CYII=", "base64");
    await (await file).setFiles({ name: "test.png", mimeType: "image/png", buffer });
    await preview("Initial draft");
    for (const transport of ["legacy", "rejected"]) {
      if (transport === "rejected") {
        mode = transport;
        await button("Retry").click();
        await restored();
      }
      await ready();
      await editor.press("Enter");
      await feedback("Not sent. Your draft was kept.");
      ctx.assert(transport + " rejected one attempt", attempts.length, transport === "legacy" ? 1 : 2);
      await draft(transport + " restored the rejected draft");
      await p.locator(".prompt-reference").waitFor();
      await preview(transport);
      ctx.assert(transport + " kept the linked target, reference and image", attempts.at(-1), { threadId: first, images: 1, mentions: 1 });
    }
    await p.setViewportSize({ width: 390, height: 844 });
    await button("Start a new chat").click();
    await draft("Explicit new chat carries the draft");
    await p.locator(".prompt-reference").waitFor();
    await preview("Transferred draft");
    ctx.assert("Opening a new chat does not send", attempts.length, 2);
    mode = "turnRejected";
    await editor.press("Enter");
    await feedback("Could not start a turn.");
    await draft("Creating a thread alone is not acceptance of a turn");
    await preview("Failed turn");
    ctx.assert("Explicit send uses a new thread with the original attachments", attempts[2], { threadId: null, images: 1, mentions: 1 });
    mode = "good";
    await editor.press("Enter");
    await p.getByText("Answer QA", { exact: true }).waitFor();
    ctx.assert("Retry reuses the created thread", attempts[3], { threadId: second, images: 1, mentions: 1 });
    await title.press("Enter");
    await panel.waitFor();
    await p.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    ctx.assert("Escape restores heading focus", await title.evaluate(el => el === document.activeElement), true);
    await title.press("Enter");
    await panel.getByRole("button", { name: "History QA", exact: true }).press("Enter");
    await panel.waitFor({ state: "hidden" });
    await restored();
    await ready();
    ctx.assert("Switching restores the right thread", new URLSearchParams(new URL(p.url()).hash.slice(1)).get("thread"), first);
    mode = "disconnect";
    await editor.click();
    await p.keyboard.insertText("Unconfirmed turn");
    await editor.press("Enter");
    await feedback("Check the conversation before sending again");
    mode = "good";
    await restored();
    await ready();
    await feedback("Check the conversation before sending again");
    ctx.assert("No replay on reconnect", attempts.length, 5);
  } finally {
    cleanRooms();
  }
}
