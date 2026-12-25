import { randomUUID } from "node:crypto";

export const USECASE = {
  name: "Calendar views, live invitations, shared editor and Agent",
  description:
    "Exercise the signed-in Calendar with real organizer and guest accounts. Verify all views, calendar controls, shared Agent draft, durable saves, live RSVP delivery, single-date cancellation, stale write protection, narrow layout and scoped cleanup.",
};
export const META = {
  "id": "ats.office.calendar.gui",
  "module": "office/calendar",
  "surface": "gui",
  "priority": "critical",
  "origin": "requirement",
  "status": "active",
  "effects": "isolated-write",
  "locks": [
    "write:calendar-test-schedule"
  ],
  "cost": "normal",
  "affectedPaths": [
    "frontend/src/features/calendar",
    "frontend/src/components/omni",
    "frontend/src/lib/office-events.ts",
    "server/src/calendar",
    "semantic-assets/recruitment/calendar"
  ],
  "statusReason": "Reviewed Run 20261225T013009Z-ea1ef920 Round 8. All 65 assertions passed. Direct edit and off-hours occurrence captures show the right date and time after the DST change. Explicit browsing, cancellation, stale update, retry and owned cleanup also passed."
};
export const REQUIREMENTS = {
  api: { state: "ready" },
  database: { state: "migrated" },
  fixtures: { state: "ready" },
};
export async function run(ctx) {
  const p = ctx.page,
    origin = ctx.resources.api.origin;
  const token = randomUUID(),
    marker = token.replaceAll("-", "").slice(0, 12);
  const notes = "Prepare the release agenda\n设计进展 · 計画 · 일정 🚀";
  const pageErrors = [];
  p.on("pageerror", (error) => pageErrors.push(error.message));
  const base = "/api/calendar/events",
    receipts = new Set();
  const date = "2027-03-08",
    zone = "America/New_York";
  const url = origin + "/calendar?date=" + date + "&zone=" + encodeURIComponent(zone) + "&mode=month";
  const slot = { startDate: date, endDate: date, startTime: "09:00", endTime: "10:00", timeZone: zone };
  const role = (role, name) => p.getByRole(role, { name, exact: true });
  const button = (name) => role("button", name);
  const combo = (name) => role("combobox", name);
  const field = (name) => role("textbox", name);
  const option = (name) => role("option", name);
  const meeting = (name) =>
    p.locator(".cal-viewport .cal-meeting:not(.cal-selection)").filter({ hasText: name }).first();
  const exact = (text) => p.getByText(text, { exact: true });
  const fits = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const api = async (path, method = "GET", data, expected = 200) => {
    const r = await p.request.fetch(origin + path, { method, data, headers: { Origin: origin } });
    await ctx.assert(method + " " + path, r.status(), expected);
    return r.json();
  };
  const peer = async (operation, ...params) => {
    const response = await ctx.command("Calendar fixture " + operation, "python3", [
      "regression_test/support/calendar_gui.py",
      operation,
      "--marker",
      token,
      "--database-url",
      ctx.parameters.databaseUrl,
      "--api-origin",
      origin,
      "--fixture-directory",
      ctx.resources.fixtures.directory,
      ...params,
    ]);
    if (response.code !== 0) throw new Error("Calendar fixture " + operation + " failed");
    return JSON.parse(response.stdout);
  };
  const choose = async (label, name) => {
    await combo(label).click();
    await option(name).click();
  };
  const saved = async (label, path, method, expected) => {
    const response = p.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === method);
    await button(label).click();
    const r = await response;
    await ctx.assert("Visible " + label, r.status(), expected);
    return r.json();
  };
  p.on("request", (r) => {
    if (r.method() === "POST" && r.url() === origin + base) {
      const { requestId, title } = r.postDataJSON();
      if (requestId && title.endsWith(marker)) receipts.add(requestId);
    }
  });
  // The page transport is isolated. The real registration, page controller,
  // access checks, API and authenticated live event socket all remain active.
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
  const invoke = async (page, params, shouldSucceed = true) => {
    if (await button("Ask assistant").isVisible()) {
      await button("Ask assistant").click();
      for (let i = 0; i < 80 && !channel; i++) await p.waitForTimeout(50);
    }
    if (!channel) throw new Error("No Assistant page channel");
    const asset = "recruitment/calendar/" + page,
      route = page === "event" ? "/calendar/event" : "/calendar";
    const requestId = randomUUID();
    const response = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Calendar page invocation timed out")), 15000);
      pending.set(requestId, (r) => {
        clearTimeout(timer);
        resolve(r);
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
          target: { origin, route, handler: asset },
        },
      }),
    );
    const result = await response;
    if (result.ok !== shouldSucceed)
      throw new Error("Unexpected " + page + " invocation result " + JSON.stringify(result).slice(0, 800));
    return result;
  };
  try {
    const peerEvent = await peer("invite");
    const ownTitle = "Strategy review · " + marker;
    const own = await api(
      base,
      "POST",
      { ...slot, title: ownTitle, color: "blue", location: "Room 4A" },
      201,
    );
    const moved = await api(
      base,
      "POST",
      {
        ...slot,
        title: "Launch prep · " + marker,
        color: "rose",
        startDate: "2027-03-09",
        endDate: "2027-03-09",
        startTime: "13:00",
        endTime: "14:00",
      },
      201,
    );
    await api(
      base,
      "POST",
      {
        title: "Quarterly offsite · " + marker,
        allDay: true,
        startDate: "2027-03-16",
        endDate: "2027-03-18",
        timeZone: zone,
        color: "violet",
      },
      201,
    );
    await p.setViewportSize({ width: 1440, height: 970 });
    await p.goto(url);
    await meeting(ownTitle).waitFor();
    await ctx.screenshot("Calendar month with invitations");
    await ctx.assert("Desktop calendar fits the workspace", await fits(), true);
    await combo("Calendar view").click();
    await option("Week").waitFor();
    await p.keyboard.press("Escape");
    await combo("Calendar view").and(p.locator(":focus")).waitFor();
    await ctx.assert(
      "Escape restores calendar view focus",
      await combo("Calendar view").evaluate((el) => el === document.activeElement),
      true,
    );
    await choose("Calendar view", "Week");
    await p.locator(".fc-timeGridWeek-view").waitFor();
    await meeting(ownTitle).waitFor();
    await ctx.screenshot("Time grid with invitation");
    const selectSlot = async (day, hour) => {
      const column = await p.locator('.fc-timegrid-col[data-date="2027-03-' + day + '"]').boundingBox();
      const lane = await p.locator('.fc-timegrid-slot-lane[data-time="' + hour + ':00:00"]').boundingBox();
      await p.mouse.click(column.x + column.width / 2, lane.y + 4);
    };
    await selectSlot("08", "11");
    await p.locator(".cal-selection").first().waitFor();
    await p.locator("#cal-edit-title").fill("Draft from the grid");
    await selectSlot("12", "12");
    await p
      .locator('.fc-timegrid-col[data-date="2027-03-12"] .cal-selection')
      .filter({ hasText: "Draft from the grid" })
      .waitFor();
    await ctx.assert(
      "Picking a new slot keeps the unsaved title",
      [await p.locator("#cal-edit-title").inputValue(), await combo("Start time hour (24-hour)").innerText()],
      ["Draft from the grid", "12"],
    );
    await ctx.screenshot("A new time selected on the calendar before saving");
    await button("Cancel").click();
    await button("Leave anyway").click();
    await p.locator(".cal-selection").first().waitFor({ state: "hidden" });
    const drag = async (source, deltaX, deltaY) => {
      const bounds = await source.boundingBox();
      if (!bounds) throw new Error("Calendar drag target is missing.");
      const x = bounds.x + bounds.width / 2,
        y = bounds.y + bounds.height / 2;
      await p.mouse.move(x, y);
      await p.mouse.down();
      await p.mouse.move(x + deltaX, y + deltaY, { steps: 12 });
      await p.mouse.up();
    };
    const from = await p.locator('.fc-timegrid-col[data-date="2027-03-09"]').boundingBox();
    const to = await p.locator('.fc-timegrid-col[data-date="2027-03-10"]').boundingBox();
    const rescheduled = () =>
      p.waitForResponse((r) => r.request().method() === "PUT" && r.url().endsWith(base + "/" + moved.id));
    const changed = rescheduled();
    await drag(meeting(moved.title), to.x - from.x, 0);
    const shifted = await (await changed).json();
    await ctx.assert(
      "Dragging a meeting moves it to the intended local date",
      [shifted.startDate, shifted.startTime, shifted.revision],
      ["2027-03-10", "13:00", 2],
    );
    await exact("Event rescheduled.").waitFor();
    await p
      .locator('.fc-timegrid-col[data-date="2027-03-10"] .fc-event-resizable')
      .filter({ hasText: moved.title })
      .waitFor();
    await meeting(moved.title).hover();
    const resized = rescheduled();
    await drag(meeting(moved.title).locator(".fc-event-resizer-end"), 0, 30);
    const longer = await (await resized).json();
    await ctx.assert(
      "Resizing persists the new half-hour boundary",
      [longer.endDate, longer.endTime, longer.revision],
      ["2027-03-10", "14:30", 3],
    );
    const previousSchedule = p.url();
    await p.goto(origin + "/calendar/event?id=" + moved.id + "&zone=" + encodeURIComponent(zone));
    const linked = p.locator('.fc-timegrid-col[data-date="2027-03-10"] .cal-selection');
    await linked.waitFor();
    await ctx.assert(
      "A direct edit link shows the selected time in the event's week",
      [await field("Event title").inputValue(), await linked.locator("strong").innerText()],
      [moved.title, moved.title],
    );
    await ctx.screenshot("Direct edit link locates the rescheduled meeting");
    await button("Next period").click();
    await p.locator('.fc-timegrid-col[data-date="2027-03-17"]').waitFor();
    await field("Event title").fill(moved.title + " updated");
    await field("Event title").blur();
    await ctx.assert("Editing the title preserves manual week navigation", await linked.count(), 0);
    await button("Previous period").click();
    await linked.getByText(moved.title + " updated", { exact: true }).waitFor();
    await field("Event title").fill(moved.title);
    await button("Close event editor").click();
    await button("Close event").waitFor();
    await p.goto(previousSchedule);
    await meeting(ownTitle).waitFor();
    await choose("Calendar view", "Day");
    await p.locator(".fc-timeGridDay-view").waitFor();
    await meeting(ownTitle).waitFor();
    await choose("Calendar view", "Agenda");
    await p.locator(".fc-listMonth-view").waitFor();
    await meeting("Planning · " + marker).waitFor();
    await choose("Calendar view", "Month");
    await button("Next period").click();
    await p.locator(".cal-period").getByText("April 2027").waitFor();
    await button("Previous period").click();
    await meeting(ownTitle).waitFor();
    await field("Search events").fill("No matches " + marker);
    await exact("No matches in this period").waitFor();
    await button("Clear search").click();
    await choose("Show events", "Needs a reply");
    await meeting("Planning · " + marker).click();
    await button("Maybe").waitFor();
    await ctx.assert("Guest cannot access organizer actions", await button("Edit event").count(), 0);
    await saved("Maybe", base + "/" + peerEvent.event + "/respond", "POST", 200);
    await button("Maybe").and(p.locator("[aria-pressed=true]")).waitFor();
    const invited = await invoke("schedule");
    await ctx.assert(
      "Agent observes the actual selected guest response",
      invited.state.selected.guests.find((g) => g.id === peerEvent.owner).response,
      "tentative",
    );
    const accepted = await invoke("schedule", { id: peerEvent.event, action: "accept" });
    await ctx.assert("Agent accepts the invitation as this account", accepted.result.response, "accepted");
    await button("Yes").and(p.locator("[aria-pressed=true]")).waitFor();
    await button("Close assistant").click();
    await button("Close event").click();
    await choose("Show events", "My calendar");
    await p.goto(url);
    await meeting(ownTitle).waitFor();
    await button("New event").click();
    await field("Event title").waitFor();
    await ctx.assert("An empty title blocks saving", await button("Save event").isDisabled(), true);
    await field("Event title").fill("Working session · " + marker);
    await button("Close event editor").click();
    await role("dialog", "Leave before saving?").waitFor();
    await button("Stay here").click();
    await ctx.assert(
      "Staying keeps the active draft",
      await field("Event title").inputValue(),
      "Working session · " + marker,
    );
    await exact("Busy · You").waitFor();
    await ctx.assert(
      "Busy interval offers three open times",
      await p.locator(".cal-alternatives button").count(),
      3,
    );
    await p.locator(".cal-alternatives button").first().click();
    await exact("You’re available").waitFor();
    await ctx.assert(
      "A proposed time updates the actual start",
      await combo("Start time hour (24-hour)").innerText(),
      "10",
    );
    await button("Start date").click();
    await p.locator('[data-slot="popover-content"] button[data-day]').filter({ hasText: /^9$/ }).click();
    await choose("Start time hour (24-hour)", "10");
    await choose("Start time minute", "30");
    const zoneField = p.locator('[aria-label="Event time zone"]');
    await zoneField.click();
    const city = p.locator('[aria-label="Search time zones"]');
    await city.fill("missing-" + marker);
    await exact("No matching time zone").waitFor();
    await city.fill("new york");
    await option("America/New York").waitFor();
    await p.keyboard.press("Escape");
    await zoneField.and(p.locator(":focus")).waitFor();
    await ctx.assert(
      "Escape restores the time zone trigger",
      await zoneField.evaluate((el) => el === document.activeElement),
      true,
    );
    await choose("Repeat", "Weekly");
    await button("Repeat until").click();
    await button("Clear").click();
    await ctx.assert("A repeating event needs an end date", await button("Save event").isDisabled(), true);
    await choose("Repeat", "Does not repeat");
    await choose("Repeat", "Weekly");
    await combo("Guests").click();
    const people = field("Search people");
    await people.fill("missing-" + marker);
    await exact("No matching people").waitFor();
    await people.fill("collaborator");
    await p
      .getByRole("option")
      .filter({ hasText: /collaborator/i })
      .waitFor();
    await p.keyboard.press("ArrowDown");
    await p.keyboard.press("Enter");
    await p.keyboard.press("Escape");
    await button("Save & invite").waitFor();
    await combo("Guests").and(p.locator(":focus")).waitFor();
    await ctx.assert(
      "Guest search selection returns focus",
      await combo("Guests").evaluate((el) => el === document.activeElement),
      true,
    );
    await field("Location or meeting link").fill("Design studio");
    await field("Description").fill(notes);
    await choose("Color", "Violet");
    await choose("Show as", "Free");
    await exact("Everyone is available").waitFor();
    await ctx.screenshot("Invite guests and check availability");
    const draft = await invoke("event");
    await ctx.assert("Agent sees the same unsaved time range as the calendar", draft.state.selection, {
      startDate: "2027-03-09",
      endDate: "2027-03-09",
      startTime: "10:30",
      endTime: "11:30",
      timeZone: zone,
      allDay: false,
    });
    await ctx.assert(
      "Shared editor retains duration and selected guest",
      [
        draft.state.values.startDate,
        draft.state.values.endDate,
        draft.state.values.startTime,
        draft.state.values.endTime,
        draft.state.values.guestIds,
        draft.state.values.recurrence,
        draft.state.values.color,
      ],
      ["2027-03-09", "2027-03-09", "10:30", "11:30", [peerEvent.guest], "weekly", "violet"],
    );
    const title = "Design review · " + marker;
    const patch = await invoke("event", { title });
    await ctx.assert("Agent writes through the visible form", await field("Event title").inputValue(), title);
    await ctx.assert("Agent returns the chosen invitees", patch.state.values.guestIds, [peerEvent.guest]);
    const invalid = await invoke("event", { organizerId: peerEvent.guest }, false);
    await ctx.assert("Unknown Agent parameters fail closed", invalid.ok, false);
    const free = await invoke("event", { action: "check" });
    await ctx.assert("Agent checks the real proposed time", free.result.busy, []);
    await button("Close assistant").click();
    const series = await saved("Save & invite", base, "POST", 201);
    await meeting(title).waitFor();
    await p.reload();
    await meeting(title).click();
    await exact("Waiting").waitFor();
    await ctx.assert(
      "Reloaded series retained title and agenda",
      [(await api(base + "/" + series.id)).title, await p.locator(".cal-notes").innerText()],
      [title, notes],
    );
    await ctx.assert(
      "Availability and color survived the visible save",
      [series.availability, series.color],
      ["free", "violet"],
    );
    const file = p.waitForEvent("download");
    await button("Download occurrence").click();
    const exported = await file;
    await ctx.assert(
      "Downloads only the selected occurrence",
      exported.suggestedFilename(),
      "Event-2027-03-09.ics",
    );
    await exported.delete();
    await peer("reply", "--event", series.id);
    await exact("Going").waitFor({ timeout: 9000 });
    await ctx.assert(
      "Guest reply arrives without reloading",
      await p.locator('[data-response="accepted"]').count(),
      1,
    );
    await button("Skip date").click();
    await saved("Cancel occurrence", base + "/" + series.id + "/skip", "POST", 200);
    await button("Close event").waitFor({ state: "hidden" });
    await ctx.assert(
      "Only the selected date was cancelled",
      (await api(base + "/" + series.id)).excludedDates,
      ["2027-03-09"],
    );
    await meeting(title).click();
    await button("Edit series").click();
    await field("Event title").waitFor();
    const activeSeries = await invoke("event");
    await ctx.assert("Agent reads the open series identifier", activeSeries.params.id, series.id);
    await invoke("event", { description: "Agenda updated in place" });
    await ctx.assert(
      "An Agent patch without an ID stays on the visible series",
      [new URL(p.url()).searchParams.get("id"), await field("Description").inputValue()],
      [series.id, "Agenda updated in place"],
    );
    await button("Close assistant").click();
    await field("Event title").fill("Revised design · " + marker);
    const edited = await saved("Save changes", base + "/" + series.id, "PUT", 200);
    await ctx.assert("Editing the series preserves a skipped date", edited.excludedDates, ["2027-03-09"]);
    await ctx.assert(
      "The organizer save includes the Agent's edit",
      edited.description,
      "Agenda updated in place",
    );
    await p.waitForURL((next) => next.pathname === "/calendar");
    const seriesSchedule = p.url();
    await p.goto(
      origin + "/calendar/event?id=" + series.id + "&occurrence=2027-03-16&zone=Pacific%2FGuam",
    );
    const localOccurrence = '.fc-timegrid-col[data-date="2027-03-17"] .cal-current-occurrence';
    await p.waitForFunction((selector) => {
      const meeting = document.querySelector(selector);
      if (!meeting) return false;
      const box = meeting.getBoundingClientRect();
      const frame = meeting.closest(".fc-scroller").getBoundingClientRect();
      return box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1;
    }, localOccurrence);
    await ctx.assert(
      "A series link reveals the correct occurrence after midnight in the display time zone",
      await p.locator(localOccurrence + " time").innerText(),
      "00:30 - 01:30",
    );
    await ctx.screenshot("An off-hours occurrence after the clock change in New York");
    await p.goto(seriesSchedule);
    await meeting(ownTitle).click();
    await button("Edit event").click();
    await field("Event title").fill("Unsaved · " + marker);
    await api(base + "/" + own.id, "PUT", {
      ...slot,
      title: ownTitle,
      location: "Other room",
      expectedRevision: 1,
    });
    await p
      .getByRole("alert")
      .filter({ hasText: "The event changed while you were editing." })
      .waitFor({ timeout: 9000 });
    await ctx.assert(
      "A live revision prevents a stale save",
      await button("Save changes").isDisabled(),
      true,
    );
    await button("Reload").click();
    await button("Discard").click();
    await field("Location or meeting link").waitFor();
    await ctx.assert(
      "Reload picks up the winning edit",
      await field("Location or meeting link").inputValue(),
      "Other room",
    );
    await button("Close event editor").click();
    await button("Close event").click();
    const agentTitle = "Handoff · " + marker;
    const result = await invoke("event", {
      title: agentTitle,
      ...slot,
      startTime: "12:00",
      endTime: "12:30",
      action: "save",
    });
    await ctx.assert("Agent event save executed", result.phase, "executed");
    await ctx.assert("Agent event persisted", (await api(base + "/" + result.result.id)).title, agentTitle);
    await button("Close assistant").click();
    await meeting(agentTitle).waitFor();
    const changedByAgent = await invoke("event", {
      id: result.result.id,
      description: "Next steps",
      action: "save",
    });
    await ctx.assert(
      "Agent opens an existing event and updates the same record",
      [changedByAgent.result.id, changedByAgent.result.revision],
      [result.result.id, 2],
    );
    await ctx.assert(
      "Agent edit survives readback",
      (await api(base + "/" + result.result.id)).description,
      "Next steps",
    );
    await button("Close assistant").click();
    await meeting(agentTitle).waitFor();
    await p.setViewportSize({ width: 390, height: 844 });
    await combo("Calendar view").click();
    await option("Agenda").click();
    await p.locator(".fc-listMonth-view").waitFor();
    await choose("Calendar view", "Month");
    await button("Calendar filters").click();
    await combo("Show events").click();
    await option("Needs a reply").waitFor();
    await p.keyboard.press("Escape");
    await p.locator('[aria-label="Display time zone"]').click();
    await city.fill("singapore");
    await option("Asia/Singapore").waitFor();
    await ctx.screenshot("Search for time zones on a narrow screen");
    await ctx.assert(
      "Time zones stay in the narrow viewport",
      await p.locator(".cal-zone-popup").evaluate((el) => {
        const r = el.getBoundingClientRect();
        return r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1;
      }),
      true,
    );
    await option("Asia/Singapore").click();
    await ctx.assert(
      "Display zone persists in the URL",
      new URL(p.url()).searchParams.get("zone"),
      "Asia/Singapore",
    );
    await button("Calendar filters").click();
    await ctx.screenshot("Calendar month on a narrow screen");
    await button("New event").click();
    await field("Event title").fill("Team retrospective · " + marker);
    await button("Start date").click();
    await ctx.screenshot("Event editor and date control on a narrow screen");
    await ctx.assert("Mobile date selection fits the workspace", await fits(), true);
    await button("Clear").click();
    await ctx.assert("Clearing a required date disables save", await button("Save event").isDisabled(), true);
    await button("Start date").click();
    await button("Today").click();
    await button("End date").click();
    await button("Today").click();
    await combo("Start time hour (24-hour)").click();
    await option("09").click();
    await combo("End time hour (24-hour)").click();
    await option("10").click();
    await choose("Color", "Blue");
    await choose("Show as", "Free");
    await choose("Repeat", "Every weekday");
    await button("Repeat until").click();
    await p.keyboard.press("Escape");
    await choose("Repeat", "Does not repeat");
    await role("checkbox", "All day").click();
    await ctx.assert("All-day mode hides clock inputs", await combo("Start time minute").count(), 0);
    await combo("Guests").click();
    await field("Search people").fill("interviewer");
    await p
      .getByRole("option")
      .filter({ hasText: /interviewer/i })
      .click();
    await p.keyboard.press("Escape");
    await button("Save & invite").waitFor();
    await ctx.screenshot("All-day guest selection on narrow screen");
    await ctx.assert(
      "No native date or time fields",
      await p
        .locator("input[type=date],input[type=time],input[type=month],input[type=datetime-local]")
        .count(),
      0,
    );
    const mobile = await saved("Save & invite", base, "POST", 201);
    await ctx.assert(
      "An all-day guest invitation persists inclusive dates",
      [mobile.allDay, mobile.startDate === mobile.endDate, mobile.guests.length],
      [true, true, 1],
    );
    await meeting(mobile.title).click();
    await ctx.screenshot("Saved event on a narrow screen");
    await button("Cancel event").click();
    await saved("Cancel event", base + "/" + mobile.id, "DELETE", 200);
    await button("Close event").waitFor({ state: "hidden" });
    await api(base + "/" + mobile.id, "GET", undefined, 404);
    // Opening the event socket also refreshes this range. Hold the outage
    // through that reconciliation so it cannot race the explicit Retry.
    const schedulePath = "**/api/calendar/events?*";
    const outage = (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "Schedule temporarily unavailable" }),
      });
    await p.route(schedulePath, outage);
    try {
      await p.goto(url);
      await p.getByRole("alert").filter({ hasText: "Schedule temporarily unavailable" }).waitFor();
      await ctx.assert(
        "An unavailable schedule exposes a recovery action",
        await button("Retry").isEnabled(),
        true,
      );
    } finally {
      await p.unroute(schedulePath, outage);
    }
    await button("Retry").click();
    await meeting(ownTitle).waitFor();
    await ctx.assert("Retry restores the real calendar", await p.getByRole("alert").count(), 0);
    await ctx.assert("No uncaught client errors", pageErrors, []);
  } finally {
    const cleanup = await peer("clean", ...[...receipts].flatMap((id) => ["--receipt", id]));
    await ctx.assert("Owned GUI events and creation receipts removed", cleanup, {
      remaining: "0",
      receipts: "0",
    });
  }
}
