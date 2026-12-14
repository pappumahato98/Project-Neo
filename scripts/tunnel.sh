#!/usr/bin/env bash
# Quick tunnel — live public preview of the local dev stack (Next.js + Caddy gateway on :81).
# Usage: bash scripts/tunnel.sh
#   Prints a fresh https://<random>.trycloudflare.com URL — share it to view the running
#   dev server from any device in real time. The URL is ephemeral (changes on each run).
# Requirements: the cloudflared binary (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
#   - macOS:  brew install cloudflared
#   - Linux: curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o /usr/local/bin/cloudflared && chmod +x /usr/local/bin/cloudflared
#   - Windows: download cloudflared-windows-amd64.exe from the releases page
# NOTE: run this on your OWN machine where you run `bun run dev`. The Z.ai cloud sandbox blocks
#   tunnel binaries by security policy — use its Preview Panel there instead.
set -euo pipefail
command -v cloudflared >/dev/null 2>&1 || { echo "cloudflared not found — see install instructions at the top of this script."; exit 1; }
GATEWAY_PORT="${GATEWAY_PORT:-81}"
LOG="${TUNNEL_LOG:-/tmp/cloudflared.log}"
pkill -f 'cloudflared tunnel' 2>/dev/null || true
sleep 1
nohup cloudflared tunnel --url "http://localhost:${GATEWAY_PORT}" --protocol http2 > "$LOG" 2>&1 &
for i in $(seq 1 20); do
  URL=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "$LOG" | head -1 || true)
  [ -n "$URL" ] && { echo "LIVE: $URL"; echo "log:  $LOG"; exit 0; }
  sleep 1
done
echo "Tunnel failed to start — see $LOG"; exit 1
