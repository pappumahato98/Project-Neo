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

# ─── Z.AI SDK config (AI assistant) ────────────────────────────────────
# The z-ai-web-dev-sdk reads .z-ai-config (JSON: baseUrl + apiKey) from the
# project cwd at runtime — it accepts NO env vars, and the file is
# gitignored, so it never travels with the repo. Materialize it from env
# vars here so the in-app AI assistant works on Render. The sandbox's own
# config is internal (chat-scoped JWT + internal API host) and cannot be
# reused: set ZAI_API_KEY to the deployment's own Z.AI/GLM platform key.
if [ -n "${ZAI_API_KEY:-}" ]; then
  printf '{"baseUrl":"%s","apiKey":"%s"}\n' \
    "${ZAI_BASE_URL:-https://api.z.ai/api/paas/v4}" "$ZAI_API_KEY" > .z-ai-config
  echo "[z-ai] .z-ai-config written — AI assistant enabled"
else
  echo "[z-ai] ZAI_API_KEY is not set — the AI assistant will report 502 until it is configured (Render → Environment → add ZAI_API_KEY, optionally ZAI_BASE_URL)"
fi

exec npm run start
