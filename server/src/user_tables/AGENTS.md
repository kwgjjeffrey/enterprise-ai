# Personal table storage

- Derive owner and semantic namespace from authenticated identity. Validate names/types before SQL identifier composition; bind data values.
- Create independent typed physical tables in `user_data`, with forced owner row security and read-only grants for the SQL executor.
- Keep storage ownership and pending-registration recovery in ATS. Store the complete authoritative semantic definition in Semantics, without service deployment.
- Cross-service registration failure leaves explicit recoverable pending state. A retry must not import committed initial rows again.
