# Application domain

- A Talent and Job pair identifies one application. Keep job and candidate records canonical in their own domains.
- Write each stage change and its history in a single transaction. A retried request for the current stage is a no-op.
