import { useSemanticObject } from "@/features/chat/object-context";
import { clip } from "@/features/chat/semantic-objects";
import { useEffect, useRef, useState } from "react";
import {
  AlignLeft,
  CalendarDays,
  Check,
  Clock3,
  Download,
  Link2,
  MapPin,
  Pencil,
  RefreshCw,
  Repeat2,
  Trash2,
  UsersRound,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { repeats } from "./schema";
import { clockTime, dateLabel, dayOf, eventWhen, swatches } from "./time";
import { DateTime } from "luxon";
import { download } from "./export";
import type { Appointment, Occurrence, ScheduleAction } from "./types";

const replies = { pending: "Waiting", accepted: "Going", tentative: "Maybe", declined: "Declined" } as const;

function meetingLink(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

type Props = {
  event?: Appointment;
  item?: Occurrence;
  userId: string;
  zone: string;
  pending: boolean;
  error?: string;
  specificDate: string;
  retry: () => void;
  close: () => void;
  edit: () => void;
  act: (action: ScheduleAction) => void;
};

export function EventDetails({
  event,
  item,
  userId,
  zone,
  specificDate,
  close,
  edit,
  act,
  pending,
  error,
  retry,
}: Props) {
  useSemanticObject(() => {
    if (!event || pending || error) return null;
    const {id,title,revision,startDate,endDate,startTime,endTime,timeZone,allDay,location,recurrence,organizerName} = event;
    const description = clip(event.description, 1000);
    return {type:"event",path:"sem://calendar/events/"+id,name:title,id,title,revision,
      startDate,endDate,startTime,endTime,timeZone,allDay,location,recurrence,organizerName,
      ...(item && {occurrence:{startsAt:item.startsAt,endsAt:item.endsAt}}),
      description:description.text,truncated:description.truncated};
  });
  const [confirm, setConfirm] = useState<"skip" | "cancel">();
  const [linkStatus, setLinkStatus] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [event?.id]);
  // Never carry a destructive confirmation across an organizer revision.
  useEffect(() => {
    setConfirm(undefined);
  }, [event?.revision, item?.startDate]);
  if (!event)
    return (
      <section className="cal-panel" aria-label="Event details">
        <header className="cal-panel-heading">
          <h2>Event</h2>
          <Button aria-label="Close event" variant="ghost" size="icon" onClick={close}>
            <X />
          </Button>
        </header>
        <div className="cal-failure">
          {error ? (
            <>
              <span role="alert">{error}</span>
              <Button variant="outline" onClick={retry}>
                <RefreshCw />
                Retry
              </Button>
            </>
          ) : (
            <span role="status">Loading event…</span>
          )}
        </div>
      </section>
    );
  const owner = event.organizerId === userId;
  const me = event.guests.find((guest) => guest.id === userId);
  const series = event.recurrence !== "none";
  const venue = meetingLink(event.location);
  const warning =
    confirm === "skip"
      ? "Cancel this occurrence for everyone?"
      : series
        ? "Cancel every occurrence for everyone?"
        : "Cancel this event for everyone?";
  const copy = async () => {
    const url = new URL("/calendar", window.location.origin);
    url.searchParams.set("id", event.id);
    url.searchParams.set("date", item?.startDate ?? event.startDate);
    if (!event.allDay) url.searchParams.set("zone", event.timeZone);
    if (item) url.searchParams.set("occurrence", item.startDate);
    try {
      await navigator.clipboard.writeText(url.href);
      setLinkStatus("Event link copied.");
    } catch {
      setLinkStatus("Could not copy the link. Allow clipboard access and try again.");
    }
  };
  return (
    <section
      className="cal-panel"
      aria-label="Event details"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !pending) {
          e.preventDefault();
          if (confirm) setConfirm(undefined);
          else close();
        }
      }}
    >
      <header className="cal-panel-heading">
        <span className="cal-dot" style={{ backgroundColor: swatches[event.color] }} />
        <h2 ref={heading} tabIndex={-1}>
          {series ? "Repeating event" : "Event"}
        </h2>
        <Button size="icon" variant="ghost" title="Copy event link" aria-label="Copy event link" onClick={copy}>
          <Link2 />
        </Button>
        {item && (
          <Button
            size="icon"
            variant="ghost"
            title="Download occurrence"
            aria-label="Download occurrence"
            onClick={() => download(event, item)}
          >
            <Download />
          </Button>
        )}
        <Button size="icon" variant="ghost" aria-label="Close event" onClick={close}>
          <X />
        </Button>
      </header>
      <div className="cal-detail-body">
        {linkStatus && (
          <p role="status" className="cal-hint">
            {linkStatus}
          </p>
        )}
        <h3>{event.title}</h3>
        {!pending && specificDate && !item && (
          <p className="cal-hint" role="status">
            This date is no longer in the current view. Showing the original schedule.
          </p>
        )}
        <div className="cal-detail-line">
          <CalendarDays />
          <div>
            {eventWhen(event, item)}
            {!event.allDay && <small>{event.timeZone}</small>}
            {!event.allDay && item && zone !== event.timeZone && (
              <small>
                {dateLabel(dayOf(DateTime.fromMillis(item.startsAt, { zone })))} · {clockTime(item.startsAt, zone)}{" "}
                – {clockTime(item.endsAt, zone)} · {zone}
              </small>
            )}
          </div>
        </div>
        {series && (
          <div className="cal-detail-line">
            <Repeat2 />
            <div>
              {repeats[event.recurrence]} · until {dateLabel(event.repeatUntil)}
              <small>Starts {dateLabel(event.startDate)}</small>
              {event.excludedDates.length > 0 && <small>Skipped · {event.excludedDates.join(", ")}</small>}
            </div>
          </div>
        )}
        <div className="cal-detail-line">
          <Clock3 />
          <span>{event.availability === "busy" ? "Busy" : "Free"}</span>
        </div>
        {event.location && (
          <div className="cal-detail-line">
            <MapPin />
            {venue ? (
              <a href={venue} target="_blank" rel="noreferrer">
                {event.location}
              </a>
            ) : (
              <span>{event.location}</span>
            )}
          </div>
        )}
        {event.description && (
          <div className="cal-detail-line">
            <AlignLeft />
            <span className="cal-notes">{event.description}</span>
          </div>
        )}
        <div className="cal-detail-line cal-guests-heading">
          <UsersRound /> {event.guests.length + 1} {event.guests.length ? "people" : "person"}
        </div>
        <ul className="cal-guest-list">
          <li>
            <span>
              {event.organizerName}
              {owner ? " (You)" : ""}
            </span>
            <small>Organizer</small>
          </li>
          {event.guests.map((guest) => (
            <li key={guest.id}>
              <span>
                {guest.name}
                {guest.id === userId ? " (You)" : ""}
              </span>
              <small data-response={guest.response}>{replies[guest.response]}</small>
            </li>
          ))}
        </ul>
      </div>
      <footer className="cal-editor-footer">
        {error && (
          <div role="alert" className="cal-error">
            {error}
          </div>
        )}
        {owner ? (
          confirm ? (
            <div className="cal-confirm">
              <p>{warning}</p>
              <div className="cal-row">
                <Button size="sm" variant="outline" disabled={pending} onClick={() => setConfirm(undefined)}>
                  Keep event
                </Button>
                <Button size="sm" variant="destructive" disabled={pending} onClick={() => act(confirm)}>
                  <Trash2 />
                  {confirm === "skip" ? "Cancel occurrence" : series ? "Cancel series" : "Cancel event"}
                </Button>
              </div>
            </div>
          ) : (
            <div className="cal-row">
              <Button size="sm" variant="ghost" disabled={pending} onClick={() => setConfirm("cancel")}>
                <Trash2 />
                {series ? "Cancel series" : "Cancel event"}
              </Button>
              {series && specificDate && item && (
                <Button size="sm" variant="outline" disabled={pending} onClick={() => setConfirm("skip")}>
                  Skip date
                </Button>
              )}
              <Button size="sm" onClick={edit} disabled={pending}>
                <Pencil />
                {series ? "Edit series" : "Edit event"}
              </Button>
            </div>
          )
        ) : me ? (
          <div className="cal-row">
            <span>{series ? "Attend series?" : "Going?"}</span>
            {(
              [
                ["accept", "accepted", "Yes"],
                ["tentative", "tentative", "Maybe"],
                ["decline", "declined", "No"],
              ] as const
            ).map(([action, response, label]) => (
              <Button
                key={action}
                size="sm"
                variant={response === me.response ? "default" : "outline"}
                disabled={pending || response === me.response}
                aria-pressed={response === me.response}
                onClick={() => act(action)}
              >
                {response === me.response && <Check />}
                {label}
              </Button>
            ))}
          </div>
        ) : null}
      </footer>
    </section>
  );
}
