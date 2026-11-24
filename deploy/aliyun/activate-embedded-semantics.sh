#!/bin/sh
# Move the Semantics listener and durable metadata into Recruitment.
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
runuser -u postgres -- pg_dump -Fc recruitment > "$backup/recruitment.dump"
runuser -u postgres -- pg_dump -Fc semantics > "$backup/semantics.dump"
[ -s "$backup/recruitment.dump" ] && [ -s "$backup/semantics.dump" ]
runuser -u postgres -- psql -Xq -v ON_ERROR_STOP=1 recruitment -c 'CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public'
chown -R root:recruitment "$app" "$sem"
chmod -R o-rwx "$app" "$sem"
cp -an "$expected_app/web/assets/." "$app/web/assets/"
cp -an "$expected_sem/web/assets/." "$sem/web/assets/"
ln -sfn /opt/recruitment/downloads "$app/web/downloads"
sh "$app/deploy/aliyun/preflight-recruitment.sh" "$app"
systemd-run --quiet --wait --collect --property=User=recruitment --property=Group=recruitment \
  --property=EnvironmentFile="$env_file" "$app/ats-server" --migrate-semantics-only
success=false
rollback() {
  if [ "$success" != true ]; then
    systemctl stop recruitment.service || true
    ln -sfn "$expected_app" /opt/recruitment/current
    ln -sfn "$expected_sem" /opt/semantics/current
    cp -p "$backup/ats.env" "$env_file"
    rm -f "$config"
    systemctl start recruitment.service semantics.service
    echo 'Restored previous services; copied data and backups retained.' >&2
  fi
}
trap rollback EXIT
systemctl stop semantics.service
# Official definitions and search/invocation projections rebuild from the active
# files. Runtime definitions are the only mutable catalog data in the old release.
runuser -u postgres -- psql -XAtq -v ON_ERROR_STOP=1 semantics -c \
  "COPY (SELECT asset_path,source,origin,owner_issuer,owner_subject,updated_at FROM asset_definitions WHERE origin='runtime') TO STDOUT WITH (FORMAT csv)" > "$backup/runtime-assets.csv"
{
  cat <<'SQL'
BEGIN;
CREATE TEMP TABLE imported_assets (LIKE semantics.asset_definitions);
COPY imported_assets (asset_path,source,origin,owner_issuer,owner_subject,updated_at) FROM STDIN WITH (FORMAT csv);
SQL
  cat "$backup/runtime-assets.csv"
  printf '\\.\n'
  cat <<'SQL'
INSERT INTO semantics.asset_definitions SELECT * FROM imported_assets
ON CONFLICT (asset_path) DO NOTHING;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM imported_assets i LEFT JOIN semantics.asset_definitions a USING(asset_path)
    WHERE a.asset_path IS NULL OR (a.source,a.origin,a.owner_issuer,a.owner_subject)
      IS DISTINCT FROM (i.source,i.origin,i.owner_issuer,i.owner_subject))
  THEN RAISE EXCEPTION 'Runtime asset migration conflict'; END IF;
END $$;
COMMIT;
SQL
} | runuser -u postgres -- psql -Xq -v ON_ERROR_STOP=1 recruitment
runuser -u postgres -- pg_dump -Fc semantics > "$backup/semantics-quiesced.dump"
jq --arg administrator "$administrator" \
  '.asset_dir="/opt/semantics/current/assets" | .access={issuer:.issuers[0].issuer,administrators:[$administrator]}' \
  /etc/semantics/config.json > "$backup/semantics-embedded.json"
install -m 0640 -o root -g recruitment "$backup/semantics-embedded.json" "$config"
printf '\nATS_EMBEDDED_SEMANTICS_CONFIG=%s\nSEMANTICS_WEB_DIR=/opt/semantics/current/web\n' "$config" >> "$env_file"
ln -s "$sem" /opt/semantics/current.next
mv -Tf /opt/semantics/current.next /opt/semantics/current
ln -s "$app" /opt/recruitment/current.next
mv -Tf /opt/recruitment/current.next /opt/recruitment/current
systemctl restart recruitment.service
for attempt in $(seq 1 40); do
  if curl -fsS --max-time 2 http://127.0.0.1:4182/api/health >/dev/null &&
     curl -fsS --max-time 2 http://127.0.0.1:4210/health > "$sem/health.json"; then
    [ "$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' 'http://127.0.0.1:4210/v1/search?q=job')" = 401 ]
    [ "$(curl -sS --max-time 2 -o /dev/null -w '%{http_code}' 'http://127.0.0.1:4182/api/semantics/access/session')" = 401 ]
    systemctl disable semantics.service
    success=true
    printf 'Activated %s. Backups: %s\n' "$revision" "$backup"
    exit 0
  fi
  sleep 1
done
exit 1
