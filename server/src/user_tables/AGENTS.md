# Personal table storage

- Derive owner and semantic namespace from authenticated identity. Validate names/types before SQL identifier composition; bind data values.
- Create independent typed physical tables in the owner's dedicated `u_<immutable user ID>` PostgreSQL schema, retaining the user-defined table name, with forced owner row security and read-only grants for the SQL executor.
- Keep storage ownership and pending-registration recovery in ATS. Store the complete authoritative semantic definition in Semantics, without service deployment.
- Cross-service registration failure leaves explicit recoverable pending state. A retry must not import committed initial rows again.

- In-progress imports are not queryable assets. Commit each batch with its indexed content-hash receipt; complete only after the expected row count, then register metadata. Preserve safe replay and owner-only cancellation.
