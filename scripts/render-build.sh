#!/usr/bin/env bash
# ─── Render Build: mini-service mesh + Next.js app ────────────────────
#
# Produces everything render-start.sh needs:
#   1. socket.io installed for the realtime bus sidecar
#   2. the mini-services compiled from TypeScript to CommonJS JS
#      (emitted next to the sources — runtime-version independent, bun
#      stays dev-only)
#   3. the regular Next.js production build
#
# NOTE: typescript is a devDependency, and Render runs `npm install` with
# NODE_ENV=production (devDeps may be skipped) — fall back to a pinned
# npx download when the local tsc binary is missing.
set -euo pipefail

# 1) Runtime deps for the realtime bus (socket.io) — installed inside the
#    service dir so Node resolves it from mini-services/realtime-service/.
if [ -f mini-services/realtime-service/package.json ]; then
  (cd mini-services/realtime-service && npm install --omit=dev --no-audit --no-fund --no-package-lock)
fi

# 2) Compile the mini-services (TS → CJS, in place).
TSC="npx --yes -p typescript@5.9 tsc"
if [ -x node_modules/.bin/tsc ]; then
  TSC="node_modules/.bin/tsc"
fi
"$TSC" -p mini-services/tsconfig.build.json

# 3) The Next.js production build (prisma generate + next build).
npm run build
