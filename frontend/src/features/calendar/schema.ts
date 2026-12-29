import {
  choice,
  formView,
  identifier,
  integer,
  list,
  object,
  optionalObject,
  savedResult,
  strings,
  temporal,
  text,
} from "@/lib/pages/fields";
import { peopleField } from "@/lib/pages/people";
import type { FieldSchema, PageSchema } from "@/lib/pages/schema";

export const views = { month: "Month", week: "Week", day: "Day", agenda: "Agenda" };
export const filters = {
  all: "My calendar",
  organized: "Organized by me",
  invited: "Invitations",
  pending: "Needs a reply",
  declined: "Declined",
};
export const repeats = {
  none: "Does not repeat",
  daily: "Daily",
  weekdays: "Every weekday",
  weekly: "Weekly",
  biweekly: "Every two weeks",
  monthly: "Monthly",
  yearly: "Yearly",
};
export const colors = {
  jade: "Jade",
  blue: "Blue",
  violet: "Violet",
  coral: "Coral",
  amber: "Amber",
  rose: "Rose",
  slate: "Slate",
};

const word = (description: string): FieldSchema => ({ type: "string", description });
const flag = (description: string): FieldSchema => ({ type: "boolean", description });
const revision = integer("Organizer revision used to prevent stale changes.");
const id = word("Event identifier, shared by all occurrences in a series.");
const zone = (label: string) =>
  text(label, 96, {
    description: "IANA time zone, for example Asia/Shanghai or America/New_York.",
    ui: { label, widget: "text" },
  });
const times = {
  startDate: temporal("Start date", "date"),
  startTime: temporal("Start time", "time"),
  endDate: {
    ...temporal("End date", "date"),
    description: "End date in YYYY-MM-DD. Inclusive for all-day events.",
  },
  endTime: temporal("End time", "time"),
};
const common = {
  id,
  revision,
  organizerId: word("Account that organized the event."),
  title: word("Event title."),
  location: word("Venue or meeting link."),
  startDate: word("First date in the event time zone."),
  endDate: word("Last calendar date in the event time zone."),
  allDay: flag("All-day dates float across viewer time zones."),
  timeZone: word("Event time zone."),
  recurrence: word("Repeat pattern, or none."),
  color: word("Event color."),
  availability: word("Whether the event blocks the participant's time."),
};
const details = {
  ...common,
  organizerName: word("Organizer display name."),
  startTime: word("Local start, HH:mm."),
  endTime: word("Local end, HH:mm."),
  description: word("Agenda or meeting notes."),
  repeatUntil: word("Last possible start date, or empty for a one-time event."),
  excludedDates: strings("Local start dates skipped in the series."),
  guests: list(
    "Invitees and their responses for the entire series.",
    object("Invited account.", {
      id: word("Account ID."),
      name: word("Guest name."),
      response: word("Current guest response."),
    }),
  ),
};
const instance = object("One visible occurrence.", {
  ...common,
  startsAt: integer("Inclusive start as Unix milliseconds."),
  endsAt: integer("Exclusive end as Unix milliseconds."),
  response: word("Organizer, pending, accepted, tentative or declined for the signed-in account."),
});
const current = {
  id: identifier("Open this event or series"),
  occurrence: {
    ...temporal("Selected occurrence", "date"),
    description: "Local startDate of the selected occurrence from items, in the event's time zone.",
    ui: { label: "Occurrence", widget: "hidden" as const },
  },
};
const answer = (label: string, response: string) => ({
  label,
  description: "Respond " + response + " to the whole invitation as the signed-in guest.",
  requires: ["id"],
  returns: object("Recorded response.", { id, response: word("Saved response.") }),
});

const selection = {
  ...times,
  allDay: flag("An all-day selection covers both boundary dates."),
  timeZone: word("IANA zone of the selected local times."),
};

export const calendarPage: PageSchema = {
  asset_path: "recruitment/calendar/schedule",
  display_name: "Calendar",
  screen: "calendar",
  default_view: "main",
  description:
    "Read and filter your schedule, open events, respond to invitations, and cancel a meeting or one occurrence. Use reserve to open an unsaved time selection for the focused date, then recruitment/calendar/event to adjust it, check guests and save.",
  invocation: {
    kind: "page",
    target: "recruitment",
    route: "/calendar",
    handler: "recruitment/calendar/schedule",
  },
  views: {
    main: {
      description:
        "Appointments and invitations visible to the current account. Select by ID to read the full event.",
      params: object(
        "Schedule and event selection.",
        {
          date: {
            ...temporal("Go to date", "date"),
            description: "Date in the visible period, YYYY-MM-DD. Empty means today.",
          },
          mode: choice("Calendar view", views, "week"),
          zone: zone("Display time zone"),
          filter: choice("Show events", filters, "all"),
          q: text("Search events", 120, {
            description: "Search the visible period by title, location or notes.",
            ui: { label: "Search events", widget: "search" },
          }),
          ...current,
        },
        [],
      ),
      returns: object("Visible schedule and open event.", {
        currentUserId: word("Signed-in account."),
        from: word("First visible day."),
        to: word("First day outside the visible period."),
        timeZone: word("Display time zone."),
        items: list("Visible occurrences in the selected period.", instance),
        truncated: flag("More matches are available. Narrow the period or filter."),
        selected: optionalObject("Open event or series, if selected.", details),
      }),
      actions: {
        reserve: {
          label: "New event",
          description:
            "Open the same unsaved selection as New event on this date, in the display time zone. This does not reserve time or invite guests until save on recruitment/calendar/event.",
          returns: object("Proposed time on the calendar.", selection),
        },
        accept: answer("Yes", "accepted"),
        tentative: answer("Maybe", "tentative"),
        decline: answer("No", "declined"),
        skip: {
          label: "Cancel occurrence",
          description: "Organizer only. Cancel the selected occurrence in a series, keeping other dates.",
          requires: ["id", "occurrence"],
          returns: savedResult,
        },
        cancel: {
          label: "Cancel event",
          description: "Organizer only. Cancel this entire event or series for every participant.",
          requires: ["id"],
          returns: savedResult,
        },
      },
    },
  },
};

const availability = {
  busy: strings("Accounts unavailable in the proposed interval. Other appointments stay private."),
  alternatives: list(
    "Up to three later weekday times available to everyone, in the proposed time zone.",
    object("Suggested time.", times),
  ),
};

export const calendarEventPage: PageSchema = {
  asset_path: "recruitment/calendar/event",
  display_name: "Event",
  screen: "calendar",
  default_view: "main",
  description:
    "Schedule an appointment or edit a complete series you organize. Use the existing event ID to edit. Check availability and save explicitly. Time changes reset RSVPs.",
  invocation: {
    kind: "page",
    target: "recruitment",
    route: "/calendar/event",
    handler: "recruitment/calendar/event",
  },
  views: {
    main: formView(
      "The visible event editor. Dates use the event time zone. Repeats end on the last eligible date, up to 1,000 occurrences in ten years.",
      "/calendar/event",
      {
        id: identifier("Event to edit, empty for a new meeting"),
        title: text("Event title", 240),
        ...times,
        allDay: {
          ...flag("Use whole days, including the end date."),
          default: false,
          ui: { label: "All day", widget: "checkbox" },
        },
        timeZone: zone("Event time zone"),
        recurrence: choice("Repeat", repeats, "none"),
        repeatUntil: {
          ...temporal("Repeat until", "date"),
          description: "Inclusive last local start date, YYYY-MM-DD. Required for repeating events.",
        },
        guestIds: peopleField(
          "Guests",
          "Registered guest IDs. Replace with an array to invite or remove guests. The organizer is already attending.",
        ),
        location: text("Location or meeting link", 512),
        description: text("Description", 12000, {
          ui: { label: "Description", widget: "textarea" },
          description: "Agenda or notes shared with invitees.",
        }),
        color: choice("Color", colors, "jade"),
        availability: choice("Show as", { busy: "Busy", free: "Free" }, "busy"),
      },
      ["title", "startDate", "endDate", "timeZone"],
      {
        query: ["id"],
        returns: object("Current draft, its source, and first-slot availability.", {
          selection: optionalObject(
            "Current time block on the calendar canvas. Matches the draft and updates after dragging or resizing. Null while its interval is invalid.",
            selection,
          ),
          organizerId: word("Current organizer account."),
          revision: integer("Revision pinned when editing began, zero for a new meeting."),
          stale: flag("A changed event must be reloaded before saving."),
          excludedDates: strings("Skipped dates on the original series."),
          conflicts: optionalObject(
            "Latest completed availability check for these dates and guests, if available.",
            availability,
          ),
        }),
        actions: {
          check: {
            label: "Check availability",
            description:
              "Check the proposed time for the organizer and all guests. For a repeating event checks its first occurrence only.",
            returns: object("Busy accounts and suggested times.", availability),
          },
          save: {
            label: "Save event",
            description:
              "Save the draft and invitations. A changed start date or repeat pattern clears skipped dates on the series.",
            returns: object("Persisted event.", { id, revision }),
          },
        },
      },
    ),
  },
};
