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
identity=false
case "${3:-}" in --readable-user-ids) identity=true;; '') ;; *) echo 'Unknown activation option' >&2;exit 2;; esac
backup=/opt/recruitment/backups/$revision
guard=/run/ats-identity-upgrade.guard
migrating=false
app=/opt/recruitment/releases/$revision
semantics=/opt/semantics/releases/$revision
[ -x "$app/ats-server" ] && [ -f "$app/web/index.html" ] && [ -x "$semantics/semantics-service" ] && [ -f "$semantics/web/index.html" ] || { echo 'Release needs both services and their browser builds' >&2; exit 1; }
# Validate the exact candidate catalog before it can replace the active projection.
SEMANTICS_CONFIG="$semantics/validate.json" "$semantics/semantics-service" --validate
if [ "$identity" = true ]; then
 [ ! -e "$backup" ] && [ ! -e "$guard" ] || { echo 'Inspect an existing identity upgrade before retrying' >&2;exit 1; }
 mkdir -p "$backup";chmod 700 "$backup"
 runuser -u postgres -- pg_dump -Fc recruitment > "$backup/recruitment.dump"
 runuser -u postgres -- pg_dump -Fc semantics > "$backup/semantics.dump"
 chmod 600 "$backup/"*.dump
 tar -C /opt/recruitment -czf "$backup/user-pages.tgz" user-pages
 sh "$app/deploy/aliyun/preflight-recruitment.sh" "$app"
 sh "$app/deploy/aliyun/prepare-readable-user-ids.sh" "$app" "$backup"
 mv "$backup/recruitment.dump" "$backup/rehearsal-recruitment.dump"
 mv "$backup/semantics.dump" "$backup/rehearsal-semantics.dump"
 mv "$backup/user-pages.tgz" "$backup/rehearsal-user-pages.tgz"
fi
# Keep hashed assets available to tabs that loaded the previous HTML.
if [ -d "$old_app/web/assets" ]; then cp -an "$old_app/web/assets/." "$app/web/assets/"; fi
# The independently versioned Builder is also needed for old share instructions.
if [ ! -e "$app/agent-app-builder" ] && [ -d "$old_app/agent-app-builder" ]; then
  cp -a "$old_app/agent-app-builder" "$app/agent-app-builder"
fi
ln -sfn /opt/recruitment/downloads "$app/web/downloads"
chown -R root:recruitment "$app"
chown -R root:semantics "$semantics"
chmod -R o-rwx "$app" "$semantics"
success=false
rollback() {
  if [ "$success" != true ]; then
    if [ "$identity" = true ] && [ "$migrating" = true ]; then
      # Once the guard is removed users can write; never restore an older DB then.
      [ -e "$guard" ] || { echo 'Cutover already opened; retain the current databases and inspect health' >&2;exit 1; }
      systemctl stop recruitment.service semantics.service
      runuser -u postgres -- dropdb --force recruitment
      runuser -u postgres -- createdb --owner=recruitment recruitment
      runuser -u postgres -- pg_restore --exit-on-error --dbname=recruitment < "$backup/recruitment.dump"
      runuser -u postgres -- dropdb --force semantics
      runuser -u postgres -- createdb --owner=semantics semantics
      runuser -u postgres -- pg_restore --exit-on-error --dbname=semantics < "$backup/semantics.dump"
    fi
    ln -sfn "$old_app" /opt/recruitment/current
    if [ -n "$old_semantics" ] && [ -d "$old_semantics" ]; then ln -sfn "$old_semantics" /opt/semantics/current; fi
    systemctl restart recruitment.service
    if [ -n "$old_semantics" ] && [ -d "$old_semantics" ]; then systemctl restart semantics.service; else systemctl stop semantics.service; fi
    if [ "$identity" = true ]; then rm -f "$guard";fi
    echo 'Health check failed; previous binaries restored. Inspect applied migrations before retrying.' >&2
  fi
}
trap rollback EXIT
if [ "$identity" = true ]; then
 mkdir -p /etc/systemd/system/recruitment.service.d /etc/systemd/system/semantics.service.d
 for service in recruitment semantics; do
  printf '[Service]\nEnvironment=SERVICE_UPGRADE_GUARD=%s\n' "$guard" > "/etc/systemd/system/$service.service.d/identity-upgrade.conf"
 done
 systemctl daemon-reload
 : > "$guard";chmod 644 "$guard"
fi
ln -s "$app" /opt/recruitment/current.next
mv -Tf /opt/recruitment/current.next /opt/recruitment/current
ln -s "$semantics" /opt/semantics/current.next
mv -Tf /opt/semantics/current.next /opt/semantics/current

if [ "$identity" = true ]; then
 systemctl stop recruitment.service semantics.service
 # Capture the final quiescent state. Rehearsal may have taken time while users
 # were still writing; rollback must never restore that earlier rehearsal copy.
 runuser -u postgres -- pg_dump -Fc recruitment > "$backup/recruitment.dump"
 runuser -u postgres -- pg_dump -Fc semantics > "$backup/semantics.dump"
 chmod 600 "$backup/"*.dump
 tar -C /opt/recruitment -czf "$backup/user-pages.tgz" user-pages
 migrating=true
 systemd-run --quiet --wait --collect --unit=recruitment-identity-migration --property=User=recruitment --property=Group=recruitment --property=EnvironmentFile=/etc/recruitment/ats.env "$app/ats-server" --migrate-only
 python3 "$app/deploy/aliyun/migrate-user-identities.py" plan --ats-database recruitment --semantics-database semantics --issuer https://recruitment.zhiyuanwangluo.online --role postgres --plan "$backup/semantics-plan.json"
 python3 "$app/deploy/aliyun/migrate-user-identities.py" apply --ats-database recruitment --semantics-database semantics --issuer https://recruitment.zhiyuanwangluo.online --role postgres --plan "$backup/semantics-plan.json"
fi
systemctl restart recruitment.service semantics.service
for attempt in $(seq 1 40); do
  if curl --fail --silent --max-time 2 http://127.0.0.1:4182/api/health >/dev/null && curl --fail --silent --max-time 2 http://127.0.0.1:4210/health > "$semantics/health.json"; then
    code=$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 3 http://127.0.0.1:4182/api/talent)
    [ "$code" = 401 ] || { echo 'ATS authentication check failed' >&2; exit 1; }
    code=$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 3 http://127.0.0.1:4210/v1/search?q=talent)
    [ "$code" = 401 ] || { echo 'Semantics authentication check failed' >&2; exit 1; }
    curl --fail --silent --max-time 3 http://127.0.0.1:4210/ | grep -q 'Metadata explorer' || { echo 'Semantics browser check failed' >&2; exit 1; }
    code=$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 3 http://127.0.0.1:4210/ui/api/view?asset_path=)
    [ "$code" = 401 ] || { echo 'Semantics browser authentication check failed' >&2; exit 1; }
    if [ "$identity" = true ]; then rm "$guard";fi
    success=true
    echo "Activated $revision"
    exit 0
  fi
  sleep 1
done
exit 1
