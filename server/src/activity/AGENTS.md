# Activity domain

- All activities belong to one application. Keep per-kind fields typed and preserve the interview arrangement relationship.
- Creation of interview feedback and completion or creation of its arrangement must share a transaction. Keep the arrangement lock and database uniqueness constraint in place.
