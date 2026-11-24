#!/bin/sh
# Publish a metadata snapshot and its derived projections without restarting Recruitment.
set -eu
revision=${1:?Usage: activate-semantics.sh REVISION EXPECTED_CURRENT_RELEASE}
expected=${2:?Expected current Semantics release is required}
case "$revision" in *[!a-zA-Z0-9_-]*|'') echo 'Invalid release name' >&2; exit 2;; esac
exec 9>/run/lock/semantics-deploy.lock
flock -n 9 || { echo 'Another Semantics deployment is active' >&2; exit 1; }
old=$(readlink -f /opt/semantics/current)
[ "$old" = "$expected" ] || { echo 'The active Semantics release changed; inspect it before deploying' >&2; exit 1; }
release=/opt/semantics/releases/$revision
[ -x "$release/semantics-service" ] && [ -d "$release/assets" ] && [ -f "$release/web/index.html" ] || { echo 'Release needs the service, metadata and browser build' >&2; exit 1; }
SEMANTICS_CONFIG="$release/validate.json" "$release/semantics-service" --validate
embedded=false
if grep -q '^ATS_EMBEDDED_SEMANTICS_CONFIG=' /etc/recruitment/ats.env &&
   ! systemctl is-active --quiet semantics.service; then
  embedded=true
fi
publish_embedded() {
  systemd-run --quiet --wait --collect --property=User=recruitment --property=Group=recruitment     --property=EnvironmentFile=/etc/recruitment/ats.env     /opt/recruitment/current/ats-server --publish-semantics "$1"
}
if [ "$embedded" = true ]; then
  chown -R root:recruitment "$release"
else
  chown -R root:semantics "$release"
fi
chmod -R o-rwx "$release"
ln -s "$release" /opt/semantics/current.next
mv -Tf /opt/semantics/current.next /opt/semantics/current
success=false
rollback() {
  if [ "$success" != true ]; then
    ln -sfn "$old" /opt/semantics/current
    if [ "$embedded" = true ]; then publish_embedded "$old/validate.json"; else systemctl restart semantics.service; fi
    echo 'Semantics health check failed; previous release restored.' >&2
  fi
}
trap rollback EXIT
if [ "$embedded" = true ]; then publish_embedded "$release/validate.json"; else systemctl restart semantics.service; fi
for attempt in $(seq 1 40); do
  if curl --fail --silent --max-time 2 http://127.0.0.1:4210/health > "$release/health.json"; then
    code=$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 3 http://127.0.0.1:4210/v1/search?q=talent)
    [ "$code" = 401 ] || { echo 'Semantics authentication check failed' >&2; exit 1; }
    curl --fail --silent --max-time 3 http://127.0.0.1:4210/ | grep -q 'Metadata explorer' || { echo 'Semantics browser check failed' >&2; exit 1; }
    code=$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 3 http://127.0.0.1:4210/ui/api/view?asset_path=)
    [ "$code" = 401 ] || { echo 'Semantics browser authentication check failed' >&2; exit 1; }
    success=true
    echo "Activated Semantics $revision"
    exit 0
  fi
  sleep 1
done
exit 1
