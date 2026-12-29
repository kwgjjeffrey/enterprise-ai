#!/bin/sh
# Run on the host after uploading an immutable recruitment-only release.
set -eu
revision=${1:?Usage: activate-recruitment.sh REVISION EXPECTED_CURRENT_RELEASE}
expected=${2:?Expected current release is required}
case "$revision" in *[!a-zA-Z0-9_-]*|'') echo 'Invalid release name' >&2; exit 2;; esac
exec 9>/run/lock/recruitment-deploy.lock
flock -n 9 || { echo 'Another deployment is active' >&2; exit 1; }
old=$(readlink -f /opt/recruitment/current)
[ "$old" = "$expected" ] || { echo 'The active release changed' >&2; exit 1; }
app=/opt/recruitment/releases/$revision
[ -x "$app/ats-server" ] && [ -f "$app/web/index.html" ] || { echo 'Release is incomplete' >&2; exit 1; }
mkdir -p /opt/recruitment/backups
backup=/opt/recruitment/backups/$revision.dump
[ ! -e "$backup" ] || { echo 'Backup already exists; inspect the prior attempt' >&2; exit 1; }
umask 077
runuser -u postgres -- pg_dump -Fc recruitment > "$backup"
[ -s "$backup" ]
if [ -d "$old/web/assets" ]; then cp -an "$old/web/assets/." "$app/web/assets/"; fi
# The independently versioned Builder is also needed for old share instructions.
if [ ! -e "$app/agent-app-builder" ] && [ -d "$old/agent-app-builder" ]; then
  cp -a "$old/agent-app-builder" "$app/agent-app-builder"
fi
ln -sfn /opt/recruitment/downloads "$app/web/downloads"
chown -R root:recruitment "$app"
chmod -R o-rwx "$app"
sh "$(dirname "$0")/preflight-recruitment.sh" "$app"
success=false
rollback() {
  if [ "$success" != true ]; then
    ln -sfn "$old" /opt/recruitment/current
    systemctl restart recruitment.service
    echo 'Previous binary restored; inspect applied migrations before restoring the database backup.' >&2
  fi
}
trap rollback EXIT
ln -s "$app" /opt/recruitment/current.next
mv -Tf /opt/recruitment/current.next /opt/recruitment/current
systemctl restart recruitment.service
for attempt in $(seq 1 40); do
  if curl --fail --silent --max-time 2 http://127.0.0.1:4182/api/health >/dev/null; then
    code=$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 3 http://127.0.0.1:4182/api/talent)
    [ "$code" = 401 ] || { echo 'Authentication check failed' >&2; exit 1; }
    success=true
    printf 'Activated %s\nPrevious %s\nBackup %s\n' "$revision" "$old" "$backup"
    exit 0
  fi
  sleep 1
done
exit 1
