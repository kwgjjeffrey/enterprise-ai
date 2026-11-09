# Talent domain

- PostgreSQL is the source of truth. Keep normalized E.164 phone numbers unique. Store resume sections in the `resume` JSONB column and expose typed DTOs.
- Search and filter in `dao.rs`; validate inputs and page bounds in `service.rs`; map errors to HTTP in `api.rs`. Keep search reads and counts consistent for a given query.
- Keep list responses compact and do not put contact details in them. Update the frontend contract if the API changes.
