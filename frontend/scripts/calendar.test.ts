import assert from "node:assert/strict";
import { test } from "node:test";
import { DateTime } from "luxon";
import { accept, assertSubmission, defaults, observe, queryFor, readParams } from "../src/lib/pages/contract";
import { calendarEventPage, calendarPage } from "../src/features/calendar/schema";
import { calendarFile } from "../src/features/calendar/export";
import {
  canvasSlot,
  coversDate,
  displayedStart,
  nextSlot,
  onClock,
  prepare,
  proposal,
  selectedSlot,
  toDraft,
  validateDraft,
  validateTime,
} from "../src/features/calendar/time";
import type { Appointment, Draft, Occurrence } from "../src/features/calendar/types";

const id = "11111111-1111-4111-8111-111111111111";
const zone = "America/New_York";
test("picking another start preserves a timed draft's zone and duration across midnight", () => {
  const start = new Date("2027-03-09T04:30:00Z");
  const draft = {
    startDate: "2027-03-07",
    endDate: "2027-03-07",
    startTime: "09:00",
    endTime: "10:30",
    timeZone: zone,
    allDay: false,
  };
  assert.deepEqual(canvasSlot(start, null, false, "Asia/Shanghai", draft), {
    startDate: "2027-03-08",
    endDate: "2027-03-09",
    startTime: "23:30",
    endTime: "01:00",
    timeZone: zone,
    allDay: false,
  });
  const resized = canvasSlot(start, new Date("2027-03-09T05:00:00Z"), false, "Asia/Shanghai", draft);
  assert.equal(resized.endTime, "00:00");
  assert.equal(canvasSlot(start, null, true, "Asia/Shanghai", draft).startDate, "2027-03-09");
});
const common = {
  id,
  title: "Planning",
  startDate: "2027-03-07",
  endDate: "2027-03-07",
  timeZone: zone,
  allDay: false,
  recurrence: "weekly" as const,
  color: "jade" as const,
  availability: "busy" as const,
  location: "Studio",
  organizerId: "owner",
  revision: 2,
};
const event: Appointment = {
  ...common,
  organizerName: "Organizer",
  startTime: "09:30",
  endTime: "10:30",
  description: "Notes",
  repeatUntil: "2027-04-04",
  excludedDates: ["2027-03-21"],
  guests: [{ id: "guest", name: "Attendee", response: "accepted" }],
};
const occurrence: Occurrence = {
  ...common,
  startDate: "2027-03-14",
  endDate: "2027-03-14",
  startsAt: 1805031000000,
  endsAt: 1805034600000,
  response: "organizer",
};
const draft = toDraft(event);

test("Calendar accepts and restores a deep link, and never publishes undeclared data", () => {
  const view = calendarPage.views.main;
  const result = accept(view, defaults(view), {
    id,
    date: occurrence.startDate,
    occurrence: occurrence.startDate,
    zone,
    mode: "agenda",
    filter: "organized",
    q: "Plan",
  });
  assert.deepEqual(readParams(view, queryFor(view, result)), result);
  for (const patch of [{ mode: "unknown" }, { organizerId: "guest" }, { q: "x".repeat(121) }]) {
    assert.throws(() => accept(view, result, patch));
  }
  const state = {
    currentUserId: "owner",
    from: "2027-03-01",
    to: "2027-04-01",
    items: [occurrence],
    truncated: false,
    selected: event,
    timeZone: zone,
  };
  const observed = observe(calendarPage, "main", {
    ...state,
    selected: { ...event, sensitive: "private" },
    items: [{ ...occurrence, description: "private" }],
    sensitive: "private",
  });
  assert.deepEqual(observed.state, state);
});

test("Only a selected ID enters the editor URL. The guest list is an atomic patch", () => {
  const view = calendarEventPage.views.main;
  const values = accept(view, defaults(view), { ...draft, id });
  assert.equal(queryFor(view, values).toString(), "id=" + id);
  assert.doesNotThrow(() => assertSubmission(view, values));
  assert.throws(() => assertSubmission(view, { ...values, title: " " }));
  assert.throws(() => accept(view, values, { guestIds: ["guest", "guest"] }));
  assert.throws(() => accept(view, values, { organizerId: "someone" }));
  assert.deepEqual(accept(view, values, { guestIds: [] }).guestIds, []);
  assert.deepEqual(values.guestIds, ["guest"]);
  assert.equal(Object.hasOwn(draft, "excludedDates"), false);
  assert.equal(Object.hasOwn(draft, "revision"), false);
  assert.equal(Object.hasOwn(draft, "organizerId"), false);
  const interval = proposal(draft, id);
  assert.deepEqual(Object.keys(interval).sort(), [
    "allDay",
    "endDate",
    "endTime",
    "excludeEventId",
    "guestIds",
    "startDate",
    "startTime",
    "timeZone",
  ]);
});

test("Date changes preserve duration and explicit endpoints, even over midnight", () => {
  assert.deepEqual(prepare({ startTime: "23:30" }, draft), {
    startTime: "23:30",
    endDate: "2027-03-08",
    endTime: "00:30",
  });
  const patch = { startDate: "2027-03-14", endDate: "2027-03-15", startTime: "23:45", endTime: "00:20" };
  assert.deepEqual(prepare(patch, draft), patch);
  assert.deepEqual(prepare({ recurrence: "none" }, draft), { recurrence: "none", repeatUntil: "" });
  assert.equal(prepare({ startDate: "2027-05-22" }, draft).repeatUntil, "2027-08-22");
  const now = DateTime.fromISO("2027-03-07T23:45", { zone });
  assert.deepEqual(nextSlot("2027-03-07", zone, now), {
    startDate: "2027-03-08",
    endDate: "2027-03-08",
    startTime: "00:00",
    endTime: "01:00",
    allDay: false,
    timeZone: zone,
  });
});

test("All-day endpoints float and exclusive ends do not spill into tomorrow", () => {
  const start = onClock("2027-03-13", "00:00", zone).toJSDate();
  const end = onClock("2027-03-16", "00:00", zone).toJSDate();
  const range = selectedSlot(start, end, true, zone);
  assert.equal(range.startDate, "2027-03-13");
  assert.equal(range.endDate, "2027-03-15");
  for (const display of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
    assert.equal(coversDate({ ...occurrence, ...range }, "2027-03-15", display), true);
    assert.equal(coversDate({ ...occurrence, ...range }, "2027-03-16", display), false);
  }
  const timed = { ...occurrence, startsAt: start.getTime(), endsAt: end.getTime() };
  assert.equal(coversDate(timed, "2027-03-15", zone), true);
  assert.equal(coversDate(timed, "2027-03-16", zone), false);
});

test("Invalid clock changes, workweek starts and organizer self-invitations are blocked", () => {
  const invalid: Draft = { ...draft, startDate: "2027-03-14", endDate: "2027-03-14", startTime: "02:30" };
  assert.match(validateTime(invalid), /clock change/);
  assert.match(validateTime({ ...draft, endTime: draft.startTime }), /after/);
  assert.match(validateTime({ ...draft, timeZone: "Not/City" }), /time zone/);
  assert.match(validateDraft({ ...draft, recurrence: "weekdays" }, "owner"), /weekday/);
  assert.match(validateDraft({ ...draft, guestIds: ["owner"] }, "owner"), /organizer/);
  assert.equal(validateDraft(draft, "owner"), "");
});

test("iCalendar exports a single UTC instant, folds Unicode and escapes lines safely", () => {
  const data = calendarFile(
    { ...event, title: "Team 🚀".repeat(30), description: "First\r\nATTENDEE:untrusted, item; end" },
    occurrence,
  );
  assert.match(data, /DTSTART:20270314T133000Z/);
  assert.match(data, /DTEND:20270314T143000Z/);
  assert.ok(data.includes("DESCRIPTION:First\\nATTENDEE:untrusted\\, item\\; end"));
  assert.ok(!data.includes("\r\nATTENDEE"));
  assert.ok(!data.includes("RRULE"));
  assert.ok(!data.includes("Attendee"));
  assert.ok(!data.includes("Organizer"));
  for (const line of data.split("\r\n")) assert.ok(new TextEncoder().encode(line).length <= 75);
  assert.ok(data.replaceAll("\r\n ", "").includes("SUMMARY:" + "Team 🚀".repeat(30)));
  const day = calendarFile({ ...event, allDay: true }, { ...occurrence, allDay: true });
  assert.match(day, /DTSTART;VALUE=DATE:20270314/);
  assert.match(day, /DTEND;VALUE=DATE:20270315/);
});

test("Saving in a second time zone navigates to the day that actually contains the meeting", () => {
  assert.equal(displayedStart(event, "Pacific/Kiritimati"), "2027-03-08");
  assert.equal(displayedStart({ ...event, allDay: true }, "Pacific/Kiritimati"), "2027-03-07");
  const early = { ...event, startDate: "2027-11-07", startTime: "01:30" };
  assert.equal(displayedStart(early, "America/Belize"), "2027-11-06");
  const floating = { ...draft, allDay: true, startTime: "00:00", endTime: "00:00" };
  const patch = prepare({ allDay: false, startTime: "11:30" }, floating);
  assert.equal(patch.endTime, "12:30");
  assert.match(validateTime({ ...draft, endDate: "2028-03-08" }), /366/);
  assert.match(validateDraft({ ...draft, repeatUntil: "2039-03-01" }, "owner"), /ten years/);
});
