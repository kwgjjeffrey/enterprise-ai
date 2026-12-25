import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const USECASE = {
  name: "Edit, share and calculate a spreadsheet with another editor and the Agent",
  description:
    "Use an isolated signed-in owner on desktop and phone widths. Create a budget, edit formulas by hand and from the active page bridge, paste and format a range, verify keyboard editing, multi-sheet references, real-time peer edits, conflict resolution, export, import and trash recovery. Delete only this case’s workbooks.",
};
export const META = {
  "id": "ats.office.sheets.gui",
  "module": "office/sheets",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "locks": [],
  "cost": "normal",
  "affectedPaths": [
    "frontend/src/features/sheets",
    "frontend/src/components/omni",
    "frontend/src/lib/office-events.ts",
    "frontend/src/lib/pages",
    "server/src/sheets",
    "semantic-assets/recruitment/sheets"
  ],
  "statusReason": "Reviewed Run 20261225T022258Z-161315f7 Round 2. All 33 assertions passed, including rapid corner jumps and Escape. Checked the phone capture on A1, keyboard and peer edits, conflict/retry recovery, and cleanup."
};
export const REQUIREMENTS = { api: { state: "ready" }, database: { state: "ready" }, fixtures: { state: "ready" } };

export async function run(ctx) {
  const p = ctx.page,
    { databaseUrl, fixtureDirectory, apiOrigin } = ctx.parameters;
  p.setDefaultTimeout(10_000);
  const { origin, people } = JSON.parse(readFileSync(join(fixtureDirectory, "bindings.json"), "utf8"));
  const db = new URL(databaseUrl);
  if (
    origin !== apiOrigin ||
    new URL(origin).hostname !== "127.0.0.1" ||
    db.hostname !== "127.0.0.1" ||
    !db.pathname.startsWith("/ats_domain_")
  )
    throw Error("Use an isolated local database and API.");
  const marker = randomUUID().slice(0, 12),
    title = "Travel forecast " + marker,
    imported = "Uploaded " + marker;
  const receipts = new Set(),
    errors = [];
  const role = (role, name) => p.getByRole(role, { name, exact: true });
  const button = (name) => role("button", name),
    combo = (name) => role("combobox", name),
    field = (name) => role("textbox", name);
  const choose = async (label, value) => {
    await combo(label).click();
    await role("option", value).click();
  };
  const item = async (label, name) => {
    await button(label).click();
    await role("menuitem", name).click();
  };
  const cell = (address) => p.locator('[data-sheet-cell="' + address + '"]');
  const value = (address, text) => cell(address).filter({ hasText: text }).waitFor({ timeout: 9500 });
  const formula = p.locator("#sheet-formula-bar"),
    locator = field("Cell or range");
  const jump = async (range) => {
    await locator.fill(range);
    await locator.press("Enter");
  };
  const fits = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const post = async (path, command, expected = 200, method = "POST") => {
    const [response] = await Promise.all([
      p.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === method),
      command(),
    ]);
    if (response.status() !== expected)
      throw Error(path + " returned " + response.status() + " " + (await response.text()).slice(0, 180));
    return response.json();
  };
  const base = "/api/sheets";
  let path;
  const snapshot = async () => {
    const response = await p.request.get(origin + path);
    if (!response.ok()) throw Error("Could not load the saved workbook.");
    return response.json();
  };
  const peer = async (address, input) => {
    const book = await snapshot();
    const response = await fetch(origin + path + "/changes", {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        Cookie: "ats-session=" + people.collaborator.session,
      },
      body: JSON.stringify({
        expectedRevision: book.revision,
        tabId: book.tabs[0].id,
        mutationId: randomUUID(),
        cells: [{ address, input }],
      }),
    });
    if (!response.ok) throw Error("Peer write returned " + response.status());
  };
  p.on("request", (r) => {
    if (r.method() === "POST" && r.url() === origin + base) {
      const data = r.postDataJSON();
      if ([title, imported, "Team budget"].includes(data.title)) receipts.add(data.mutationId);
    }
  });
  p.on("pageerror", (e) => errors.push(e.message));
  // Isolate only the Assistant transport. Page registration, business logic,
  // authenticated requests, the formula worker and peer notifications are real.
  let channel;
  const pending = new Map();
  await p.routeWebSocket(/^ws:\/\/127\.0\.0\.1:\d+\/api\/chat(?:\?|$)/, (ws) => {
    channel = ws;
    ws.onClose(() => {
      if (channel === ws) channel = undefined;
    });
    ws.onMessage((raw) => {
      const e = JSON.parse(raw);
      if (e.type === "page.result") {
        pending.get(e.requestId)?.(e.result);
        pending.delete(e.requestId);
      }
      if (e.type === "list") ws.send(JSON.stringify({ type: "threads", threads: [] }));
    });
    ws.send(JSON.stringify({ type: "ready", authenticated: true, pageBridge: true }));
  });
  const invoke = async (params, ok = true) => {
    if (!channel) {
      await button("Ask assistant").click();
      for (let i = 0; i < 100 && !channel; i++) await p.waitForTimeout(50);
    }
    if (!channel) throw Error("No active Assistant page channel.");
    const asset = "recruitment/sheets/workbook",
      requestId = randomUUID();
    const response = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Workbook page invocation timed out.")), 15000);
      pending.set(requestId, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
    });
    channel.send(
      JSON.stringify({
        type: "page.invoke",
        requestId,
        request: {
          asset_path: asset,
          view: "main",
          method: params ? "apply_params" : "get_state",
          params: params ?? {},
          target: { origin, route: "/sheets/:id", handler: asset },
        },
      }),
    );
    const result = await response;
    if (result.ok !== ok) throw Error("Page result " + JSON.stringify(result).slice(0, 760));
    return result;
  };
  try {
    await p.setViewportSize({ width: 1440, height: 930 });
    await p.goto(origin + "/docs");
    await button("New spreadsheet").waitFor();
    await button("New document").waitFor();
    await ctx.screenshot("Shared Docs library");
    const created = await post(base, () => button("Team budget").click());
    path = base + "/" + created.id;
    const edit = (command, status) => post(path + "/changes", command, status);
    const structure = (label) => post(path + "/structure", () => button(label).click());
    await value("C6", "$7,790.00");
    await ctx.assert("A template opens without a naming prompt", await p.getByRole("dialog").count(), 0);
    await button("Rename Team budget").click();
    await p.locator("#sheet-name").fill(title);
    await structure("Rename");
    await cell("C6").click();
    await ctx.assert("Calculated total exposes the original formula", await formula.inputValue(), "=SUM(C2:C5)");
    await ctx.assert("Desktop workbook stays inside the shell", await fits(), true);
    await ctx.screenshot("Formatted budget with live total");
    await cell("A8").dblclick();
    await p.locator("#edit-A8").fill("Cancelled");
    await p.keyboard.press("Escape");
    await ctx.assert("Escape cancels a grid edit", await formula.inputValue(), "");
    await cell("A8").dblclick();
    await p.locator("#edit-A8").fill("Check");
    await edit(() => p.keyboard.press("Enter"));
    await value("A8", "Check");
    await jump("B8");
    await button("Paste values").click();
    await p.locator("#sheet-paste").fill("5\t=B8*2\n2\t\n8\t");
    await edit(() => button("Paste").click());
    await value("C8", /^10$/);
    await jump("C8:C10");
    await edit(() => button("Fill down").click());
    await value("C10", /^16$/);
    await edit(() => button("Currency").click());
    await value("C9", "$4.00");
    await edit(() => button("Undo").click());
    await value("C9", /^4$/);
    await edit(() => button("Redo").click());
    await value("C9", "$4.00");
    const first = (await invoke()).state;
    await ctx.assert(
      "Agent reads the active range and calculated display",
      [first.workbook.id, first.values.range, first.cells[2].input, first.cells[2].display],
      [created.id, "C8:C10", "=B10*2", "$16.00"],
    );
    const patch = await invoke({ range: "D8", input: "=SUM(C8:C10)" });
    await ctx.assert(
      "Agent mirrors a draft into the formula bar",
      [await formula.inputValue(), patch.state.values.input],
      ["=SUM(C8:C10)", "=SUM(C8:C10)"],
    );
    await ctx.assert(
      "An Agent draft never persists by itself",
      (await snapshot()).cells.some((c) => c.address === "D8"),
      false,
    );
    const saved = await invoke({ action: "save" });
    await value("D8", "30");
    const after = (await invoke()).state;
    await ctx.assert(
      "Agent save commits and recalculates the same workbook",
      [after.cells[0].display, saved.result.revision],
      ["$30.00", (await snapshot()).revision],
    );
    await invoke({ range: "A0" }, false);
    await invoke({ actingUser: people.collaborator.id }, false);
    await button("Close assistant").click();
    await cell("A11").click();
    await p.keyboard.type("Review");
    await ctx.assert(
      "Typing starts an inline edit without losing the first character",
      await p.locator("#edit-A11").inputValue(),
      "Review",
    );
    await edit(() => p.keyboard.press("Tab"));
    await value("A11", "Review");
    await ctx.assert("Tab moves the keyboard selection to the next column", await locator.inputValue(), "B11");
    await p.keyboard.press("Shift+ArrowDown");
    await ctx.assert("Shift extends the keyboard selection", await locator.inputValue(), "B11:B12");
    await p.keyboard.press("Escape");
    await jump("B8:C10");
    await edit(() => button("Sort A to Z").click());
    await value("B8", /^2$/);
    await value("C8", "$4.00");
    await ctx.assert(
      "Sorting adjusts relative references",
      (await snapshot()).cells.find((c) => c.address === "C8").input,
      "=B8*2",
    );
    await edit(() => button("Undo").click());
    await value("B8", /^5$/);
    await button("Find in sheet").click();
    await field("Find in sheet").fill("Check");
    await field("Find in sheet").press("Enter");
    await ctx.assert("Find moves the actual selection", await locator.inputValue(), "A8");
    await field("Find in sheet").press("Escape");
    // Copy into an in-memory DataTransfer so this test never changes the host clipboard.
    await jump("B8:C8");
    const copied = await cell("B8").evaluate((el) => {
      const clipboardData = new DataTransfer();
      el.dispatchEvent(new ClipboardEvent("copy", { clipboardData, bubbles: true, cancelable: true }));
      return Object.fromEntries(clipboardData.types.map((key) => [key, clipboardData.getData(key)]));
    });
    await ctx.assert("Copy exposes tab-separated formatted text", copied["text/plain"], "5\t$10.00");
    await cell("B11").click();
    await edit(() =>
      cell("B11").evaluate((el, data) => {
        const clipboardData = new DataTransfer();
        for (const [key, val] of Object.entries(data)) clipboardData.setData(key, val);
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
      }, copied),
    );
    await value("C11", "$10.00");
    await ctx.assert(
      "Internal paste preserves the formula with adjusted references",
      (await snapshot()).cells.find((c) => c.address === "C11").input,
      "=B11*2",
    );
    await button("Add worksheet").click();
    await p.locator("#sheet-name").fill("Summary");
    await structure("Add sheet");
    await role("tab", "Summary").and(p.locator('[aria-selected="true"]')).waitFor();
    await formula.fill("='Team budget'!D8*2");
    await edit(() => formula.press("Enter"));
    await value("A1", /^\$?60(?:\.00)?$/);
    await role("tab", "Team budget").click();
    await value("A8", "Check");
    await button("Share").click();
    await ctx.assert("Sharing requires a recipient", await button("Save access").isDisabled(), true);
    await combo("Collaborator").click();
    await field("Search people").fill("missing-" + marker);
    await p.getByText("No matching people", { exact: true }).waitFor();
    await field("Search people").fill("collaborator");
    await p
      .getByRole("option")
      .filter({ hasText: /collaborator/i })
      .click();
    await choose("Access", "Editor");
    await ctx.screenshot("Invite a workbook editor");
    await post(path + "/access", () => button("Save access").click(), 200, "PUT");
    await peer("B10", "18");
    await value("C10", "$36.00");
    await value("D8", "$50.00");
    await ctx.assert("Peer changes reach the workbook and recalculate", await cell("C10").textContent(), "$36.00");
    await cell("A8").click();
    await formula.fill("Local draft");
    await peer("A8", "Remote revision");
    await value("A8", "Remote revision");
    await ctx.assert("A live edit leaves the local draft intact", await formula.inputValue(), "Local draft");
    await edit(() => formula.press("Enter"), 409);
    await button("Review changes").click();
    await button("Use saved version").waitFor();
    await ctx.assert(
      "Both versions are visible before resolving",
      await p.locator(".sheet-review code").allTextContents(),
      ["Remote revision", "Local draft"],
    );
    await ctx.screenshot("Review overlapping edits");
    await button("Use saved version").click();
    await value("A8", "Remote revision");
    await ctx.assert("Discard only the conflicting local edit", await formula.inputValue(), "Remote revision");
    await cell("A9").click();
    await formula.fill("Owner choice");
    await peer("A9", "Peer choice");
    await value("A9", "Peer choice");
    await edit(() => formula.press("Enter"), 409);
    await button("Review changes").click();
    await edit(() => button("Keep my changes").click());
    await ctx.assert(
      "Keeping a reviewed edit is a fresh write",
      (await snapshot()).cells.find((c) => c.address === "A9").input,
      "Owner choice",
    );

    // Lose both attempts after the first response committed, then retry.
    const endpoint = origin + path + "/changes";
    const attempts = [];
    const loss = async (route) => {
      attempts.push(route.request().postDataJSON().mutationId);
      if (attempts.length === 1) await route.fetch();
      await route.abort("connectionreset");
    };
    await p.route(endpoint, loss);
    const prior = (await snapshot()).revision;
    await cell("A10").click();
    await formula.fill("Survives retry");
    await formula.press("Enter");
    await button("Retry").waitFor();
    await value("A10", "Survives retry");
    await ctx.assert(
      "Automatic retries reuse the original operation",
      [attempts.length, new Set(attempts).size],
      [2, 1],
    );
    await p.unroute(endpoint, loss);
    const retried = await edit(() => button("Retry").click());
    await ctx.assert(
      "Manual retry replays the committed receipt exactly once",
      [retried.revision, (await snapshot()).revision],
      [prior + 1, prior + 1],
    );
    await p.locator(".sheet-warning").waitFor({ state: "hidden" });
    await jump("AMJ100000");
    await cell("AMJ100000").waitFor();
    await ctx.assert(
      "Grid renders a bounded viewport at its far corner",
      (await p.locator("[data-sheet-cell]").count()) < 1500,
      true,
    );
    await jump("A1");
    await cell("A1").waitFor();
    const destinations = Array.from({ length: 12 }, (_, i) => (i % 2 ? "A1" : "AMJ100000"));
    const observed = [];
    for (const target of destinations) {
      await jump(target);
      await cell(target).waitFor();
      observed.push(await locator.inputValue());
    }
    await ctx.assert("Rapid name box jumps keep the latest virtual cell", observed, destinations);
    await locator.fill("c12");
    await locator.press("Escape");
    await ctx.assert("Escape abandons the address without moving the selection", await locator.inputValue(), "A1");
    await p.setViewportSize({ width: 390, height: 844 });
    await value("A8", "Remote revision");
    await ctx.assert("Phone workbook fits", await fits(), true);
    await ctx.screenshot("Phone spreadsheet");
    await button("Share").click();
    await button("Save access").waitFor();
    await ctx.assert("Phone sharing fits", await fits(), true);
    await ctx.screenshot("Phone sharing");
    await p.keyboard.press("Escape");
    await button("Save access").waitFor({ state: "hidden" });
    await p.setViewportSize({ width: 1440, height: 930 });
    await p.reload();
    await value("A8", "Remote revision");
    await role("tab", "Summary").click();
    await value("A1", /^\$?100(?:\.00)?$/);
    await ctx.assert("Cross-sheet formulas survive reload", await formula.inputValue(), "='Team budget'!D8*2");
    const [download] = await Promise.all([p.waitForEvent("download"), item("Workbook menu", "Download XLSX")]);
    const bytes = readFileSync(await download.path());
    await ctx.assert("XLSX export contains workbook bytes", bytes.subarray(0, 2).toString("utf8"), "PK");
    await item("Workbook menu", "Move to trash");
    await structure("Move to trash");
    await button("New spreadsheet").waitFor();
    await role("tab", "Archive").click();
    await field("Search documents").fill(marker);
    await p.getByText(title, { exact: true }).waitFor();
    await structure("Restore " + title);
    await value("A8", "Remote revision");
    await role("link", "Back to documents").click();
    await p.setViewportSize({ width: 390, height: 844 });
    await p.getByText(title, { exact: true }).waitFor();
    await ctx.assert("Phone spreadsheet library fits", await fits(), true);
    await ctx.screenshot("Phone library after restore");
    await p.setViewportSize({ width: 1440, height: 930 });
    await button("Import spreadsheet").click();
    await p.locator('input[type="file"]').setInputFiles({
      name: imported + ".xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: bytes,
    });
    const uploaded = await post(base, () => p.getByRole("dialog").getByRole("button", { name: "Import" }).click());
    await value("C10", "$36.00");
    await role("tab", "Summary").click();
    await value("A1", /^\$?100(?:\.00)?$/);
    await ctx.assert("XLSX import creates a separate workbook", uploaded.id !== created.id, true);
    await ctx.assert("No browser exceptions", errors, []);
  } catch (error) {
    await ctx.screenshot("Workbook failure");
    if (errors.length) throw Error(error.message + " · " + errors.join(" · "));
    throw error;
  } finally {
    const ids = [...receipts];
    if (!/^[a-z0-9._-]+$/.test(people.owner.id) || ids.some((id) => !/^[0-9a-f-]{36}$/.test(id)))
      throw Error("Invalid test receipt.");
    if (ids.length)
      execFileSync("psql", [
        databaseUrl,
        "-XAtq",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        "DELETE FROM sheet_workbooks WHERE owner_id='" +
          people.owner.id +
          "' AND created_by_mutation IN ('" +
          ids.join("','") +
          "')",
      ]);
  }
}
