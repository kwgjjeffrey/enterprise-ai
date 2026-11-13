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


## Independent Semantics service

`semantics.zhiyuanwangluo.online` uses the same tunnel with a separate hostname route to `127.0.0.1:4210`. It has a separate Linux user, PostgreSQL database, systemd service and release directory under `/opt/semantics`. Recruitment supplies `semantic-assets/` with an invocation declaration inside each metadata YAML; no service code depends on Recruitment models or its deployment mechanism.

Install `semantics.service`, `semantics.example.json` as `/etc/semantics/config.json`, and a private `/etc/semantics/semantics.env` with `SEMANTICS_CONFIG` and `SEMANTICS_DATABASE_URL`. PostgreSQL requires pgvector; create the extension as database administrator. Leave `embedding` null for keyword search. Optional embeddings use a configured HTTP endpoint/model/dimension and an environment variable for its key.

Recruitment signs short-lived native JWTs with `/etc/recruitment/agent-signing.pem`. Configure `ATS_AGENT_PRIVATE_KEY`, `ATS_AGENT_PUBLIC_KEY`, and `ATS_SEMANTICS_ORIGIN`; only the public key is shared with Semantics. Browser sessions remain cookies. Native clients use a one-time PKCE code, rotating refresh credentials and grant introspection; logout revokes native grants. Never copy credentials into release artifacts.

Build both services with `cargo build --locked --release -p ats-server -p semantics-service`. Page contracts originate in frontend feature `schema.ts` files. Run `npm run derive` in `frontend/` to publish complete page YAML, then `npm run typecheck`, `npm run test:pages` and `npm run build`. The build rejects stale generated metadata. Deploy the frontend and its generated Semantics assets from the same commit. Upload immutable release directories with their source revision. Semantics can be released independently using `activate-semantics.sh`; a release affecting both services can use `activate-services.sh`. Place a `validate.json` in the Semantics release that points to that candidate's `assets` directory. `activate-services.sh REVISION EXPECTED_CURRENT_RECRUITMENT_PATH` validates the candidate, switches links under a lock, checks loopback readiness/authentication and restores prior binaries on failure. Back up both databases before applying migrations.

`configure_semantics_domain.py` manages the existing tunnel ingress and the CNAME idempotently. It requires a publisher credential with tunnel configuration and zone DNS edit permissions; the browser dashboard can apply the same record when the CLI credential lacks DNS permissions. Existing unrelated ingress and records are retained.

For a recruitment-only change, upload the candidate `ats-server` and `web/` into its full source revision directory, then run `activate-recruitment.sh REVISION EXPECTED_CURRENT_RELEASE` on the host. It serializes deployment, backs up the recruitment database, preserves prior hashed frontend assets, switches the release atomically, and verifies health and authentication. It restores the previous binary if readiness fails; applied migrations require inspection before database rollback. Semantics remains on its current release. Verify the public signed-in workflow after activation.

## Page performance telemetry

`tracing/README.md` documents the Agent Dev Suite registries, page completion boundary, safe metadata policy and bounded authenticated OTLP intake. Build the frontend with `VITE_ATS_TRACING_ENABLED=1` only when the backend has a configured protected OTLP destination. Set `ATS_CODE_REVISION` to the full source SHA for frontend and server builds. Keep `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` and `OTEL_EXPORTER_OTLP_TRACES_HEADERS` in `/etc/recruitment/ats.env`; never ship credentials in web assets or Git. Copy the unchanged unit registries into the release as `frontend/tracing/registry.json`, `server/tracing/registry.json` and the root `tracing/registry.yaml`.

After deployment, exercise a signed-in page and query `/api/telemetry/status` to distinguish accepted browser batches from delivery/drop counts. Read an exact trace back through Agent Dev Suite with the external protected query configuration and verify browser/client/server/query parent IDs before claiming provider delivery. Static hashed assets are immutable for one year; HTML revalidates. APIs retain `no-store`. `Server-Timing: app` reports API handler duration independently of cross-host clock calibration.

Activation runs `preflight-recruitment.sh` after the backup and permission setup, before switching `current`. It starts the candidate as the service account on reserved loopback port 4292 with the production environment, checks startup/migration compatibility, health and authentication, then stops it. A missing applied migration or configuration error leaves the public service running. The deployment lock serializes use of that port; an occupied port fails closed. Preserve all already-deployed modules/migrations in a compatibility snapshot and record its source digest instead of reverting database state.
