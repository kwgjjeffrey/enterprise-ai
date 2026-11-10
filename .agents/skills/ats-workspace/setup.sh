#!/bin/sh

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

mode=start
case "${1-}" in
    --install-only) mode=install; shift ;;
    --update) mode=update; shift ;;
    --help|-h)
        printf 'Usage: sh setup.sh [--update|--install-only] [http(s)://web-origin]\n'
        exit 0 ;;
esac
[ "$#" -le 1 ] || fail "Pass at most one ATS web origin."
command -v python3 >/dev/null 2>&1 || fail "Install Python 3 to set up the ATS Skill."

skill=$(python3 -c 'from pathlib import Path; import sys; print(Path(sys.argv[1]).resolve().parent)' "$0") || exit 1
checkout=$(CDPATH= cd "$skill/../../.." && pwd -P) || exit 1
origin=${1:-${ATS_WEB_ORIGIN:-https://recruitment.zhiyuanwangluo.online}}
case "$origin" in
    https://?*|http://?*) ;;
    *) fail "Pass the ATS web origin starting with http:// or https://." ;;
esac
case "${origin#*://}" in
    */*|*\?*|*\#*|*@*|*[[:space:][:cntrl:]]*)
        fail "Pass the ATS web origin without a path, query, fragment, or credentials." ;;
esac

if [ "$mode" = update ]; then
    command -v git >/dev/null 2>&1 || fail "Install Git to update the ATS checkout."
    git -C "$checkout" rev-parse --abbrev-ref --symbolic-full-name '@{upstream}' >/dev/null 2>&1 ||
        fail "This ATS checkout has no tracked Git upstream. Configure its trusted release source first."
    changes=$(git -C "$checkout" status --porcelain) || exit 1
    [ -z "$changes" ] || fail "Commit or stash your ATS changes before updating."
    git -C "$checkout" pull --ff-only --no-rebase || exit 1
    if sh "$checkout/daemon/start.sh" --status "$origin" >/dev/null 2>&1; then
        printf 'Restart the running daemon to load the updated code.\n'
    fi
    exec sh "$skill/setup.sh" "$origin"
fi

python3 - "$skill" "${ATS_SKILLS_DIR:-$HOME/.agents/skills}" <<'PY' || exit 1
from pathlib import Path
import sys

source = Path(sys.argv[1])
install_dir = Path(sys.argv[2]).expanduser()
install_dir.mkdir(parents=True, exist_ok=True)
entry = install_dir / source.name
try:
    entry.symlink_to(source, target_is_directory=True)
    print(f"Installed ATS Skill at {entry}")
except FileExistsError:
    if entry.resolve() != source:
        sys.exit(f"An ATS Skill already exists at {entry}. Move it aside before installing this checkout.")
PY

[ "$mode" != install ] || exit 0
case "$(uname -s)" in
    Darwin) open "$origin/talent" || exit 1 ;;
    *)
        command -v xdg-open >/dev/null 2>&1 || fail "Open $origin/talent in your browser, then run daemon/start.sh."
        xdg-open "$origin/talent" || exit 1 ;;
esac
exec sh "$checkout/daemon/start.sh" "$origin"
