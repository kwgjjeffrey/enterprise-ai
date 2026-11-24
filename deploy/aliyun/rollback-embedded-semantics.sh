#!/bin/sh
# Keep the ATS application release and switch Semantics back to its legacy service.
set -eu
revision=${1:?Cutover release name required}
case "$revision" in *[!a-zA-Z0-9_-]*|'') exit 2;; esac
exec 9>/run/lock/recruitment-deploy.lock
flock -n 9
exec 8>/run/lock/semantics-deploy.lock
flock -n 8
backup=/opt/recruitment/backups/$revision
env_file=/etc/recruitment/ats.env
grep -q '^ATS_EMBEDDED_SEMANTICS_CONFIG=' "$env_file"
previous=$(cat "$backup/previous-semantics-release")
case "$previous" in /opt/semantics/releases/*) ;; *) exit 2;; esac
[ -x "$previous/semantics-service" ]
umask 077
runuser -u postgres -- pg_dump -Fc semantics > "$backup/semantics-before-rollback.dump"
[ -s "$backup/semantics-before-rollback.dump" ]
current=$(readlink -f /opt/semantics/current)
cp -p "$env_file" "$backup/ats-before-rollback.env"
success=false
restore() {
  if [ "$success" != true ]; then
    systemctl stop semantics.service || true
    ln -sfn "$current" /opt/semantics/current
    cp -p "$backup/ats-before-rollback.env" "$env_file"
    systemctl restart recruitment.service
  fi
}
trap restore EXIT
sed '/^ATS_EMBEDDED_SEMANTICS_CONFIG=/d; /^SEMANTICS_DATABASE_URL=/d; /^SEMANTICS_WEB_DIR=/d' "$env_file" > "$backup/ats-legacy.env"
cat "$backup/ats-legacy.env" > "$env_file"
ln -sfn "$previous" /opt/semantics/current
systemctl restart recruitment.service
systemctl start semantics.service
for attempt in $(seq 1 40); do
  if curl -fsS --max-time 2 http://127.0.0.1:4182/api/health >/dev/null &&
     curl -fsS --max-time 2 http://127.0.0.1:4210/health >/dev/null; then
    systemctl enable semantics.service
    success=true
    printf 'Legacy Semantics active. ATS release retained.\n'
    exit 0
  fi
  sleep 1
done
exit 1
