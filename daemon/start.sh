#!/bin/sh

usage() {
    printf 'Usage: sh daemon/start.sh [--status] [http(s)://web-origin]\n'
}

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

mode=start
case "${1-}" in
    --help|-h) usage; exit 0 ;;
    --status) mode=status; shift ;;
esac
[ "$#" -le 1 ] || { usage >&2; exit 2; }

origin=${1:-${ATS_WEB_ORIGIN:-http://127.0.0.1:4183}}
port=${ATS_DAEMON_PORT:-4184}
case "$origin" in
    https://?*|http://?*) ;;
    *) fail "Pass the ATS page origin starting with http:// or https://." ;;
esac
case "${origin#*://}" in
    */*|*\?*|*\#*|*@*|*[[:space:][:cntrl:]]*)
        fail "Pass the ATS page origin without a path, query, fragment, or credentials." ;;
esac
case "$port" in
    *[!0-9]*) fail "ATS_DAEMON_PORT must be a number between 1 and 65535." ;;
esac
[ "${#port}" -le 5 ] && [ "$port" -ge 1 ] && [ "$port" -le 65535 ] ||
    fail "ATS_DAEMON_PORT must be a number between 1 and 65535."
command -v curl >/dev/null 2>&1 || fail "Install curl to check the local daemon."

address="127.0.0.1:$port"

if [ "$mode" = start ]; then
    skill_setup="$(dirname "$0")/../.agents/skills/ats-workspace/setup.sh"
    sh "$skill_setup" --install-only "$origin" || exit 1
fi

probe() {
    response=$(curl -q --noproxy '*' --silent --connect-timeout 1 --max-time 2 --max-filesize 1024 \
        --header "Origin: $origin" --write-out '|%{http_code}' "http://$address/api/status" 2>/dev/null)
    case "$?:$response" in
        '0:ats-daemon/1|200') state=running ;;
        '0:ats-daemon/1|403') state=wrong_origin ;;
        7:*) state=stopped ;;
        *) state=conflict ;;
    esac
}

report() {
    case "$state" in
        running)
            printf 'ATS daemon is already running on %s for %s.\n' "$address" "$origin"
            exit 0 ;;
        wrong_origin)
            fail "ATS daemon is running on $address for a different web origin. Stop it from its terminal with Ctrl+C, then rerun this command." ;;
        conflict)
            printf '%s is occupied by another service or a daemon that did not answer the status check.\n' "$address" >&2
            if command -v lsof >/dev/null 2>&1; then
                lsof -nP -iTCP:"$port" -sTCP:LISTEN >&2 || :
            fi
            fail "Free that port before retrying. The ATS page is configured to connect to $address." ;;
    esac
}

probe
report
[ "$mode" = start ] || fail "ATS daemon is not running on $address."

command -v cargo >/dev/null 2>&1 || fail "Install Rust with Cargo to start the ATS daemon."
command -v codex >/dev/null 2>&1 || fail "Install the Codex CLI to start the ATS daemon."
codex login status >/dev/null 2>&1 || fail "Sign in with 'codex login', then rerun this command."
CDPATH= cd "$(dirname "$0")/.." || exit 1

# Check again before Cargo starts. If another launch wins the bind race, use it.
probe
report
ATS_WEB_ORIGIN="$origin" ATS_DAEMON_PORT="$port" cargo run --locked -p ats-daemon &
child=$!
stop() {
    kill -TERM "$child" 2>/dev/null || :
    wait "$child" 2>/dev/null || :
    exit "$1"
}
trap 'stop 130' INT
trap 'stop 143' TERM
wait "$child"
result=$?
trap - INT TERM

if [ "$result" -ne 0 ]; then
    probe
    report
fi
exit "$result"
