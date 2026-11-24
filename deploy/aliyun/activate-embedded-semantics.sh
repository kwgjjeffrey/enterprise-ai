#!/bin/sh
# Move the Semantics listener into Recruitment and keep its existing database.
set -eu
revision=${1:?Release name required}
expected_app=${2:?Expected ATS release required}
expected_sem=${3:?Expected Semantics release required}
administrator=${4:?Approved ATS administrator ID required}
case "$revision" in *[!a-zA-Z0-9_-]*|'') exit 2;; esac
exec 9>/run/lock/recruitment-deploy.lock
flock -n 9
exec 8>/run/lock/semantics-deploy.lock
flock -n 8
[ "$(readlink -f /opt/recruitment/current)" = "$expected_app" ]
[ "$(readlink -f /opt/semantics/current)" = "$expected_sem" ]
systemctl is-active --quiet semantics.service
app=/opt/recruitment/releases/$revision
sem=/opt/semantics/releases/$revision
[ -x "$app/ats-server" ] && [ -f "$app/web/index.html" ]
[ -x "$sem/semantics-service" ] && [ -f "$sem/web/index.html" ]
[ -r "$sem/validate.json" ] && [ -d "$sem/assets" ]
env_file=/etc/recruitment/ats.env
config=/etc/recruitment/semantics.json
[ ! -e "$config" ] && ! grep -q '^ATS_EMBEDDED_SEMANTICS_CONFIG=' "$env_file"
administrator_count=$(runuser -u postgres -- psql -XAtq recruitment -v ON_ERROR_STOP=1 -v user_id="$administrator" <<'SQL'
SELECT count(*) FROM auth_users WHERE id=:'user_id';
SQL
)
[ "$administrator_count" = 1 ]
backup=/opt/recruitment/backups/$revision
umask 077
mkdir "$backup"
cp -p "$env_file" "$backup/ats.env"
printf '%s\n' "$expected_sem" > "$backup/previous-semantics-release"
runuser -u postgres -- pg_dump -Fc recruitment > "$backup/recruitment.dump"
runuser -u postgres -- pg_dump -Fc semantics > "$backup/semantics.dump"
[ -s "$backup/recruitment.dump" ] && [ -s "$backup/semantics.dump" ]
chown -R root:recruitment "$app" "$sem"
chmod -R o-rwx "$app" "$sem"
cp -an "$expected_app/web/assets/." "$app/web/assets/"
cp -an "$expected_sem/web/assets/." "$sem/web/assets/"
ln -sfn /opt/recruitment/downloads "$app/web/downloads"
sh "$app/deploy/aliyun/preflight-recruitment.sh" "$app" "$sem/validate.json"
hba=$(runuser -u postgres -- psql -XAtq -v ON_ERROR_STOP=1 -c 'SHOW hba_file')
ident=$(runuser -u postgres -- psql -XAtq -v ON_ERROR_STOP=1 -c 'SHOW ident_file')
cp -p "$hba" "$backup/pg_hba.conf"
cp -p "$ident" "$backup/pg_ident.conf"
success=false
rollback() {
  if [ "$success" != true ]; then
    systemctl stop recruitment.service || true
    ln -sfn "$expected_app" /opt/recruitment/current
    ln -sfn "$expected_sem" /opt/semantics/current
    cp -p "$backup/ats.env" "$env_file"
    rm -f "$config"
    cp -p "$backup/pg_hba.conf" "$hba"
    cp -p "$backup/pg_ident.conf" "$ident"
    runuser -u postgres -- psql -Xq -c 'SELECT pg_reload_conf()' >/dev/null
    systemctl start recruitment.service semantics.service
    echo 'Restored previous services and access configuration; backups retained.' >&2
  fi
}
trap rollback EXIT
# Restrict the additional peer mapping to one database and one database role.
printf '\nats_semantics recruitment semantics\nats_semantics semantics semantics\n' >> "$ident"
{
  printf '%s\n' 'local semantics semantics peer map=ats_semantics'
  cat "$backup/pg_hba.conf"
} > "$hba"
runuser -u postgres -- psql -Xq -v ON_ERROR_STOP=1 -c 'SELECT pg_reload_conf()' >/dev/null
for attempt in $(seq 1 10); do
  if runuser -u recruitment -- psql -XAtq 'dbname=semantics user=semantics host=/var/run/postgresql' -c 'SELECT 1' >/dev/null 2>&1; then break; fi
  sleep 1
done
runuser -u recruitment -- psql -XAtq 'dbname=semantics user=semantics host=/var/run/postgresql' -c 'SELECT 1' >/dev/null
systemctl stop semantics.service
runuser -u postgres -- pg_dump -Fc semantics > "$backup/semantics-quiesced.dump"
jq --arg administrator "$administrator" \
  '.asset_dir="/opt/semantics/current/assets" | .access={issuer:.issuers[0].issuer,administrators:[$administrator]}' \
  /etc/semantics/config.json > "$backup/semantics-embedded.json"
install -m 0640 -o root -g recruitment "$backup/semantics-embedded.json" "$config"
printf '%s\n' 'SEMANTICS_DATABASE_URL=postgresql:///semantics?host=/var/run/postgresql&user=semantics' >> "$env_file"
printf '\nATS_EMBEDDED_SEMANTICS_CONFIG=%s\nSEMANTICS_WEB_DIR=/opt/semantics/current/web\n' "$config" >> "$env_file"
ln -s "$sem" /opt/semantics/current.next
mv -Tf /opt/semantics/current.next /opt/semantics/current
ln -s "$app" /opt/recruitment/current.next
mv -Tf /opt/recruitment/current.next /opt/recruitment/current
systemctl restart recruitment.service
for attempt in $(seq 1 40); do
  if curl -fsS --max-time 2 http://127.0.0.1:4182/api/health >/dev/null &&
     curl -fsS --max-time 2 http://127.0.0.1:4210/health > "$sem/health.json" &&
     curl -fsS --max-time 2 http://127.0.0.1:4182/v1/health | jq -e '.service=="semantics" and .status=="ok"' >/dev/null; then
    [ "$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' 'http://127.0.0.1:4210/v1/search?q=job')" = 401 ]
    [ "$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' 'http://127.0.0.1:4182/api/semantics/access/session')" = 401 ]
    install -m 0755 "$app/deploy/aliyun/preflight-recruitment.sh" /opt/recruitment/deploy/preflight-recruitment.sh
    systemctl disable semantics.service
    success=true
    printf 'Activated %s. Backups: %s\n' "$revision" "$backup"
    exit 0
  fi
  sleep 1
done
exit 1
