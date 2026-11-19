# Authentication

- Keep provider configuration separate from ATS users and sessions. Use Authorization Code, state, nonce and PKCE and verify OIDC ID tokens against configured issuer, audience and JWKS.
- Protect all recruiting APIs with server-side sessions when auth is configured. Production requires HTTPS and approved accounts. Session tokens are opaque and stored hashed.
- Do not log authorization codes, tokens, session cookies or provider secrets.

- Platform account IDs are immutable readable text represented by `UserId`; business records and grants retain UUIDs. Derive a new ID only from the verified initial email prefix or configured SSO claim, and allocate it transactionally. `(issuer,subject)` remains the login identity; later profile changes never rename it. Old UUID history is migration compatibility only. Never weaken the native same-account refresh check.
