# Page metadata compiler

- Derive from the same schema modules imported by React. Publish complete metadata including invocation declarations; strip rendering hints.
- Output is deterministic and contains no origins, credentials, fixture paths or runtime state. Build checks must fail when committed metadata is stale.
