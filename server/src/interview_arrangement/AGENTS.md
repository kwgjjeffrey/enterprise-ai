# Interview arrangement domain

- Own interview scheduling, venue, minutes, inbox and completion here.
- Registered interviewer accounts are foreign keys. Store instants as timestamptz and the display time zone separately.
- Feedback completion takes the arrangement row lock in the same transaction as feedback creation.
- Public APIs preserve epoch-millisecond timestamps and existing frontend fields.
