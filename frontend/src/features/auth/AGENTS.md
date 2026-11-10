# Web authentication

- Fetch the current session before mounting protected pages. Use the provider list from the API.
- Keep the session in the server's HttpOnly cookie. Never store tokens in React state, browser storage or the chat runtime.
