import { useEffect, useState, useImperativeHandle, useLayoutEffect, type Ref } from "react";
import { AlertCircle, CalendarCheck2, Check, Clock3, RefreshCw, X } from "lucide-react";
import { SemanticControl } from "@/components/semantic-control";
import { Button } from "@/components/ui/button";
import { useApi } from "@/lib/api";
import { useOfficeDraft } from "@/lib/office-draft";
import { defaults } from "@/lib/pages/contract";
import { usePageForm } from "@/lib/pages/use-form";
import type { User } from "@/features/auth/AuthGate";
import { createEvent, editEvent, findTime } from "./api";
import { calendarEventPage } from "./schema";
import { dateLabel, prepare, proposal, swatches, toDraft, validateDraft, validateTime } from "./time";
import type { Appointment, Availability, Draft, Schedule } from "./types";
import { ZoneField } from "./ZoneField";

export type CalendarSelection = Schedule & { title: string; color: Draft["color"]; movable: boolean };
export type EditorControls = { select: (slot: Schedule) => boolean; focus: () => void };
type Props = {
  controls: Ref<EditorControls>;
  onSelection: (draft: CalendarSelection | null) => void;
  userId: string;
  source?: Appointment;
  loadError?: string;
  id: string;
  initial: Schedule;
  revision: number;
  reload: () => void;
  retry: () => void;
  close: () => void;
  saved: (event: Appointment) => void;
};
type Checked = { key: string; data?: Availability; error?: string };
const view = calendarEventPage.views.main;
const isRequired = (name: string) =>
  view.params.required.includes(name) ||
  ["startTime", "endTime", "recurrence", "repeatUntil", "color", "availability"].includes(name);
function fields(values: Record<string, unknown>): Draft {
  const { id: _id, ...draft } = values;
  return draft as Draft;
}

/** One working draft for keyboard edits and page invocations. A live update
 * cannot upgrade its pinned revision behind the user's back. */
export function EventEditor({
  controls,
  onSelection,
  userId,
  source,
  id,
  initial,
  loadError,
  revision,
  retry,
  reload,
  saved,
  close,
}: Props) {
  const [pinned, setPinned] = useState(source);
  const [initialSlot] = useState(initial);
  const [requestId] = useState(() => crypto.randomUUID());
  const [checked, setChecked] = useState<Checked>();
  const [discard, setDiscard] = useState(false);
  const [committed, setCommitted] = useState<Appointment>();
  const people = useApi<User[]>("/api/evaluators");
  const peopleOptions = (people.data ?? []).map((person) => ({
    value: person.id,
    label: (person.displayName || person.id) + " · " + person.email,
  }));
  useEffect(() => {
    if (source && !pinned) setPinned(source);
  }, [pinned, source]);
  const stale = Boolean(pinned && source && pinned.revision !== source.revision);
  const wrongOwner = Boolean(pinned && pinned.organizerId !== userId);
  const error = loadError || (wrongOwner ? "Only the organizer can edit this event." : undefined);
  const ready = !error && (!id || Boolean(pinned)) && !people.loading;
  const seed = { ...defaults(view), ...(pinned ? toDraft(pinned) : initialSlot), id };
  const form = usePageForm({
    page: calendarEventPage,
    view: "main",
    ready,
    error,
    initial: seed,
    options: () => ({ people: peopleOptions }),
    loaded: () => ({
      selection: validateTime(draft)
        ? null
        : {
            startDate: draft.startDate,
            endDate: draft.endDate,
            startTime: draft.startTime,
            endTime: draft.endTime,
            timeZone: draft.timeZone,
            allDay: draft.allDay,
          },
      organizerId: userId,
      revision: pinned?.revision ?? 0,
      stale,
      excludedDates: pinned?.excludedDates ?? [],
      conflicts: checked?.key === checkKey ? (checked?.data ?? null) : null,
    }),
    preparePatch: (patch, current) => {
      if ("id" in patch && patch.id !== id) throw new Error("Open that event before editing it.");
      return prepare(patch, fields(current));
    },
    actions: {
      check: async (values) => {
        const draft = fields(values);
        const problem = validateTime(draft);
        if (problem) throw new Error(problem);
        const data = await findTime(proposal(draft, id));
        setChecked({ key: checkKey, data });
        return data;
      },
      save: async (values) => {
        if (stale) throw new Error("Reload this event before saving.");
        if ((values.id || "") !== id || (id && !pinned)) throw new Error("Open the selected event first.");
        const draft = fields(values);
        const problem = validateDraft(draft, userId);
        if (problem) throw new Error(problem);
        if (draft.guestIds.some((id) => !peopleOptions.some((option) => option.value === id))) {
          throw new Error("Select guests from the directory.");
        }
        const result = pinned ? await editEvent(pinned, draft) : await createEvent(draft, requestId);
        setCommitted(result);
        return { id: result.id, revision: result.revision };
      },
    },
  });
  const draft = fields(form.values);
  const dirty =
    form.ready &&
    Object.entries(seed).some(([key, value]) => JSON.stringify(form.values[key]) !== JSON.stringify(value));
  useOfficeDraft(!committed && (dirty || form.pending));
  // Let the shared navigation guard see the committed result before leaving.
  useEffect(() => {
    if (!committed) return;
    const frame = requestAnimationFrame(() => saved(committed));
    return () => cancelAnimationFrame(frame);
  }, [committed, saved]);
  const checkBody = JSON.stringify(proposal(draft, id));
  const checkKey = checkBody + "#" + revision;
  const problem = validateDraft(draft, userId);
  const enabled = form.ready && !stale && !problem;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void findTime(JSON.parse(checkBody), controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setChecked({ key: checkKey, data });
        })
        .catch((error) => {
          if (!controller.signal.aborted) setChecked({ key: checkKey, error: error.message });
        });
    }, 280);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [enabled, checkBody, checkKey]);
  const conflicts = checked?.key === checkKey ? checked : undefined;
  const disabled = form.pending || !form.ready || stale || Boolean(committed);
  const label = (id: string) =>
    id === userId ? "You" : people.data?.find((person) => person.id === id)?.displayName || id;
  const adjust = (patch: Record<string, unknown>) => {
    setDiscard(false);
    form.change(patch);
  };
  const movable = !disabled && (!pinned || pinned.recurrence === "none");
  const { startDate, endDate, startTime, endTime, timeZone, allDay, title, color } = draft;
  useLayoutEffect(() => {
    const slot = { startDate, endDate, startTime, endTime, timeZone, allDay };
    onSelection(form.ready && !validateTime(slot) ? { ...slot, title, color, movable } : null);
  }, [
    onSelection,
    form.ready,
    startDate,
    endDate,
    startTime,
    endTime,
    timeZone,
    allDay,
    title,
    color,
    movable,
  ]);
  useLayoutEffect(() => () => onSelection(null), [onSelection]);
  const focusTitle = () => document.getElementById("cal-edit-title")?.focus({ preventScroll: true });
  useImperativeHandle(controls, () => ({
    focus: focusTitle,
    select: (slot) => {
      if (!movable || validateTime(slot)) return false;
      adjust(slot);
      if (!title) focusTitle();
      return true;
    },
  }));
  function leave(action: "reload" | "close") {
    if (form.pending) return;
    if (action === "reload" && dirty && !discard) {
      setDiscard(true);
      return;
    }
    if (action === "close") close();
    else reload();
  }
  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || form.pending) return;
      if (
        document.querySelector(
          '[role="listbox"],[role="dialog"],[role="menu"],[data-state="open"][aria-expanded="true"]',
        )
      )
        return;
      event.preventDefault();
      close();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [close, form.pending]);
  function field(name: keyof Draft) {
    const declaration = view.params.properties[name];
    const controlId = "cal-edit-" + name;
    const control = (
      <SemanticControl
        id={controlId}
        field={declaration}
        value={draft[name]}
        required={isRequired(name)}
        autoFocus={name === "title" && !id}
        disabled={disabled || (name === "guestIds" && Boolean(people.error))}
        choices={name === "guestIds" ? peopleOptions : undefined}
        change={(value) => adjust({ [name]: value })}
      />
    );
    return (
      <div className="cal-field" data-field={name}>
        <label htmlFor={controlId}>
          {name === "color" && (
            <span className="cal-dot" style={{ backgroundColor: swatches[draft.color] }} />
          )}
          {declaration.ui?.label}
        </label>
        {control}
      </div>
    );
  }
  const scheduleChanges =
    pinned && (pinned.startDate !== draft.startDate || pinned.recurrence !== draft.recurrence);
  return (
    <section className="cal-panel" aria-label="Event editor">
      <header className="cal-panel-heading">
        <h2>
          {pinned?.recurrence && pinned.recurrence !== "none"
            ? "Edit series"
            : id
              ? "Edit event"
              : "New event"}
        </h2>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          disabled={form.pending}
          aria-label="Close event editor"
          onClick={() => leave("close")}
        >
          <X />
        </Button>
      </header>
      {error ? (
        <div className="cal-failure" role="alert">
          {error}
          {!wrongOwner && (
            <Button variant="outline" onClick={retry}>
              Retry
            </Button>
          )}
          <Button onClick={close}>Back to calendar</Button>
        </div>
      ) : !form.ready ? (
        <p role="status" className="cal-failure">
          Loading event…
        </p>
      ) : (
        <form
          className="cal-form"
          onSubmit={(e) => {
            e.preventDefault();
            form.invoke();
          }}
          noValidate
        >
          <div className="cal-editor-body">
            {field("title")}
            <div className="cal-row cal-schedule-title">
              <Clock3 size={15} />
              <span>When</span>
              {field("allDay")}
            </div>
            <div className="cal-schedule" data-all-day={draft.allDay}>
              {field("startDate")}
              {!draft.allDay && field("startTime")}
              {field("endDate")}
              {!draft.allDay && field("endTime")}
            </div>
            <ZoneField
              label="Event time zone"
              value={draft.timeZone}
              disabled={disabled}
              change={(timeZone) => adjust({ timeZone })}
            />
            <div className="cal-row-fields">
              {field("recurrence")}
              {draft.recurrence !== "none" && field("repeatUntil")}
            </div>
            {pinned?.excludedDates.length ? (
              <p className="cal-hint">
                {scheduleChanges
                  ? "Changing the first day or pattern will clear cancelled dates."
                  : "Skipped dates · " + pinned.excludedDates.join(", ")}
              </p>
            ) : null}
            {pinned?.guests.length ? (
              <p className="cal-hint">Rescheduling asks guests to respond again.</p>
            ) : null}
            {field("guestIds")}
            {people.error && (
              <p role="alert">
                Unable to load guests.{" "}
                <Button size="sm" variant="outline" type="button" onClick={people.retry}>
                  Retry
                </Button>
              </p>
            )}
            {problem ? (
              <p role="alert" className="cal-error">
                {problem}
              </p>
            ) : (
              enabled && (
                <div
                  className="cal-availability"
                  data-busy={Boolean(conflicts?.data?.busy.length)}
                  aria-live="polite"
                >
                  {!conflicts ? (
                    <span>Checking availability…</span>
                  ) : conflicts.error ? (
                    <span>
                      Availability unavailable.{" "}
                      <Button size="xs" variant="outline" type="button" onClick={() => form.invoke("check")}>
                        Retry
                      </Button>
                    </span>
                  ) : conflicts.data?.busy.length ? (
                    <>
                      <div className="cal-row">
                        <AlertCircle size={15} />
                        <span>Busy · {conflicts.data.busy.map(label).join(", ")}</span>
                      </div>
                      {conflicts.data.alternatives.length > 0 && (
                        <div className="cal-alternatives">
                          <span>Open times</span>
                          {conflicts.data.alternatives.map((slot) => (
                            <Button
                              key={slot.startDate + slot.startTime}
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={disabled}
                              onClick={() => adjust(slot)}
                            >
                              {slot.startDate === draft.startDate ? null : dateLabel(slot.startDate) + " · "}
                              {slot.startTime}
                            </Button>
                          ))}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="cal-row">
                      <CalendarCheck2 size={15} />
                      <span>{draft.guestIds.length ? "Everyone is available" : "You’re available"}</span>
                    </div>
                  )}
                  {draft.recurrence !== "none" && <span>First occurrence only</span>}
                </div>
              )
            )}
            {field("location")}
            {field("description")}
            <div className="cal-row-fields">
              {field("color")}
              {field("availability")}
            </div>
          </div>
          <footer className="cal-editor-footer">
            {stale && (
              <div role="alert" className="cal-warning">
                The event changed while you were editing.
                <Button type="button" variant="outline" size="sm" onClick={() => leave("reload")}>
                  <RefreshCw />
                  Reload
                </Button>
              </div>
            )}
            {form.error && (
              <div role="alert" className="cal-error">
                {form.error}
              </div>
            )}
            {discard ? (
              <div className="cal-row cal-confirm">
                <span>Discard unsaved changes?</span>
                <Button type="button" size="sm" variant="outline" onClick={() => setDiscard(false)}>
                  Keep editing
                </Button>
                <Button type="button" size="sm" variant="destructive" onClick={() => leave("reload")}>
                  Discard
                </Button>
              </div>
            ) : (
              <div className="cal-row">
                <Button type="button" variant="ghost" disabled={form.pending} onClick={() => leave("close")}>
                  Cancel
                </Button>
                <Button type="submit" disabled={disabled || !draft.title.trim() || Boolean(problem)}>
                  <Check />
                  {form.pending
                    ? "Saving…"
                    : id
                      ? "Save changes"
                      : draft.guestIds.length
                        ? "Save & invite"
                        : "Save event"}
                </Button>
              </div>
            )}
          </footer>
        </form>
      )}
    </section>
  );
}
