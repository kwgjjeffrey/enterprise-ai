# Lead domain

- Phone is optional on a lead and required when resolving a Talent by normalized phone. Preserve existing Talent data when linking a lead to it.
- Serialize lead note writes and conversion with a lock on the lead. Copy note bodies, author and provenance to Talent and record conversion within one transaction.
- Converted lead notes are read only. Talent notes are appended on the Talent profile.
