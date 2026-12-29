-- A series has a single organizer, one set of responses, and a finite set of
-- indexed occurrences. Local date labels survive daylight-saving transitions.
CREATE TABLE calendar_events (
    id uuid PRIMARY KEY,
    organizer_id text NOT NULL REFERENCES auth_users(id),
    revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
    title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 240),
    location text NOT NULL DEFAULT '' CHECK (char_length(location) <= 512),
    description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 12000),
    time_zone text NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    start_time time NOT NULL,
    end_time time NOT NULL,
    all_day boolean NOT NULL,
    recurrence text NOT NULL CHECK (recurrence IN ('none','daily','weekdays','weekly','biweekly','monthly','yearly')),
    repeat_until date,
    excluded_dates text[] NOT NULL DEFAULT '{}',
    color text NOT NULL CHECK (color IN ('jade','blue','violet','coral','amber','rose','slate')),
    availability text NOT NULL CHECK (availability IN ('busy','free')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (end_date >= start_date AND (all_day OR (end_date,end_time) > (start_date,start_time))),
    CHECK ((recurrence = 'none') = (repeat_until IS NULL)),
    CHECK (repeat_until IS NULL OR repeat_until >= start_date)
);
CREATE INDEX calendar_events_organizer ON calendar_events(organizer_id, id);

CREATE TABLE calendar_guests (
    event_id uuid NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
    user_id text NOT NULL REFERENCES auth_users(id),
    response text NOT NULL DEFAULT 'pending' CHECK (response IN ('pending','accepted','tentative','declined')),
    responded_at timestamptz,
    PRIMARY KEY(event_id, user_id)
);
CREATE INDEX calendar_guests_account ON calendar_guests(user_id, event_id) INCLUDE (response);

-- Millisecond intervals are half-open. All-day display is based on local
-- dates, not a fixed 24-hour duration, including in a different viewer zone.
CREATE TABLE calendar_occurrences (
    event_id uuid NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
    start_date date NOT NULL,
    end_date date NOT NULL,
    starts_at bigint NOT NULL,
    ends_at bigint NOT NULL,
    PRIMARY KEY(event_id, start_date),
    CHECK (ends_at > starts_at AND end_date >= start_date)
);
CREATE INDEX calendar_occurrences_window ON calendar_occurrences
    USING gist (int8range(starts_at, ends_at, '[)'));

-- Idempotency receipts outlive cancellation. Replaying a lost POST response
-- must never create a second meeting, including after the original was deleted.
CREATE TABLE calendar_creation_receipts (
    organizer_id text NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    request_id uuid NOT NULL,
    event_id uuid NOT NULL,
    fingerprint bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(organizer_id, request_id)
);
