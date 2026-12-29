export const USECASE = {
  name: "Send and resume an Orca Server conversation",
  description: "On an isolated local installation with Orca and an authenticated Codex CLI, switch the assistant to Orca, exchange a random code, run a read-only tool, reload, recall the code and stop a turn. Check live messages, history, attachments and provider isolation.",
};
export const META = {
  "id": "ats.chat.orca",
  "module": "chat/providers/orca",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "cost": "slow",
  "locks": [
    "write:chat-fixture"
  ],
  "affectedPaths": [
    "frontend/src/features/chat",
    "skill/recruitment-superpower/local-runtime/src/harness/orca"
  ],
  "statusReason": "Reviewed Run 20261229T022205Z-c01c377f round 4 plus production acceptance. All 23 assertions passed against real APIs and Orca, including focus after menu close, live tool and image replay, resume, interruption and return to Codex."
};
export const REQUIREMENTS = {};
export async function run(ctx) {
  const p = ctx.page;
  const events = [];
  p.on("websocket", socket => {
    const url = new URL(socket.url());
    if (url.pathname !== "/api/chat") return;
    socket.on("framereceived", ({payload}) => {
      const e = JSON.parse(String(payload));
      if (url.searchParams.get("agent") === "orca") events.push(e);
    });
  });
  const selector = p.getByRole("combobox", { name: "Agent", exact: true });
  const input = p.getByRole("textbox", { name: "Message input" });
  const button = name => p.getByRole("button", { name, exact: true });
  const stop = button("Stop generating");
  const answers = p.locator('[data-slot="aui_assistant-message-content"]');
  const wait = { timeout: 150000 };
  const code = "ORCA_" + Math.random().toString(36).slice(2, 10).toUpperCase();
  const send = async (text, expected, cancel = false) => {
    const first = events.length;
    await input.fill(text);
    await button("Send message").click();
    await stop.waitFor(wait);
    ctx.assert("Agent selector is locked during generation", await selector.isDisabled(), true);
    if (cancel) await stop.click();
    await stop.waitFor({ ...wait, state: "hidden" });
    const batch = events.slice(first);
    const terminal = batch.find(e => e.type === "done" || e.type === "error");
    ctx.assert("Orca turn status", terminal?.status || terminal?.message, cancel ? "interrupted" : "completed");
    if (!cancel) await answers.filter({ hasText: expected }).last().waitFor();
    return batch;
  };
  await p.goto(ctx.parameters.apiOrigin + "/talent");
  await button("Assistant").click();
  await input.waitFor(wait);
  await selector.click();
  const option = p.getByRole("option", { name: "Orca", exact: true });
  await option.waitFor();
  await p.keyboard.press("Escape");
  await option.waitFor({ state: "hidden" });
  await p.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Agent");
  ctx.assert("Escape restores the selector focus", await selector.evaluate(el => el === document.activeElement), true);
  await selector.click();
  await p.keyboard.press("End");
  await p.waitForFunction(() => document.activeElement?.textContent === "Orca");
  await p.keyboard.press("Enter");
  await p.waitForFunction(() => location.hash.includes("agent=orca"));
  await input.waitFor(wait);
  ctx.assert("Orca is ready", events.some(e => e.type === "ready" && e.canSend), true);
  ctx.assert("Native sessions stay scoped", events.filter(e => e.type === "threads")
    .every(e => e.threads.every(t => /^ats_[a-f0-9]{32}$/.test(t.id))), true);
  const first = await send("Reply with exactly " + code + ". Do not use tools.", code);
  ctx.assert("Reply arrived live", first.some(e => e.type === "message" &&
    e.message.role === "assistant" && e.message.content.some(part => part.text?.includes(code))), true);
  const id = new URLSearchParams(new URL(p.url()).hash.slice(1)).get("thread");
  ctx.assert("Orca owns the new session", /^ats_[a-f0-9]{32}$/.test(id), true);
  const tool = await send("Run the read-only command pwd once. Reply only with TOOL_OK and the code from my previous message.", "TOOL_OK");
  ctx.assert("Completed tool result arrived live", tool.some(e => e.type === "message" &&
    e.message.content.some(part => part.type === "tool-call" && part.result && !part.isError)), true);
  const file = p.waitForEvent("filechooser");
  await button("Add Attachment").click();
  await (await file).setFiles(ctx.parameters.chatImageFixture);
  await send("Name the three panel colors from left to right in English. Use only three words.", /red.*green.*blue/i);
  const mark = events.length;
  await p.reload();
  await input.waitFor(wait);
  await answers.filter({hasText:/red.*green.*blue/i}).last().waitFor(wait);
  const replay = events.slice(mark).filter(e => e.type === "historyItem" && e.threadId === id);
  ctx.assert("Exactly three user turns were restored", replay.filter(e => e.message.role === "user").length, 3);
  ctx.assert("Image restored from Orca", replay.some(e => e.message.role === "user" &&
    e.message.content.some(part => part.type === "image" && part.image.startsWith("data:image/png"))), true);
  ctx.assert("History contains the tool result", replay.some(e => e.message.content.some(part => part.type === "tool-call" && part.result)), true);
  await send("Return just RESUMED followed by the original code in my first message. No tools.", new RegExp("RESUMED.*" + code));
  ctx.assert("Continuation kept the same conversation", new URLSearchParams(new URL(p.url()).hash.slice(1)).get("thread"), id);
  await send("Write a long explanation of the water cycle. No tools.", "", true);
  await p.setViewportSize({width: 400, height: 830});
  await selector.click();
  ctx.assert("Orca remains reachable on a narrow screen", await option.isVisible(), true);
  await p.keyboard.press("Escape");
  await selector.click();
  await p.getByRole("option", {name:"Codex",exact:true}).click();
  await input.waitFor(wait);
  ctx.assert("Switching to Codex clears the Orca locator", new URL(p.url()).hash.includes(id), false);
  ctx.assert("No Orca reply remains in Codex", await answers.filter({hasText:code}).count(), 0);
}
