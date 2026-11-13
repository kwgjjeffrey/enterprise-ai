# Talent domain

- PostgreSQL is the source of truth. Keep phone values unique for Talent identity, but accept free-form phone input without format validation. Store resume sections in the `resume` JSONB column and expose typed DTOs.
- Search and filter in `dao.rs`; validate inputs and page bounds in `service.rs`; map errors to HTTP in `api.rs`. Keep search reads and counts consistent for a given query.
- Keep list responses compact and do not put contact details in them. Update the frontend contract if the API changes.
