# User data implementation

The implementation and current boundaries are documented in [User data assets](user-data-assets.md). Each user has a dedicated PostgreSQL schema; browser and Agent imports share an idempotent begin/batch/complete protocol, and SQL consumers cannot read an unfinished import.
