#!/bin/bash
# First-time setup on a Mac mini running OrbStack (or Docker Desktop).
# Asks four questions, writes .env and the allowed-emails file, then builds and
# starts the server. Safe to run again: it never overwrites an existing .env.
# Works with the bash 3.2 that ships with macOS.
set -euo pipefail
cd "$(dirname "$0")/../.."

say()  { printf '\n%s\n' "$*"; }
fail() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }

command -v docker >/dev/null 2>&1 || fail "Docker isn't available. Install OrbStack and open it once."
docker info >/dev/null 2>&1 || fail "Docker isn't running. Open OrbStack, wait for it to start, then try again."
command -v openssl >/dev/null 2>&1 || fail "openssl is missing."

say "Fetching the bundled AnyList library..."
git submodule update --init

if [ -f .env ]; then
  say "Found an existing .env, so keeping your settings."
  grep -q '^COMPOSE_FILE=.*mac-mini' .env || fail ".env wasn't written by this script. Move it aside (keep its SERVER_SECRET_KEY), then try again."
  [ -f config/allowed-emails.txt ] || fail "config/allowed-emails.txt is missing. Create it with one email address per line, then try again."
else
  say "1 of 4. The public address you will give this server, e.g. anylist.example.com"
  read -r -p "Address: " host
  host=$(printf '%s' "$host" | tr '[:upper:]' '[:lower:]' | sed -e 's#^https\{0,1\}://##' -e 's#/.*$##' -e 's/[[:space:]]//g')
  grep -Eq '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$' <<< "$host" || fail "'$host' doesn't look like a web address."

  say "2 of 4. Email addresses allowed to create an account here, separated by commas"
  read -r -p "Emails: " emails
  emails=$(printf '%s' "$emails" | tr ',' '\n' | sed 's/[[:space:]]//g' | grep -v '^$' || true)
  [ -n "$emails" ] || fail "At least one email address is needed."
  if grep -Eqv '^[^@]+@[^@]+\.[^@]+$' <<< "$emails"; then fail "One of those doesn't look like an email address."; fi

  say "3 of 4. Foods to warn about in recipes, separated by commas, e.g. peanuts. Leave empty for none."
  read -r -p "Foods to avoid: " avoid

  say "4 of 4. The Cloudflare tunnel token. Paste the token, or the whole command Cloudflare shows."
  echo "Leave it empty to use a tunnel you already run on this Mac. Nothing appears as you paste."
  read -r -s -p "Token: " token; echo
  token=$(printf '%s' "$token" | sed -e 's/[[:space:]]*$//' -e 's/.*[[:space:]]//')

  # Skip any port another program on this Mac already uses.
  port=3010
  while nc -z 127.0.0.1 "$port" >/dev/null 2>&1; do
    port=$((port + 1))
    [ "$port" -lt 3050 ] || fail "No free port between 3010 and 3049."
  done

  mkdir -p config
  printf '%s\n' "$emails" > config/allowed-emails.txt
  {
    echo "# Rules for everyone who uses this server. Changes take effect straight away."
    echo "# This checks ingredient names only: labels still need reading."
    echo "Foods to avoid: $avoid"
  } > config/household.txt

  # Written under a temporary name, so that a failure can't leave half a file.
  ( umask 077
    {
      echo "# Written by scripts/mac-mini/setup.sh. Keep this file private."
      echo "# Without SERVER_SECRET_KEY, saved AnyList logins can't be read."
      echo "SERVER_SECRET_KEY=$(openssl rand -hex 32)"
      echo "SESSION_SECRET=$(openssl rand -hex 32)"
      echo "BASE_URL=https://$host"
      echo "PORT=$port"
      echo "COMPOSE_FILE=docker-compose.yml:docker-compose.mac-mini.yml"
      if [ -n "$token" ]; then echo "COMPOSE_PROFILES=cloudflare-named"; fi
      echo "CLOUDFLARE_TUNNEL_TOKEN=$token"
    } > .env.new )
  mv .env.new .env
  say "Saved your settings to .env, readable only by you."
fi

say "Building and starting the server. The first run takes a few minutes..."
docker compose up -d --build --wait || fail "It didn't start. See why with: docker compose logs"

port=$(sed -n 's/^PORT=//p' .env)
if ! grep -q '^CLOUDFLARE_TUNNEL_TOKEN=.' .env; then
  say "Point your own tunnel at http://localhost:$port for this address."
fi
say "Started. Next: finish the Cloudflare steps in docs/mac-mini.md, then run: make mini-check"
