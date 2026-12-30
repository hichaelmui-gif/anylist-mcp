#!/bin/bash
# Checks the server from this Mac and through its public address, including that
# strangers can't reach the sign-in pages. Changes nothing.
set -uo pipefail
cd "$(dirname "$0")/../.." || exit 1
[ -f .env ] || { echo "No .env here. Run: make mini-setup" >&2; exit 1; }

port=$(sed -n 's/^PORT=//p' .env); port=${port:-3000}
base=$(sed -n 's/^BASE_URL=//p' .env); base=${base%/}
problems=0
ok()  { printf '  ok    %s\n' "$1"; }
bad() { printf '  FAIL  %s\n        %s\n' "$1" "$2"; problems=$((problems + 1)); }

# Prints "status redirect-target". 000 means no answer.
probe() { curl -s -o /dev/null -m 15 -w '%{http_code} %{redirect_url}' "$@" 2>/dev/null; }

echo "On this Mac"
case "$(probe "http://127.0.0.1:$port/health")" in
  200*) ok "Server is running" ;;
  *)    bad "Server isn't answering" "See: docker compose ps, then docker compose logs anylist-mcp" ;;
esac

if [ -z "$base" ]; then
  bad "No public address set" "Add BASE_URL=https://your.address to .env"
  exit 1
fi

echo "Through $base"
r=$(probe "$base/health")
case "$r" in
  200*) ok "Tunnel reaches the server" ;;
  000*)
    bad "No answer" "Check the tunnel's public hostname in Cloudflare, then run this again"
    exit 1 ;;
  30*cloudflareaccess.com*) bad "Cloudflare Access covers the whole site" "Limit it to /login, /setup and /auth, or Claude can't connect" ;;
  *)    bad "Unexpected answer (${r%% *})" "502 or 530: tunnel not connected. 403: Bot Fight Mode" ;;
esac

r=$(probe "$base/.well-known/oauth-authorization-server")
case "$r" in
  200*) ok "Claude can find the sign-in details" ;;
  *)    bad "Claude can't read the sign-in details (${r%% *})" "Nothing may block /.well-known, /oauth or /mcp" ;;
esac

r=$(probe -X POST -H 'Content-Type: application/json' -d '{}' "$base/mcp")
case "$r" in
  401*) ok "AnyList tools need a sign-in" ;;
  *)    bad "Expected a refusal at /mcp, got ${r%% *}" "401 is right. A redirect means Cloudflare Access covers too much" ;;
esac

# /auth/login is where the sign-in form sends its data. An empty form is sent:
# the server rejects it without checking any account.
for target in "GET /login" "GET /setup" "POST /auth/login"; do
  r=$(probe -X "${target%% *}" "$base${target#* }")
  case "$r" in
    30*cloudflareaccess.com*) ok "${target#* } is behind Cloudflare Access" ;;
    403*) bad "${target#* } gave 403" "Probably Bot Fight Mode, so its protection couldn't be checked" ;;
    *)    bad "${target#* } is open to anyone (${r%% *})" "Add it to the Cloudflare Access application. If /auth is there already, add /auth/* as well" ;;
  esac
done

echo
if [ "$problems" -eq 0 ]; then
  echo "All good. If Claude still can't connect, turn off Bot Fight Mode for this domain in Cloudflare."
else
  echo "$problems to fix. The guide is docs/mac-mini.md"
  exit 1
fi
