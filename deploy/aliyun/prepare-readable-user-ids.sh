#!/bin/sh
# Called only under activate-services.sh's two deployment locks. Rehearse the
# complete live snapshot before applying it; both services stay gated at cutover.
set -eu
app=${1:?Candidate ATS release};backup=${2:?Private backup directory}
probe=recruitment_identity_preflight_$$
sem_probe=semantics_identity_preflight_$$
unit=recruitment-identity-preflight
cleanup() {
 systemctl stop "$unit.service" >/dev/null 2>&1 || true
 systemctl reset-failed "$unit.service" >/dev/null 2>&1 || true
 runuser -u postgres -- dropdb --if-exists "$probe" >/dev/null
 runuser -u postgres -- dropdb --if-exists "$sem_probe" >/dev/null
}
trap cleanup EXIT HUP INT TERM
runuser -u postgres -- createdb --owner=recruitment "$probe"
runuser -u postgres -- createdb --owner=semantics "$sem_probe"
runuser -u postgres -- pg_restore --exit-on-error --dbname="$probe" < "$backup/recruitment.dump"
runuser -u postgres -- pg_restore --exit-on-error --dbname="$sem_probe" < "$backup/semantics.dump"
systemd-run --quiet --wait --collect --unit="$unit" --property=User=recruitment --property=Group=recruitment --property=EnvironmentFile=/etc/recruitment/ats.env /usr/bin/env DATABASE_URL="postgresql:///$probe?host=/var/run/postgresql&user=recruitment" "$app/ats-server" --migrate-only
python3 "$app/deploy/aliyun/migrate-user-identities.py" plan --ats-database "$probe" --semantics-database "$sem_probe" --issuer https://recruitment.zhiyuanwangluo.online --role postgres --plan "$backup/rehearsal-semantics-plan.json"
python3 "$app/deploy/aliyun/migrate-user-identities.py" apply --ats-database "$probe" --semantics-database "$sem_probe" --issuer https://recruitment.zhiyuanwangluo.online --role postgres --plan "$backup/rehearsal-semantics-plan.json"
runuser -u postgres -- psql -XAtq -v ON_ERROR_STOP=1 --dbname "$probe" <<'SQL'
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM auth_users WHERE id !~ '^[a-z0-9][a-z0-9._-]{0,47}$') THEN RAISE EXCEPTION 'Invalid migrated user ID'; END IF;
 IF EXISTS(SELECT 1 FROM user_tables WHERE physical_schema<>'u_'||owner_id OR asset_path<>'users/'||owner_id||'/tables/'||name) THEN RAISE EXCEPTION 'Personal table namespace differs'; END IF;
 IF EXISTS(SELECT 1 FROM user_pages p JOIN user_page_builds b ON b.id=p.build_id WHERE p.asset_path<>'users/'||p.owner_id||'/pages/'||b.name) THEN RAISE EXCEPTION 'Page ownership differs'; END IF;
END $$;
SQL
printf 'Production snapshot identity rehearsal passed\n'
