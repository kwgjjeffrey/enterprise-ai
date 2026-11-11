#!/bin/sh
# The same artifact installer is used from the repository and from the hosted page.
set -eu
repo=$(CDPATH= cd "$(dirname "$0")/../../.." && pwd)
exec sh "$repo/packaging/install.sh" start "$@"
