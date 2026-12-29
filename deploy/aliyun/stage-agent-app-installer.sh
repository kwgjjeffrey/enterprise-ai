#!/bin/sh
# A copied invitation must keep working when the platform installer changes.
# Only platform code is public. Leave the user's app and ticket out of this tree.
set -eu
app=${1:?Candidate release required}
prior=${2:?Current release required}
root=${3:-/opt/recruitment/downloads}
if [ ! -e "$app/agent-app-builder" ] && [ -d "$prior/agent-app-builder" ]; then
  cp -a "$prior/agent-app-builder" "$app/agent-app-builder"
fi
source_file="$app/agent-app-builder/install.py"
[ -f "$source_file" ] || exit 0
[ -s "$source_file" ] && [ ! -L "$source_file" ] || { echo 'Invalid Agent App installer' >&2; exit 1; }
sha=$(sha256sum < "$source_file" | cut -d' ' -f1)
dir="$root/agent-apps/$sha"
umask 022
mkdir -p "$dir"
if [ ! -e "$dir/install.py" ]; then
  temp=$(mktemp "$dir/.install.XXXXXXXX")
  trap 'rm -f "$temp"' EXIT
  cp "$source_file" "$temp"
  chmod 644 "$temp"
  ln "$temp" "$dir/install.py"
fi
# Fail closed on a damaged or conflicting previous publication.
cmp "$source_file" "$dir/install.py"
