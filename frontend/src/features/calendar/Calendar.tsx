import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import FullCalendar from "@fullcalendar/react";
import type { EventApi, EventContentArg, EventInput } from "@fullcalendar/core";
import dayGrid from "@fullcalendar/daygrid";
import timeGrid from "@fullcalendar/timegrid";
import interaction from "@fullcalendar/interaction";
import list from "@fullcalendar/list";
import luxon from "@fullcalendar/luxon3";
import { DateTime } from "luxon";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  Repeat2,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { SemanticControl } from "@/components/semantic-control";
import { Button } from "@/components/ui/button";
import { Calendar as DateNavigator } from "@/components/ui/calendar";
import { request } from "@/lib/api";
import { useOfficeConnection, useOfficeEvents } from "@/lib/office-events";
import { pageUrl } from "@/lib/pages/navigation";
import { usePageObservation, usePageParams } from "@/lib/pages/use-page";
import { cancelEvent, editEvent, eventPath, events, reply, skipEvent } from "./api";
import { EventDetails } from "./EventDetails";
import { EventEditor, type EditorControls, type CalendarSelection } from "./EventEditor";
import { calendarEventPage, calendarPage } from "./schema";
import {
  calendarDate,
  canvasSlot,
  clockTime,
  coversDate,
  dateLabel,
  dayOf,
  displayedStart,
  fullDate,
  nextSlot,
  onClock,
  selectedSlot,
  swatches,
  today,
  toDraft,
  utcDay,
  viewNames,
} from "./time";
import type {
  Appointment,
  EventList,
  Occurrence,
  Schedule,
  ScheduleAction,
  ViewParams,
  ViewRange,
} from "./types";
import { useRemote } from "./use-remote";
import { ZoneField } from "./ZoneField";
import "./calendar.css";

const plugins = [dayGrid, timeGrid, list, interaction, luxon];
const eventTime = { hour: "2-digit", minute: "2-digit", hour12: false } as const;
const slotTime = { hour: "2-digit", minute: "2-digit", hour12: false } as const;
const calendarFields = calendarPage.views.main.params.properties;
const blank: Occurrence[] = [];
const responseMap = { accept: "accepted", decline: "declined", tentative: "tentative" } as const;
const toDay = (date: Date, zone: string) => dayOf(DateTime.fromJSDate(date, { zone }));

function scheduledEvent(item: Occurrence, editable: boolean, selected: boolean): EventInput {
  const color = swatches[item.color];
  return {
    id: item.id + "/" + item.startDate,
    title: item.title,
    allDay: item.allDay,
    extendedProps: { item },
    start: item.allDay ? item.startDate : item.startsAt,
    end: item.allDay ? dayOf(utcDay(item.endDate).plus({ days: 1 })) : item.endsAt,
    backgroundColor: color + "1c",
    borderColor: color,
    textColor: color,
    classNames: [
      "cal-meeting",
      "cal-" + item.response,
      "cal-" + item.availability,
      ...(selected ? ["cal-current-occurrence"] : []),
    ],
    editable: editable && item.response === "organizer" && item.recurrence === "none",
    interactive: true,
  };
}

const previewId = "calendar-selection";
const snapMinutes = 15;
const slotMinutes = 30;

// Decorate the time column owned by FullCalendar. Read the same slat positions
// as the library so the marker survives scrolling and variable row heights.
function useSlotHint(enabled: boolean) {
  const active = useRef<HTMLElement | null>(null);
  function clear() {
    if (active.current) {
      delete active.current.dataset.slotHint;
      active.current.style.removeProperty("--cal-hint-start");
      active.current.style.removeProperty("--cal-hint-height");
      active.current = null;
    }
  }
  useEffect(() => clear, [enabled]);
  function show(e: PointerEvent<HTMLDivElement>) {
    if (!enabled || e.buttons || e.pointerType !== "mouse" || !(e.target instanceof Element)) return clear();
    const row = e.target.closest<HTMLElement>(".fc-timegrid-slot-lane");
    if (!row?.dataset.time) return clear();
    const body = row.closest(".fc-timegrid-body");
    if (!body) return clear();
    const inside = (element: HTMLElement) => {
      const rect = element.getBoundingClientRect();
      return e.clientX >= rect.left && e.clientX < rect.right;
    };
    const column =
      active.current && inside(active.current)
        ? active.current
        : Array.from(body.querySelectorAll<HTMLElement>(".fc-timegrid-col-frame")).find(inside);
    if (!column) return clear();
    if (active.current !== column) clear();
    const rect = column.getBoundingClientRect();
    const [hour, minute] = row.dataset.time.split(":").map(Number);
    const slot = row.getBoundingClientRect();
    const height = (slot.height * snapMinutes) / slotMinutes;
    const offset = Math.max(
      0,
      Math.min(slotMinutes / snapMinutes - 1, Math.floor((e.clientY - slot.top) / height)),
    );
    const time = String(hour).padStart(2, "0") + ":" + String(minute + snapMinutes * offset).padStart(2, "0");
    if (column.dataset.slotHint === time) return;
    active.current = column;
    column.dataset.slotHint = time;
    column.style.setProperty("--cal-hint-start", slot.top - rect.top + offset * height + "px");
    column.style.setProperty("--cal-hint-height", height + "px");
  }
  return { onPointerMove: show, onPointerDown: clear, onPointerLeave: clear, onScrollCapture: clear };
}

function previewEvent(draft: CalendarSelection): EventInput {
  const instant = (day: string, time: string) =>
    Math.min(
      ...onClock(day, time, draft.timeZone)
        .getPossibleOffsets()
        .map((t) => t.toMillis()),
    );
  const color = swatches[draft.color];
  return {
    id: previewId,
    title: draft.title.trim() || "New event",
    allDay: draft.allDay,
    start: draft.allDay ? draft.startDate : instant(draft.startDate, draft.startTime),
    end: draft.allDay
      ? dayOf(utcDay(draft.endDate).plus({ days: 1 }))
      : instant(draft.endDate, draft.endTime),
    backgroundColor: color + "25",
    borderColor: color,
    textColor: color,
    classNames: ["cal-meeting", "cal-selection"],
    editable: draft.movable,
    interactive: true,
  };
}
function eventContents(arg: EventContentArg) {
  if (arg.event.id === previewId || !arg.event.extendedProps.item)
    return (
      <div className="cal-meeting-content" title={arg.event.title}>
        {arg.timeText && arg.view.type !== "listMonth" && <time>{arg.timeText}</time>}
        <strong>{arg.event.title}</strong>
      </div>
    );
  const item = arg.event.extendedProps.item as Occurrence;
  return (
    <div className="cal-meeting-content" title={item.title + (item.location ? " · " + item.location : "")}>
      {arg.timeText && arg.view.type !== "listMonth" && <time>{arg.timeText}</time>}
      <strong>{arg.event.title}</strong>
      {item.recurrence !== "none" && <Repeat2 size={11} aria-label="Repeating event" />}
      {arg.view.type === "listMonth" && item.location && <span>{item.location}</span>}
      {arg.view.type === "listMonth" && item.response === "pending" && <small>Needs a reply</small>}
    </div>
  );
}

type CalendarChange = (patch: Partial<ViewParams>) => void;
function Filters({ params, zone, change }: { params: ViewParams; zone: string; change: CalendarChange }) {
  return (
    <div className="cal-filters">
      <div className="cal-search">
        <Search size={15} aria-hidden="true" />
        <SemanticControl field={calendarFields.q} value={params.q} change={(q) => change({ q: String(q) })} />
        {!params.q && <span aria-hidden="true">Search events</span>}
        {params.q && (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label="Clear search"
            onClick={() => change({ q: "" })}
          >
            <X />
          </Button>
        )}
      </div>
      <SemanticControl
        field={calendarFields.filter}
        value={params.filter}
        required
        change={(filter) => change({ filter: filter as ViewParams["filter"] })}
      />
      <ZoneField label="Display time zone" value={zone} change={(zone) => change({ zone })} />
    </div>
  );
}

function DaySummary({
  items,
  day,
  zone,
  open,
  add,
  loading,
  error,
}: {
  items: Occurrence[];
  day: string;
  zone: string;
  open: (item: Occurrence) => void;
  add: () => void;
  loading: boolean;
  error?: string;
}) {
  const agenda = useMemo(() => items.filter((item) => coversDate(item, day, zone)), [items, day, zone]);
  return (
    <section className="cal-agenda" aria-label="Selected day">
      <div className="cal-row">
        <h2>{dateLabel(day)}</h2>
        <Button variant="ghost" size="icon-xs" aria-label="Add event on selected day" onClick={add}>
          <Plus />
        </Button>
      </div>
      {error ? (
        <p>Schedule unavailable.</p>
      ) : loading ? (
        <p role="status">Loading schedule…</p>
      ) : agenda.length ? (
        agenda.map((item) => (
          <Button
            type="button"
            variant="ghost"
            key={item.id + item.startDate}
            className="cal-day-item"
            onClick={() => open(item)}
          >
            <span className="cal-dot" style={{ backgroundColor: swatches[item.color] }} />
            <span>
              <strong>{item.title}</strong>
              <small>
                {item.allDay
                  ? "All day"
                  : clockTime(item.startsAt, zone) + " – " + clockTime(item.endsAt, zone)}
              </small>
            </span>
          </Button>
        ))
      ) : (
        <p>No events for this day</p>
      )}
    </section>
  );
}

export function Calendar({ userId = "" }: { userId: string | undefined }) {
  const location = useLocation();
  const navigate = useNavigate();
  const editing = location.pathname === calendarEventPage.invocation.route;
  const controls = usePageParams(calendarPage, "main");
  const [viewOverrides, setViewOverrides] = useState<Partial<ViewParams>>({});
  const [preview, setPreview] = useState<CalendarSelection | null>(null);
  const editor = useRef<EditorControls>(null);
  useEffect(() => {
    if (!editing) setViewOverrides({});
  }, [editing]);
  const original = controls.params as ViewParams;
  const params = editing ? { ...original, ...viewOverrides } : original;
  const { day: requestedDay, zone, error: dateError } = calendarDate(params);
  const selected = params.id;
  const panel = editing || Boolean(selected);
  const [compact, setCompact] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [range, setRange] = useState<ViewRange>();
  const [version, setVersion] = useState(0);
  const [editorVersion, setEditorVersion] = useState(0);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [pending, setPending] = useState(false);
  const locked = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  const calendar = useRef<FullCalendar>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const connection = useOfficeConnection();
  const refresh = () => setVersion((value) => value + 1);
  useOfficeEvents("calendar", refresh);

  const detail = useRemote<Appointment>(selected ? eventPath(selected) : null, version);
  const event = detail.data;
  const linked = editing && selected && !original.date && !dateError;
  const linkedDay =
    linked && event
      ? displayedStart(
          event.recurrence !== "none" && fullDate(params.occurrence)
            ? { ...event, startDate: params.occurrence }
            : event,
          zone,
        )
      : "";
  const day = !params.date && linkedDay ? linkedDay : requestedDay;
  const selectedDraft = editing && preview && (!selected || event?.recurrence === "none") ? preview : null;
  const previewDay = selectedDraft && !dateError ? displayedStart(selectedDraft, zone) : "";
  // Follow an edited date, but let the user browse other weeks while composing.
  useLayoutEffect(() => {
    if (!previewDay) return;
    setViewOverrides((previous) =>
      previous.date === previewDay ? previous : { ...previous, date: previewDay },
    );
  }, [previewDay]);

  // FullCalendar owns date arithmetic for the displayed grid. Query exactly
  // its active interval, including the adjacent dates in the month view.
  const viewName = viewNames[params.mode];
  const rangeKey = [viewName, day, zone].join("/");
  useLayoutEffect(() => {
    const api = calendar.current?.getApi();
    if (!api) return;
    if (api.view.type !== viewName) api.changeView(viewName, day);
    else if (toDay(api.getDate(), zone) !== day) api.gotoDate(day);
    const view = api.view;
    setRange({
      key: rangeKey,
      from: toDay(view.activeStart, zone),
      to: toDay(view.activeEnd, zone),
      title: view.title,
    });
  }, [rangeKey, day, viewName, zone]);
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || !viewport.current) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      setCompact(node.clientWidth < 1010);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => calendar.current?.getApi().updateSize());
    });
    observer.observe(node);
    observer.observe(viewport.current);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 3400);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    setFailure("");
  }, [selected, editing]);
  const currentRange = range?.key === rangeKey ? range : undefined;
  const url =
    currentRange && !dateError && !(linked && !event && detail.pending)
      ? events +
        "?" +
        new URLSearchParams({
          from: currentRange.from,
          to: currentRange.to,
          timeZone: zone,
          q: params.q,
          filter: params.filter,
        })
      : null;
  const schedule = useRemote<EventList>(url, version, params.q ? 150 : 0);
  const items = schedule.data?.items ?? blank;
  const item = items.find(
    (row) =>
      row.id === selected &&
      (!event || row.revision === event.revision) &&
      (!params.occurrence || row.startDate === params.occurrence),
  );
  const listError = dateError || schedule.error;
  const invalidSelection = Boolean(new URLSearchParams(location.search).get("id") && !selected);
  const error = listError || detail.error || (invalidSelection ? "Invalid event link." : undefined);
  const active = useMemo(() => {
    const events = items
      .filter((row) => !selectedDraft || row.id !== selected)
      .map((row) => scheduledEvent(row, !editing && !pending, row === item));
    if (selectedDraft) events.push(previewEvent(selectedDraft));
    return events;
  }, [items, item, editing, selectedDraft, selected, pending]);
  // The grid initially scrolls to 08:00. Bring an off-hours appointment into
  // view once its exact occurrence or its editable preview has mounted.
  const focusTime = selectedDraft
    ? !selectedDraft.allDay && selectedDraft.startTime
    : item && !item.allDay && item.startsAt;
  useEffect(() => {
    if (focusTime === undefined || focusTime === false) return;
    const frame = requestAnimationFrame(() => {
      const block = viewport.current?.querySelector<HTMLElement>(
        ".fc-timegrid-event:is(.cal-selection, .cal-current-occurrence)",
      );
      if (block?.offsetHeight) block.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [previewDay, focusTime, rangeKey]);
  const allowSelection = !pending && !invalidSelection && (!editing || Boolean(preview?.movable));
  const slotHint = useSlotHint(allowSelection);
  const change: CalendarChange = (patch) => {
    if (pending) return;
    if (editing) {
      setViewOverrides((previous) => ({ ...previous, ...patch }));
      return;
    }
    controls.change({ id: "", occurrence: "", ...patch });
  };
  const open = (row: Occurrence) => {
    if (!editing) change({ id: row.id, occurrence: row.startDate });
  };
  const navigateSchedule = (patch: Partial<ViewParams>) =>
    navigate(
      {
        pathname: calendarPage.invocation.route,
        search:
          pageUrl(calendarPage, "main", { ...params, id: "", occurrence: "", ...patch }).split("?")[1] ?? "",
        hash: location.hash,
      },
      { replace: true },
    );
  const openEditor = (slot?: Schedule, editId = "") => {
    if (pending) return;
    if (editing) {
      if (slot) editor.current?.select(slot);
      return;
    }
    const query = new URLSearchParams(controls.query);
    if (slot) query.set("date", slot.startDate);
    if (editId) query.set("id", editId);
    else {
      query.delete("id");
      query.delete("occurrence");
    }
    navigate(
      { pathname: calendarEventPage.invocation.route, search: query.toString(), hash: location.hash },
      { state: slot ? { slot } : null },
    );
  };
  const newEvent = () => {
    const slot = nextSlot(day, zone);
    openEditor(slot);
    return slot;
  };
  function step(where: "prev" | "next" | "today") {
    const api = calendar.current?.getApi();
    if (!api || pending) return;
    api[where]();
    change({ date: toDay(api.getDate(), zone) });
  }
  async function exclusive<T>(action: () => Promise<T>) {
    if (locked.current) throw new Error("A calendar change is already in progress.");
    locked.current = true;
    setPending(true);
    setFailure("");
    try {
      return await action();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "The event could not be changed.");
      throw error;
    } finally {
      locked.current = false;
      setPending(false);
      refresh();
    }
  }
  const run = (action: string) =>
    exclusive(async () => {
      if (action === "reserve") return newEvent();
      if (!event || event.id !== selected || detail.pending) throw new Error("Open the event first.");
      if (action === "skip" || action === "cancel") {
        if (event.organizerId !== userId) throw new Error("Only the organizer can cancel events.");
        if (action === "skip") {
          if (!item || !params.occurrence || item.startDate !== params.occurrence)
            throw new Error("Select a specific occurrence from the schedule first.");
          await skipEvent(event, item.startDate);
        } else await cancelEvent(event);
        setNotice(action === "skip" ? "Occurrence cancelled." : "Event cancelled.");
        navigateSchedule({});
        return { id: event.id };
      }
      const mine = event.guests.find((guest) => guest.id === userId);
      if (!mine || !Object.hasOwn(responseMap, action))
        throw new Error("Choose an invitation to respond to.");
      const response = responseMap[action as keyof typeof responseMap];
      const updated = await reply(event, mine.response, response);
      setNotice("Response saved.");
      return { id: updated.id, response: updated.guests.find((guest) => guest.id === userId)!.response };
    });
  const loaded =
    currentRange && schedule.data && !schedule.pending && !detail.pending && (!selected || event)
      ? {
          currentUserId: userId,
          from: currentRange.from,
          to: currentRange.to,
          timeZone: zone,
          items,
          truncated: schedule.data.truncated,
          selected: event ?? null,
        }
      : undefined;
  usePageObservation(calendarPage, "main", controls, loaded, error, { enabled: !editing, run });
  function move(change: { event: EventApi; revert: () => void }) {
    const row = change.event.extendedProps.item as Occurrence;
    const { start, end, allDay } = change.event;
    if (change.event.id === previewId) {
      if (
        !start ||
        !preview ||
        !editor.current?.select(selectedSlot(start, end, allDay, allDay ? zone : preview.timeZone))
      )
        change.revert();
      return;
    }
    if (!start || editing || row.organizerId !== userId || row.recurrence !== "none" || locked.current) {
      change.revert();
      return;
    }
    void exclusive(async () => {
      const current = await request<Appointment>(eventPath(row.id));
      if (current.revision !== row.revision)
        throw new Error("The event changed. Open it again to reschedule.");
      const timing = selectedSlot(start, end, allDay, allDay ? zone : current.timeZone);
      await editEvent(current, { ...toDraft(current), ...timing });
      setNotice("Event rescheduled.");
    }).catch(() => change.revert());
  }
  const start = location.state?.slot as Schedule | undefined;
  const showSidebar = !compact && !panel;
  return (
    <div ref={root} className="cal-workspace" data-inspecting={panel} data-editing={editing}>
      <div className="cal-board" data-selectable={allowSelection}>
        <header className="cal-toolbar">
          <div className="cal-period">
            <Button
              size="icon"
              variant="ghost"
              title="Previous period"
              aria-label="Previous period"
              onClick={() => step("prev")}
            >
              <ChevronLeft />
            </Button>
            <Button
              size="icon"
              variant="ghost"
              title="Next period"
              aria-label="Next period"
              onClick={() => step("next")}
            >
              <ChevronRight />
            </Button>
            <h1>{range?.title ?? dateLabel(day)}</h1>
          </div>
          <div className="cal-actions">
            <Button variant="outline" size="sm" onClick={() => step("today")}>
              Today
            </Button>
            <div className="cal-view">
              <SemanticControl
                field={calendarFields.mode}
                value={params.mode}
                required
                change={(mode) => change({ mode: mode as ViewParams["mode"] })}
              />
            </div>
            {!showSidebar && (
              <Button
                size="icon"
                variant={showFilters ? "secondary" : "ghost"}
                aria-label="Calendar filters"
                aria-expanded={showFilters}
                onClick={() => setShowFilters(!showFilters)}
              >
                <SlidersHorizontal />
              </Button>
            )}
            {!editing && (
              <Button onClick={newEvent} aria-label="New event">
                <Plus data-icon="inline-start" />
                New event
              </Button>
            )}
          </div>
        </header>
        {!showSidebar && showFilters && (
          <div className="cal-mobile-filters">
            <SemanticControl
              field={calendarFields.date}
              value={day}
              change={(date) => change({ date: String(date) })}
            />
            <Filters params={params} zone={zone} change={change} />
          </div>
        )}
        {connection === "offline" && (
          <div className="cal-banner" role="status">
            Offline. Reconnect to refresh your schedule.
          </div>
        )}
        {(listError || (!panel && failure) || (invalidSelection && !editing)) && (
          <div role="alert" className="cal-banner cal-error">
            {listError || failure || "Invalid event link."}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setFailure("");
                if (dateError || invalidSelection) controls.reset();
                refresh();
              }}
            >
              <RefreshCw />
              Retry
            </Button>
          </div>
        )}
        {schedule.data?.truncated && (
          <p className="cal-banner">
            Showing the first 1,000 events. Choose a shorter period or filter your schedule.
          </p>
        )}
        <div className="cal-body">
          {showSidebar && (
            <aside className="cal-sidebar" aria-label="Calendar navigation">
              <DateNavigator
                mode="single"
                weekStartsOn={1}
                className="cal-mini"
                required
                selected={new Date(day + "T12:00:00")}
                month={new Date(day + "T12:00:00")}
                today={new Date(today(zone) + "T12:00:00")}
                onMonthChange={(date) => change({ date: toDay(date, "local") })}
                onSelect={(date) => change({ date: toDay(date, "local") })}
              />
              <Filters params={params} zone={zone} change={change} />
              <DaySummary
                day={day}
                zone={zone}
                items={items}
                open={open}
                add={newEvent}
                error={listError}
                loading={schedule.pending}
              />
            </aside>
          )}
          <div className="cal-viewport" ref={viewport} aria-busy={schedule.pending} {...slotHint}>
            <FullCalendar
              ref={calendar}
              plugins={plugins}
              initialView={viewName}
              initialDate={day}
              timeZone={zone}
              headerToolbar={false}
              firstDay={1}
              height="100%"
              expandRows
              fixedWeekCount={false}
              nowIndicator
              scrollTime="08:00:00"
              slotLabelFormat={slotTime}
              eventTimeFormat={eventTime}
              dayMaxEvents={true}
              eventMaxStack={4}
              eventShortHeight={46}
              dayHeaderFormat={
                params.mode === "month" ? { weekday: "short" } : { weekday: "short", day: "numeric" }
              }
              noEventsContent={
                schedule.pending
                  ? "Loading schedule…"
                  : listError
                    ? "Schedule unavailable"
                    : "No events this month"
              }
              events={active}
              eventContent={eventContents}
              eventDisplay="block"
              editable={allowSelection}
              selectable={allowSelection}
              eventResizableFromStart
              selectMirror
              slotDuration={{ minutes: slotMinutes }}
              snapDuration={{ minutes: snapMinutes }}
              selectMinDistance={5}
              longPressDelay={450}
              eventClick={(arg) => {
                arg.jsEvent.preventDefault();
                if (arg.event.id === previewId) editor.current?.focus();
                else open(arg.event.extendedProps.item);
              }}
              eventDrop={move}
              eventResize={move}
              dateClick={(arg) => {
                if (!allowSelection) return;
                if (arg.allDay && arg.view.type === "dayGridMonth") {
                  const slot = nextSlot(arg.dateStr, zone);
                  if (editing && preview) {
                    const shift = utcDay(arg.dateStr).diff(utcDay(preview.startDate), "days").days;
                    openEditor({
                      ...slot,
                      startDate: arg.dateStr,
                      endDate: dayOf(utcDay(preview.endDate).plus({ days: shift })),
                      startTime: preview.startTime,
                      endTime: preview.endTime,
                      allDay: preview.allDay,
                      timeZone: preview.timeZone,
                    });
                  } else openEditor(slot);
                } else openEditor(canvasSlot(arg.date, null, arg.allDay, zone, preview));
              }}
              select={(arg) => {
                arg.view.calendar.unselect();
                openEditor(canvasSlot(arg.start, arg.end, arg.allDay, zone, preview));
              }}
            />
            {schedule.pending && !schedule.data && (
              <span className="cal-schedule-status" role="status">
                Loading events…
              </span>
            )}
            {!schedule.pending && !items.length && !listError && params.q && (
              <span className="cal-schedule-status" role="status">
                No matches in this period
              </span>
            )}
          </div>
        </div>
      </div>
      {editing ? (
        invalidSelection ? (
          <div role="alert" className="cal-failure">
            Invalid event link.<Button onClick={() => navigateSchedule({})}>Back to calendar</Button>
          </div>
        ) : (
          <EventEditor
            key={selected + "/" + editorVersion}
            controls={editor}
            onSelection={setPreview}
            id={selected}
            source={event}
            loadError={detail.error}
            userId={userId}
            revision={version}
            initial={start ?? nextSlot(day, zone)}
            close={() =>
              navigateSchedule({
                date: original.date || linkedDay,
                id: selected,
                occurrence: params.occurrence,
              })
            }
            retry={refresh}
            reload={() => {
              refresh();
              setEditorVersion((value) => value + 1);
            }}
            saved={(saved) => {
              refresh();
              setNotice(
                selected
                  ? "Changes saved."
                  : saved.guests.length
                    ? "Event saved and guests invited."
                    : "Event saved.",
              );
              navigateSchedule({ date: displayedStart(saved, zone), filter: "all", q: "" });
            }}
          />
        )
      ) : selected ? (
        <EventDetails
          key={selected}
          userId={userId}
          event={event}
          item={item}
          zone={zone}
          error={detail.error || failure}
          pending={pending || detail.pending || schedule.pending}
          specificDate={params.occurrence}
          retry={refresh}
          close={() => change({})}
          edit={() => openEditor(undefined, selected)}
          act={(action: ScheduleAction) => void run(action).catch(() => {})}
        />
      ) : null}
      {notice && (
        <span className="cal-toast" role="status">
          <Check size={15} />
          {notice}
        </span>
      )}
    </div>
  );
}
