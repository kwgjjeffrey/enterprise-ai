# Authentication

- Keep provider configuration separate from ATS users and sessions. Use Authorization Code, state, nonce and PKCE and verify OIDC ID tokens against configured issuer, audience and JWKS.
- Protect all recruiting APIs with server-side sessions when auth is configured. Production requires HTTPS and approved accounts. Session tokens are opaque and stored hashed.
- Do not log authorization codes, tokens, session cookies or provider secrets.
