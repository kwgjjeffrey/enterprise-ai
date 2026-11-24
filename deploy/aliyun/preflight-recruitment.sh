#!/bin/sh
# Validate a candidate with production configuration against a fresh isolated DB.
# Run under activate-recruitment.sh's deployment lock, after the database backup.
set -eu
app=${1:?Candidate release path is required}
unit=recruitment-preflight
port=4292
database=recruitment_preflight_$$
sem_database=semantics_preflight_$$
sem_config=
candidate_config=${2:-$(sed -n 's/^ATS_EMBEDDED_SEMANTICS_CONFIG=//p' /etc/recruitment/ats.env)}

[ -x "$app/ats-server" ] && [ -f "$app/web/index.html" ]
[ -z "$(ss -H -ltn "sport = :$port")" ] || { echo 'Preflight port is occupied' >&2; exit 1; }
cleanup() {
    systemctl stop "$unit.service" >/dev/null 2>&1 || true
    systemctl reset-failed "$unit.service" >/dev/null 2>&1 || true
    runuser -u postgres -- dropdb --if-exists "$database" >/dev/null
    if [ -n "$sem_config" ]; then
        runuser -u postgres -- dropdb --if-exists "$sem_database" >/dev/null
        rm -f "$sem_config"
    fi
}
trap cleanup EXIT HUP INT TERM
runuser -u postgres -- createdb --owner=recruitment "$database"
set -- /usr/bin/env DATABASE_URL="postgresql:///$database?host=/var/run/postgresql&user=recruitment"     ATS_SERVER_ADDR="127.0.0.1:$port" ATS_FRONTEND_DIR="$app/web" ATS_PAGE_RUNNER_DIR="$app/page-runner"
if [ -n "$candidate_config" ]; then
    [ -z "$(ss -H -ltn 'sport = :4291')" ] || { echo 'Semantics preflight port is occupied' >&2; exit 1; }
    sem_config=$(mktemp /run/ats-semantics-preflight.XXXXXXXX)
    jq '.listen="127.0.0.1:4291" | .embedding=null' "$candidate_config" > "$sem_config"
    chown root:recruitment "$sem_config"
    chmod 0640 "$sem_config"
    runuser -u postgres -- createdb --owner=recruitment "$sem_database"
    runuser -u postgres -- psql -Xq -v ON_ERROR_STOP=1 "$sem_database" -c 'CREATE EXTENSION vector'
    set -- "$@" ATS_EMBEDDED_SEMANTICS_CONFIG="$sem_config"        SEMANTICS_DATABASE_URL="postgresql:///$sem_database?host=/var/run/postgresql&user=recruitment"
fi
systemd-run --quiet --collect --unit="$unit"     --property=User=recruitment --property=Group=recruitment     --property=EnvironmentFile=/etc/recruitment/ats.env     "$@" "$app/ats-server"
for attempt in $(seq 1 40); do
    if curl --fail --silent --max-time 2 "http://127.0.0.1:$port/api/health" >/dev/null; then
        code=$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 3 "http://127.0.0.1:$port/api/talent")
        [ "$code" = 401 ] || { echo 'Candidate authentication check failed' >&2; exit 1; }
        if [ -f "$app/page-runner/index.html" ]; then
            curl --fail --silent --max-time 3 "http://127.0.0.1:$port/pages/preflight" | grep -q 'Page Runner' || { echo 'Independent page runner preflight failed' >&2; exit 1; }
        fi
        if [ -n "$sem_config" ]; then
            curl -fsS --max-time 3 "http://127.0.0.1:$port/v1/health" | jq -e '.service=="semantics"' >/dev/null
            curl -fsS --max-time 3 'http://127.0.0.1:4291/health' | jq -e '.service=="semantics"' >/dev/null
            [ "$(curl -sS --max-time 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/v1/search?q=job")" = 401 ]
        fi
        echo 'Candidate preflight passed with a fresh isolated database and production configuration'
        exit 0
    fi
    systemctl is-active --quiet "$unit.service" || { echo 'Candidate preflight failed; public service was not switched' >&2; exit 1; }
    sleep 1
done
echo 'Candidate preflight timed out; public service was not switched' >&2
exit 1
