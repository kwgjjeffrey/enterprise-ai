# Aliyun deployment

The hosted preview uses `https://recruitment.zhiyuanwangluo.online`. The dedicated `ats-recruitment` Cloudflare Tunnel forwards the hostname to Axum on `127.0.0.1:4182` on the Aliyun host. The service runs as `recruitment` and connects to its own PostgreSQL database over the local socket.

## Release

1. Build the frontend with `npm ci --prefix frontend` and `npm --prefix frontend run build`. Build the Linux server with `cargo build --locked --release -p ats-server`.
2. Install the binary and `frontend/dist` as `ats-server` and `web/` in `/opt/recruitment/releases/<revision>/`. Point `/opt/recruitment/current` to this release. The service applies migrations when it starts.
3. Install `recruitment.service` and `recruitment-cloudflared.service` in `/etc/systemd/system/`, and copy `ats.env.example` to `/etc/recruitment/ats.env`. Create `/etc/recruitment/auth.json` and `/etc/recruitment/tunnel-token` from private assets. Keep the auth file readable only by root and the ATS service account. Keep the tunnel token root-only.
4. Restart `recruitment.service`, then check the loopback and public `/api/health` endpoints. Verify a signed-out request to `/api/talent` receives 401 and a signed-in browser can load the workspace.

Each release has an independent directory. To roll back, point `current` at the prior release and restart the service. Restore the matching PostgreSQL snapshot if the previous binary predates an applied migration.

## Identity providers

`auth.example.json` shows the provider configuration. Create a Google **Web application** OAuth client with the exact callback `https://recruitment.zhiyuanwangluo.online/api/auth/google/callback`. ATS admits verified Google accounts listed under `allowed_emails`. Other OIDC providers can be configured as additional entries, each with its own `/api/auth/<id>/callback`. The initial provider implementation uses RS256 signatures and a verified email claim.

The Aliyun host could not reach Google's server-side token and key endpoints directly. The dedicated `oauth-egress/` Worker permits only the configured origin IP and bearer credential. It forwards the fixed Google endpoints, checks the expected OAuth client and callback, and returns the ID token or signing keys. Configure `GOOGLE_CLIENT_ID`, `OAUTH_CALLBACK`, `ORIGIN_IP` and the `RELAY_SECRET` secret for that Worker. The deployed Google provider points `token_endpoint` to the Worker’s `/token`, `jwks_uri` to `/keys`, and uses the matching `relay_bearer`. Authorization still takes place at Google in the browser.

The assistant uses the published Recruitment Superpower installer. Client downloads are served from `/opt/recruitment/downloads/recruitment-superpower`; each web release links its `web/downloads` to `/opt/recruitment/downloads`. The browser installer command passes the page origin and configured WebSocket port.

Client releases use `packaging/release.py build`, `publish`, `accept` and `promote`, with `release.json` as the recipe. Publish immutable versions before promoting the signed stable channel. Keep `RECRUITMENT_SIGNING_KEY` outside the repository.
