#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# recover-sandbox.sh — One-command recovery after a sandbox reset.
#
# The cloud sandbox occasionally resets and:
#   1. Wipes .env back to DATABASE_URL-only (JWT_SECRET etc. gone)
#   2. Empties the database (0 rows — logins all fail with "invalid")
#   3. Restores stale files (e.g. old src/middleware.ts) and kills services
#
# This script repairs everything:
#   • Rebuilds .env with fresh cryptographic secrets
#   • Re-seeds the database (demo data + 22 users)
#   • Re-provisions the break-glass super admin
#   • Removes the stale src/middleware.ts (conflicts with src/proxy.ts)
#   • Restarts the realtime mini-service with the new secrets
#
# Usage:  bash scripts/recover-sandbox.sh   (or: bun run recover)
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail
cd "$(dirname "$0")/.."

echo "── 1/5 Rebuilding .env with fresh secrets …"
if [ ! -f .env ] || ! grep -q "^JWT_SECRET=" .env; then
  JWT=$(openssl rand -hex 48)
  RT=$(openssl rand -hex 32)
  printf 'DATABASE_URL=file:%s/db/custom.db\nJWT_SECRET=%s\nREALTIME_INTERNAL_SECRET=%s\nREALTIME_SERVICE_URL=http://localhost:3004\nAPP_ORIGIN=http://localhost:3000\nNEXT_PUBLIC_APP_URL=http://localhost:3000\n' \
    "$(pwd)" "$JWT" "$RT" > .env
  echo "   ✅ .env rebuilt"
else
  echo "   ℹ️  JWT_SECRET already present — keeping existing .env"
fi

echo "── 2/5 Checking database users …"
USERS=$(node -e "
const { PrismaClient } = require('@prisma/client');
const db = new PrismaClient();
db.authUser.count().then(c => { console.log(c); return db.\$disconnect(); }).catch(() => { console.log(0); });
")
if [ "$USERS" = "0" ]; then
  echo "   Database empty — re-seeding …"
  bun run db:seed 2>&1 | tail -2
else
  echo "   ✅ Database has $USERS users — seed skipped"
fi

echo "── 3/5 Provisioning super admin …"
node db/create-superadmin.mjs

echo "── 4/5 Removing stale middleware conflict …"
if [ -f src/middleware.ts ] && [ -f src/proxy.ts ]; then
  rm -f src/middleware.ts
  echo "   ✅ Removed stale src/middleware.ts (src/proxy.ts is the Next.js 16 convention)"
else
  echo "   ℹ️  No middleware conflict"
fi

echo "── 5/5 Restarting realtime service …"
pkill -f "bun --hot index.ts" 2>/dev/null || true
sleep 1
cd mini-services/realtime-service
nohup bun --hot --env-file=../../.env index.ts > ../../realtime.log 2>&1 &
cd ../..
sleep 3
if grep -q "Running on" realtime.log 2>/dev/null; then
  echo "   ✅ Realtime service on :3004"
else
  echo "   ⚠️  Realtime service may still be starting — check realtime.log"
fi

echo ""
echo "🎉 Recovery complete!"
echo "   Super admin : superadmin@meridian.com (password from SUPERADMIN_PASSWORD — never printed here)"
echo "   Admin       : admin@meridian.com (see db/.dev-jwt-secret README / .env)"
echo ""
echo "   If the dev server is down, restart it with:  bun run dev"
