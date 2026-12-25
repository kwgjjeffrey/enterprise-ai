# Calendar

Calendar uses the existing authenticated workspace, application switcher and directory. No ATS recruiting record grants access to a meeting. The signed-in account must be the organizer or a current guest to read its contents.

## Working with the calendar

Open `/calendar` in Week view and switch to Day, Month or Agenda as needed. The address retains the selected date, view, display zone, search, invitation filter and optional event selection. Search scans the displayed period by title, location and notes. **My calendar** hides declined invitations. **Declined** lets a guest find one again and change their answer.

Click an empty time or drag a range on the calendar. The time grid previews a 15-minute start position on hover. A click opens a one-hour draft. In Month view a click selects the date. The title field is ready for typing. The dashed event on the calendar reflects the draft. Move or resize it or choose another slot, then save once. A second click on the time grid keeps the existing duration and event zone. An explicit drag chooses a new duration. **New event** also opens an editable proposal. The event editor can change its zone, guests, availability, color, repeat pattern, venue or meeting link, and notes. The organizer can move or resize a one-time event directly on the grid. Open a repeating event to edit the series, skip one date or cancel the series. Skipping the last occurrence is rejected. Changes to the first date or repeat pattern clear prior skips.

Registered guests receive the event in their own Calendar. Their Yes, Maybe and No responses are visible to participants. Responses cover the whole series. A change to timing, time zone or recurrence asks guests to reply again. Text, color and venue edits retain responses. Removing someone revokes their access, including access through an earlier link. **Copy event link** omits the assistant thread and the description. **Download occurrence** exports the selected occurrence as an iCalendar file without the guest list. External invitation mail, external calendar synchronization, reminders, room reservation and moving just one date in a series are outside this implementation.

Opening an edit link directly locates the meeting in the display time zone. For a series, the grid marks the requested occurrence while the form edits the series. Changing the date in a one-time draft moves the grid with it. You can browse other weeks without losing the draft. Cancelling returns to the original date.

## Agent operations

Both surfaces use the `main` view. The source is [schema.ts](../frontend/src/features/calendar/schema.ts). The frontend derives the published page declarations. The same form controller validates keyboard changes and Agent patches. The same API verifies account identity, access and revisions on every write.

| Surface | Page asset | Reads and actions |
| --- | --- | --- |
| `/calendar` | `recruitment/calendar/schedule` | Read visible instances, the selected event, guests and responses. Change `date`, `mode`, `zone`, `filter`, `q`, `id` or `occurrence`. Run `reserve` to open an unsaved proposal, or use `accept`, `tentative`, `decline`, `skip` or `cancel` on a saved event. |
| `/calendar/event` or `/calendar/event?id=…` | `recruitment/calendar/event` | Read the current `selection` with dates, wall times, zone and all-day status. Patch that draft in place and inspect account choices and the organizer revision. Run `check` for the first proposed time and `save` to persist. |

To open an event from the schedule, use its shared `id` and the occurrence's `startDate` as `occurrence`. The occurrence key always uses the event zone. The selected day shown on the viewer's calendar can differ. A single-date cancellation requires a specific occurrence in the current results. Use the series ID to edit an existing event. Leaving `id` out of a patch on an open editor preserves that editor. For a new event enter the new-event surface with an empty ID.

For example, apply this draft to the event page. Inspect the state and availability, then send `{"action":"save"}` only when ready to commit.

```json
{
  "title": "上海项目评审",
  "startDate": "2027-03-08",
  "endDate": "2027-03-08",
  "startTime": "10:00",
  "endTime": "10:45",
  "timeZone": "Asia/Shanghai",
  "description": "进展和风险\n次の計画 · 일정 🚀",
  "guestIds": [],
  "action": "check"
}
```

The eight [HTTP function assets](../semantic-assets/recruitment/api/calendar/) expose the same operations for direct API clients. The server derives the organizer from the authenticated session. Supplying an organizer field fails validation.

| Request | Contract |
| --- | --- |
| `GET /api/calendar/events` | `from`, exclusive `to`, `timeZone`, optional `q` and `filter`. One to 93 days. The first 1,000 matches are returned in start order with ID as tie-breaker. Narrow the interval or filter when `truncated` is true. |
| `GET /api/calendar/events/{id}` | Full meeting, guests, exclusions and organizer revision. Missing and inaccessible meetings both return 404. |
| `POST /api/calendar/events` | Create a complete meeting. Supply a fresh UUID `requestId` for safe retry of the same payload. The editor does so automatically. |
| `PUT /api/calendar/events/{id}` | Replace a complete meeting as its organizer, including the desired guest ID array and `expectedRevision`. |
| `DELETE /api/calendar/events/{id}` | Cancel for everyone as the organizer using `expectedRevision` in the JSON body. |
| `POST /api/calendar/events/{id}/skip` | Cancel `occurrenceDate` using `expectedRevision`. |
| `POST /api/calendar/events/{id}/respond` | Guests send `expectedRevision`, their own `expectedResponse` and a new `response` of `accepted`, `tentative` or `declined`. |
| `POST /api/calendar/availability` | Check a proposed interval with up to 100 guests. Only the organizer can exclude their own meeting via `excludeEventId`. The response contains busy account IDs and alternative times. |

## Dates, availability and reliability

* Dates use `YYYY-MM-DD`, local times use `HH:mm` and zones use IANA names. Dates are accepted from 1970 through 2200. A meeting can cover up to 366 calendar days. Timed intervals include the start and exclude the end, so adjacent meetings do not conflict. Unix timestamps in schedule results use milliseconds.
* An all-day event has an **inclusive** end date. Its day labels float across time zones. Display and free/busy both use those labels, including between Pacific/Kiritimati and Pacific/Pago_Pago. FullCalendar and downloaded iCalendar files use the following date as their exclusive end.
* Daily, weekday, weekly, biweekly, monthly and yearly patterns use the organizer's wall clock and an inclusive repeat-until date. A series is bounded to 1,000 occurrences and a 3,660-day horizon. A missing first local time is rejected. Later missing local times and nonexistent month or leap dates are skipped. An ambiguous time uses its earlier instant.
* Conflict checks are advisory. They cover the first proposed interval of a series. Declined invitations and events marked Free do not block time. For a busy same-day timed proposal up to nine hours long, the service checks later weekday starts at half-hour increments within 09:00–18:00 over the next seven days, including later times today. It suggests up to three available slots. This does not reserve the resource. Private titles, rooms and guest lists stay hidden.
* UI labels are English. Event text is Unicode. The regression cases exercise Chinese, Japanese, Korean, multiline notes and emoji through storage and retrieval. Search uses literal case-insensitive substrings. The iCalendar writer escapes control lines and folds at 75 UTF-8 bytes without splitting characters.
* [Migration 0040](../server/migrations/0040_calendar.sql) stores events, guests, materialized occurrences and creation receipts. The PostgreSQL transaction takes an event lock before checking the organizer revision or an individual guest's response. Competing organizer edits receive a 409 on a stale revision. Different guests can reply without invalidating each other's responses. Repeated creates with a matching account, request ID and payload return the same event. The same ID with changed content or after cancellation returns 409. Receipts outlive cancellation.
* The server notifies all affected accounts in the transaction, including removed guests. The browser treats a WebSocket message as a signal to read the authorized API again. A burst queues at most one further read per resource. Changing a query cancels superseded work. An existing draft keeps its starting revision, visibly blocks stale saves and requires an explicit discard to reload edits. Unsaved drafts live in the browser tab. A navigation guard warns before leaving.

## Component selection and local verification

The standalone Omni Builder installation was unavailable during this work. The checked-in [Omni source manifest](../frontend/src/components/omni/source.json), its actual `AutoInput`, registered-person source, temporal adapters and the Recruitment Builder component instructions were inspected. The calendar reuses `SemanticControl` for text, guests, choices, checkboxes, dates and times. Dates use the existing DayPicker/Popover adapter, time parts and fixed choices use the shared Radix Select. No mother component was changed. The left date navigator uses the shared DayPicker calendar directly. FullCalendar's standard React, DayGrid, TimeGrid, List, Interaction and Luxon plugins own grid layout, selection, drag and resize. The fixed choice control lacks searchable IANA names, so both zone fields use the same Base UI Combobox and host portal. Only a selected zone enters the shared page state.

The local Agent Dev Suite cases require a migrated disposable database, the matching API and the fixture accounts. Each run owns its events and creation receipts and removes them in cleanup. The browser uses an isolated chat transport to invoke the actual page bridge. Its business API, login and live update WebSocket use the running services. This covers page invocation behavior independently of natural-language model or production daemon behavior.

| Check | Evidence |
| --- | --- |
| `cargo test --locked -p ats-server calendar::` | Eight server tests covering repeated and missing hours, recurrence, weekday suggestions, date validation and authority. |
| `cd frontend && node_modules/.bin/tsx --test scripts/calendar.test.ts` | Seven page, time and export tests. |
| `ats.office.calendar.api` | Run `20261224T140050Z-f333fc87`, round `20261224T144119Z-bf2b3bc3`, covers 64 assertions, including guest isolation, retries after cancellation, concurrent saves and replies, cross-zone free/busy, multilingual search and the response cap. |
| `ats.office.calendar.gui` | Run `20261224T141005Z-828559df`, round `20261224T144119Z-13f810ad`, covers 59 assertions at 1440×970 and 390×844, including all four views, drag and resize, keyboard selection, Escape and focus, guest lookup, date clearing, stale drafts, series edits and skips, download, live guest changes, explicit and implicit event targeting, Agent save, reload and failure recovery. |

A development query-plan comparison used transaction-local tables with 60,000 synthetic meetings, 1,500 accounts, one guest per meeting and 75 candidate slots. Separate account-index lookups removed a full events scan for the schedule. Materializing the bounded busy set reduced event lookups from 1,755 to 65 in the sampled plan. These are local PostgreSQL diagnostics. Production rollout and browser acceptance are tracked by the workspace release.
