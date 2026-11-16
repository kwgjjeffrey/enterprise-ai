#!/bin/sh
# Run on the Aliyun host after immutable directories are uploaded. No secrets in releases.
set -eu
revision=${1:?Usage: activate-services.sh REVISION EXPECTED_RECRUITMENT_RELEASE}
expected=${2:?Expected current recruitment release is required}
case "$revision" in *[!a-zA-Z0-9_-]*|'') echo 'Invalid release name' >&2; exit 2;; esac
exec 9>/run/lock/recruitment-deploy.lock
flock -n 9 || { echo 'Another deployment is active' >&2; exit 1; }
exec 8>/run/lock/semantics-deploy.lock
flock -n 8 || { echo 'Another Semantics deployment is active' >&2; exit 1; }
old_app=$(readlink -f /opt/recruitment/current)
[ "$old_app" = "$expected" ] || { echo 'The active release changed; inspect it before deploying' >&2; exit 1; }
old_semantics=$(readlink -f /opt/semantics/current || true)
app=/opt/recruitment/releases/$revision
semantics=/opt/semantics/releases/$revision
[ -x "$app/ats-server" ] && [ -f "$app/web/index.html" ] && [ -x "$semantics/semantics-service" ] && [ -f "$semantics/web/index.html" ] || { echo 'Release needs both services and their browser builds' >&2; exit 1; }
# Validate the exact candidate catalog before it can replace the active projection.
SEMANTICS_CONFIG="$semantics/validate.json" "$semantics/semantics-service" --validate
# Keep hashed assets available to tabs that loaded the previous HTML.
if [ -d "$old_app/web/assets" ]; then cp -an "$old_app/web/assets/." "$app/web/assets/"; fi
ln -sfn /opt/recruitment/downloads "$app/web/downloads"
chown -R root:recruitment "$app"
chown -R root:semantics "$semantics"
chmod -R o-rwx "$app" "$semantics"
ln -s "$app" /opt/recruitment/current.next
mv -Tf /opt/recruitment/current.next /opt/recruitment/current
ln -s "$semantics" /opt/semantics/current.next
mv -Tf /opt/semantics/current.next /opt/semantics/current
success=false
rollback() {
  if [ "$success" != true ]; then
    ln -sfn "$old_app" /opt/recruitment/current
    if [ -n "$old_semantics" ] && [ -d "$old_semantics" ]; then ln -sfn "$old_semantics" /opt/semantics/current; fi
    systemctl restart recruitment.service
    if [ -n "$old_semantics" ] && [ -d "$old_semantics" ]; then systemctl restart semantics.service; else systemctl stop semantics.service; fi
    echo 'Health check failed; previous binaries restored. Inspect applied migrations before retrying.' >&2
  fi
}
trap rollback EXIT
systemctl restart recruitment.service semantics.service
for attempt in $(seq 1 40); do
  if curl --fail --silent --max-time 2 http://127.0.0.1:4182/api/health >/dev/null && curl --fail --silent --max-time 2 http://127.0.0.1:4210/health > "$semantics/health.json"; then
    code=$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 3 http://127.0.0.1:4210/v1/search?q=talent)
    [ "$code" = 401 ] || { echo 'Semantics authentication check failed' >&2; exit 1; }
    curl --fail --silent --max-time 3 http://127.0.0.1:4210/ | grep -q 'Metadata explorer' || { echo 'Semantics browser check failed' >&2; exit 1; }
    code=$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 3 http://127.0.0.1:4210/ui/api/view?asset_path=)
    [ "$code" = 401 ] || { echo 'Semantics browser authentication check failed' >&2; exit 1; }
    success=true
    echo "Activated $revision"
    exit 0
  fi
  sleep 1
done
exit 1
