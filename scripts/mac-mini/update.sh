#!/bin/bash
# Fetches this branch's latest version from GitHub, rebuilds and restarts.
# Saved logins and settings are kept.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f .env ] || { echo "No .env here. Run: make mini-setup" >&2; exit 1; }
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Stopped: files here have been edited. Commit or undo those changes first." >&2
  exit 1
fi

git pull --ff-only
git submodule update --init
docker compose pull --ignore-buildable
docker compose build --pull
docker compose up -d --wait
exec scripts/mac-mini/check.sh
