#!/bin/sh
# Validate a candidate with production configuration against a fresh isolated DB.
# Run under activate-recruitment.sh's deployment lock, after the database backup.
set -eu
app=${1:?Candidate release path is required}
unit=recruitment-preflight
port=4292
database=recruitment_preflight_$$
[ -x "$app/ats-server" ] && [ -f "$app/web/index.html" ]
[ -z "$(ss -H -ltn "sport = :$port")" ] || { echo 'Preflight port is occupied' >&2; exit 1; }
cleanup() {
    systemctl stop "$unit.service" >/dev/null 2>&1 || true
    systemctl reset-failed "$unit.service" >/dev/null 2>&1 || true
    runuser -u postgres -- dropdb --if-exists "$database" >/dev/null
}
trap cleanup EXIT HUP INT TERM
runuser -u postgres -- createdb --owner=recruitment "$database"
systemd-run --quiet --collect --unit="$unit" \
    --property=User=recruitment --property=Group=recruitment \
    --property=EnvironmentFile=/etc/recruitment/ats.env \
    /usr/bin/env DATABASE_URL="postgresql:///$database?host=/var/run/postgresql&user=recruitment" \
    ATS_SERVER_ADDR="127.0.0.1:$port" ATS_FRONTEND_DIR="$app/web" ATS_PAGE_RUNNER_DIR="$app/page-runner" "$app/ats-server"
for attempt in $(seq 1 40); do
    if curl --fail --silent --max-time 2 "http://127.0.0.1:$port/api/health" >/dev/null; then
        code=$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 3 "http://127.0.0.1:$port/api/talent")
        [ "$code" = 401 ] || { echo 'Candidate authentication check failed' >&2; exit 1; }
        if [ -f "$app/page-runner/index.html" ]; then
            curl --fail --silent --max-time 3 "http://127.0.0.1:$port/pages/preflight" | grep -q 'Page Runner' || { echo 'Independent page runner preflight failed' >&2; exit 1; }
        fi
        echo 'Candidate preflight passed with a fresh isolated database and production configuration'
        exit 0
    fi
    systemctl is-active --quiet "$unit.service" || { echo 'Candidate preflight failed; public service was not switched' >&2; exit 1; }
    sleep 1
done
echo 'Candidate preflight timed out; public service was not switched' >&2
exit 1
