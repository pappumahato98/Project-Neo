#!/usr/bin/env bash
# ─── Render Start: single-host sidecar mesh + Next.js app ─────────────
#
# The mini-services (realtime bus :3004, notification hub :3005, report
# engine :3006) run as loopback sidecars of the web service. Browsers
# still talk ONLY to the app (the bus binds 127.0.0.1 — no public port);
# all server-side integrations work: notify-hub routing, report jobs,
# event broadcasts between services. Live browser sockets need a
# dedicated public bus deployment — point NEXT_PUBLIC_REALTIME_URL at it
# when one exists; until then clients degrade to polling by design.
#
# Secrets: the sidecars inherit JWT_SECRET / REALTIME_INTERNAL_SECRET from
# the web service environment (mini-services/_shared/env.ts resolves the
# same chain as the app), so the mesh can never seal itself.
set -uo pipefail

export PORT="${PORT:-3000}"

# Loopback service URLs (explicit for clarity — same as the defaults)
export REALTIME_SERVICE_URL="${REALTIME_SERVICE_URL:-http://127.0.0.1:3004}"
export NOTIFICATION_SERVICE_URL="${NOTIFICATION_SERVICE_URL:-http://127.0.0.1:3005}"
export MAIN_APP_URL="${MAIN_APP_URL:-http://127.0.0.1:${PORT}}"

mkdir -p /tmp/mesh-logs
for svc in realtime-service notification-service report-service; do
  if [ -f "mini-services/$svc/index.js" ]; then
    (cd "mini-services/$svc" && nohup node index.js >> "/tmp/mesh-logs/$svc.log" 2>&1 &)
    echo "[mesh] started $svc"
  else
    echo "[mesh] WARNING: mini-services/$svc/index.js missing — was the build step run?"
  fi
done

# Give the mesh a moment to bind (non-fatal — the app's probes retry)
sleep 2

exec npm run start
