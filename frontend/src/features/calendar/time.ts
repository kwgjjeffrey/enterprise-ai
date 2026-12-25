import { DateTime, IANAZone } from "luxon";
import type { Appointment, AvailabilityQuery, Draft, Occurrence, Schedule, ViewParams } from "./types";

export const viewNames = {
  month: "dayGridMonth",
  week: "timeGridWeek",
  day: "timeGridDay",
  agenda: "listMonth",
} as const;
export const swatches = {
  jade: "#187456",
  blue: "#2e64b8",
  violet: "#7351ae",
  coral: "#ba5034",
  amber: "#a86a11",
  rose: "#b33e72",
  slate: "#53647c",
};
export const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
export const validZone = (zone: string) => zone === "UTC" || IANAZone.isValidZone(zone);
export const dayOf = (date: DateTime) => date.toFormat("yyyy-MM-dd");
export const wallTime = (date: DateTime) => date.toFormat("HH:mm");
export const onDate = (day: string, zone: string) => DateTime.fromISO(day, { zone, locale: "en" });
export const today = (zone: string) => dayOf(DateTime.now().setZone(zone));
export const dateLabel = (day: string) => onDate(day, "UTC").toFormat("ccc, LLL d, yyyy");
export const utcDay = (value: string) => onDate(value, "UTC");
export const clockTime = (instant: number, zone: string) => wallTime(DateTime.fromMillis(instant, { zone }));
export const onClock = (date: string, time: string, zone: string) =>
  DateTime.fromISO(date + "T" + time, { zone, locale: "en" });
export const fullDate = (value: string) =>
  /^\d{4}-\d\d-\d\d$/.test(value) && value >= "1970-01-01" && value <= "2200-12-31" && utcDay(value).isValid;

export function clockFields(first: DateTime, last: DateTime) {
  return {
    startDate: dayOf(first),
    startTime: wallTime(first),
    endDate: dayOf(last),
    endTime: wallTime(last),
  };
}

/** All-day intervals in the database use inclusive local end dates. FullCalendar
 * uses an exclusive end. Convert exactly once at the calendar boundary. */
export function selectedSlot(start: Date, end: Date | null, allDay: boolean, zone: string): Schedule {
  const first = DateTime.fromJSDate(start, { zone });
  const last = end ? DateTime.fromJSDate(end, { zone }) : first.plus(allDay ? { days: 1 } : { hours: 1 });
  return { ...clockFields(first, allDay ? last.minus({ days: 1 }) : last), allDay, timeZone: zone };
}

/** Clicking moves a draft. Dragging explicitly selects a new duration.
 * Timed dates are instants, all-day dates belong to the displayed calendar. */
export function canvasSlot(
  start: Date,
  end: Date | null,
  allDay: boolean,
  zone: string,
  draft?: Schedule | null,
) {
  if (!draft || allDay) return selectedSlot(start, end, allDay, zone);
  if (!end && !draft.allDay) {
    const previous = onClock(draft.startDate, draft.startTime, draft.timeZone);
    const finish = onClock(draft.endDate, draft.endTime, draft.timeZone);
    const duration = finish.toMillis() - previous.toMillis();
    if (duration > 0) end = new Date(start.getTime() + duration);
  }
  return selectedSlot(start, end, false, draft.timeZone);
}

export function nextSlot(day: string, zone: string, now = DateTime.now()): Schedule {
  const current = now.setZone(zone);
  const start =
    day === dayOf(current)
      ? current.startOf("minute").plus({ minutes: 30 - (current.minute % 30) })
      : onClock(day, "09:00", zone);
  return { ...clockFields(start, start.plus({ hours: 1 })), timeZone: zone, allDay: false };
}

/** Keep the saved instant visible when the viewer uses a different zone.
 * Repeated local times take the first instant, matching the server. */
export function displayedStart(event: Appointment, zone: string) {
  if (event.allDay) return event.startDate;
  const local = onClock(event.startDate, event.startTime, event.timeZone);
  const first = local.getPossibleOffsets().sort((a, b) => a.toMillis() - b.toMillis())[0];
  return dayOf(first.setZone(zone));
}

export function toDraft(event: Appointment): Draft {
  const {
    id: _id,
    organizerId: _user,
    organizerName: _name,
    revision: _revision,
    guests,
    excludedDates: _excluded,
    ...values
  } = event;
  return { ...values, guestIds: guests.map((guest) => guest.id) };
}

/** Pure defaults applied to every patch, including page invocations. Keep a
 * selected duration when moving the start unless both endpoints were given. */
export function prepare(patch: Record<string, unknown>, current: Draft) {
  const next = { ...patch };
  const startDate = typeof patch.startDate === "string" ? patch.startDate : current.startDate;
  const allDay = typeof patch.allDay === "boolean" ? patch.allDay : current.allDay;
  const restoreTime = patch.allDay === false && current.allDay && current.startTime === current.endTime;
  if (restoreTime) {
    next.startTime ??= "09:00";
    next.endTime ??= "10:00";
  }
  if (
    fullDate(startDate) &&
    ("startDate" in patch || "startTime" in patch) &&
    !("endDate" in patch) &&
    !("endTime" in patch)
  ) {
    const first = onClock(current.startDate, current.startTime, "UTC");
    const last = onClock(current.endDate, current.endTime, "UTC");
    const length = last.diff(first, "minutes").minutes + (restoreTime ? 60 : 0);
    const start = onClock(startDate, String(next.startTime ?? current.startTime), "UTC");
    if (start.isValid && Number.isFinite(length) && length >= 0) {
      const moved = start.plus({ minutes: length });
      next.endDate = dayOf(moved);
      if (!allDay) next.endTime = wallTime(moved);
    } else if (patch.startDate && (!current.endDate || startDate > current.endDate)) {
      next.endDate = startDate;
    }
  } else if ("startDate" in patch && !("endDate" in patch) && current.startDate === current.endDate) {
    next.endDate = startDate;
  }
  if (patch.recurrence === "none" && !("repeatUntil" in patch)) next.repeatUntil = "";
  const recurrence = patch.recurrence ?? current.recurrence;
  if (
    recurrence !== "none" &&
    !("repeatUntil" in patch) &&
    fullDate(startDate) &&
    ("recurrence" in patch || "startDate" in patch) &&
    (!current.repeatUntil || current.repeatUntil < startDate)
  ) {
    next.repeatUntil = dayOf(
      utcDay(startDate).plus(
        recurrence === "yearly" ? { years: 5 } : recurrence === "monthly" ? { years: 1 } : { months: 3 },
      ),
    );
  }
  return next;
}

export function validateTime(value: Schedule) {
  if (!validZone(value.timeZone)) return "Choose a valid time zone.";
  if (!fullDate(value.startDate) || !fullDate(value.endDate)) return "Select both dates.";
  if (value.endDate < value.startDate) return "The end date cannot precede the start date.";
  if (utcDay(value.endDate).diff(utcDay(value.startDate), "days").days > 365)
    return "An event may span up to 366 days.";
  if (value.allDay) return "";
  const start = onClock(value.startDate, value.startTime, value.timeZone);
  const end = onClock(value.endDate, value.endTime, value.timeZone);
  if (!start.isValid || !end.isValid) return "Choose a start and end time.";
  if (wallTime(start) !== value.startTime || wallTime(end) !== value.endTime)
    return "This time is skipped by a clock change. Choose a different time.";
  return end <= start ? "The end must be after the start." : "";
}

export function proposal(draft: Draft, id?: string): AvailabilityQuery {
  const { startDate, startTime, endDate, endTime, allDay, timeZone, guestIds } = draft;
  return {
    startDate,
    startTime,
    endDate,
    endTime,
    allDay,
    timeZone,
    guestIds,
    ...(id ? { excludeEventId: id } : {}),
  };
}

export function validateDraft(draft: Draft, owner: string) {
  const problem = validateTime(draft);
  if (problem) return problem;
  if (draft.guestIds.includes(owner))
    return "The organizer is already attending. Remove yourself from Guests.";
  if (draft.recurrence === "weekdays" && utcDay(draft.startDate).weekday > 5)
    return "Start a weekday series on a weekday.";
  if (draft.recurrence !== "none" && (!fullDate(draft.repeatUntil) || draft.repeatUntil < draft.startDate))
    return "Choose when the repeat series should end.";
  if (
    draft.recurrence !== "none" &&
    utcDay(draft.repeatUntil).diff(utcDay(draft.startDate), "days").days > 3660
  )
    return "Choose a repeat end date within ten years.";
  return "";
}

export function calendarDate(params: ViewParams) {
  const zone = params.zone || localZone;
  const day = params.date || today(validZone(zone) ? zone : localZone);
  const error = !validZone(zone)
    ? "Choose a valid display time zone."
    : !fullDate(day)
      ? "Choose a valid calendar date."
      : "";
  return { day: error ? today(localZone) : day, zone: error ? localZone : zone, error };
}

export function coversDate(item: Occurrence, day: string, zone: string) {
  if (item.allDay) return item.startDate <= day && item.endDate >= day;
  const anchor = onDate(day, zone);
  return item.startsAt < anchor.plus({ days: 1 }).toMillis() && item.endsAt > anchor.toMillis();
}

export function eventWhen(event: Appointment, occurrence?: Occurrence) {
  const { startDate, endDate } = occurrence ?? event;
  const first = dateLabel(startDate),
    last = dateLabel(endDate);
  if (event.allDay) return (first === last ? first : first + " – " + last) + " · All day";
  return first === last
    ? first + " · " + event.startTime + " – " + event.endTime
    : first + " " + event.startTime + " – " + last + " " + event.endTime;
}
