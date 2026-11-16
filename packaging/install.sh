#!/bin/sh
set -eu
command -v python3 >/dev/null 2>&1 || { echo 'Python 3.9+ is required.' >&2; exit 1; }
python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))' || { echo 'Python 3.9+ is required.' >&2; exit 1; }
command -v openssl >/dev/null 2>&1 || { echo 'OpenSSL is required.' >&2; exit 1; }
download_dir=$(mktemp -d)
trap 'python3 -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$download_dir"' EXIT
if ! curl -q --fail --silent --location --max-redirs 4 --proto '=https' --proto-redir '=https' --max-time 30 \
  'https://github.com/kwgjjeffrey/recruitment-superpower/releases/latest/download/installer.py' \
  -o "$download_dir/installer.py"; then
  curl -q --fail --silent --show-error --proto '=https' --max-time 30 \
    'https://recruitment.zhiyuanwangluo.online/downloads/recruitment-superpower/installer.py' \
    -o "$download_dir/installer.py"
fi
case "${1-}" in
  install|start|status|check|upgrade|rollback|stop|restart)
    python3 "$download_dir/installer.py" "$@"
    exit 0
    ;;
esac
# The web button is one setup command: install current components, then load them.
python3 "$download_dir/installer.py" install "$@"
python3 "$download_dir/installer.py" start "$@"
