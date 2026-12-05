# Meridian Production Fix — Dec 5, 2025 (auth speed + refresh logout)

Deployed app: https://project-neo-pep5.onrender.com/

## What was verified live against production (all real, not frontend-only)

- `POST /api/auth/login` → 200, refresh-token cookie set, token row persisted
- `POST /api/auth/refresh` (cookie + CSRF, exactly like a page reload) → 200,
  access token re-minted, refresh token rotated (family replay detection intact)
- `POST /api/reservations` → 201, real Postgres row (`Res-82/83-001`), read back by
  confirmation number, then `DELETE` → 200
- `POST /api/guests` → 201, real row, `DELETE` → 200
- E2E test rows were deleted after verification (production left clean)

## Issue 1 — "Login is slow / delayed" (MEASURED: 2.1–3.0s on a WARM server)

Cause (code): the Redis rate limiter ran **4 sequential network roundtrips per
check** (ZADD → ZREMRANGEBYSCORE → ZRANGEBYSCORE → EXPIRE). Login runs **2
checks** (IP + email) = 8 roundtrips, and **every authenticated API request**
runs 1 check = 4 roundtrips. With cross-region Redis (~200ms/RTT) that is
~1.6s added to each login and ~0.8s to every single API call.

Fix (commit `4be21e7`):
- `KVStore.rateWindow()` — atomic sliding window via one Lua EVAL (1 roundtrip),
  identical semantics (rejected requests never consume quota; retryAfter from
  oldest member; graceful in-memory fallback if EVAL is unavailable)
- login route: IP + email checks now run in parallel
- Expected warm login: ~2.5s → **~0.7–0.9s**; every API call loses ~600ms

Infra recommendations (Render Dashboard, optional but big wins):
- The Render service should be in the region **closest to Supabase ap-south-1
  (Mumbai)** — Render **Singapore** is the nearest available.
- REDIS_URL should point to a Redis **in the same region as the service**
  (Render Key Value in the same region, or a Mumbai/SG provider). A
  cross-region Redis adds ~200ms to every rate-limit check and auth-cache read.

## Issue 2 — "Refresh the page → auto logout" (TWO causes, both now handled)

Cause A (FIXED, already live): `DbWriteBlockedError` blocked RefreshToken
persistence, so a page reload's silent refresh found no token → 401 → logout.
Setting `ALLOW_PROD_WRITES=1` on Render fixed it (verified live: refresh 200).

Cause B (live until you act — THIS is what you are still seeing): the stored
system policy `session.timeout_minutes` is **1** in the production DB
(probably set while trying the Admin → Security panel). Any user idle for more
than 60 seconds has ALL refresh tokens revoked server-side, so the next page
refresh auto-logs them out with "Your session expired after 1 minutes".

Fix the live value NOW (no deploy needed) — pick ONE:

1. Admin Panel (recommended): log in as admin → **Admin → Security → Session
   Timeout** → enter `30` → Apply Policy.
2. Supabase Studio → SQL Editor → Run:
   ```sql
   UPDATE "SystemSetting" SET "value" = '30' WHERE "key" = 'session.timeout_minutes';
   ```

Guardrail (commit `4be21e7`, needs deploy): values 1–4 minutes are now
treated as misconfiguration — rejected on write (API + admin UI) and a stored
sub-floor value falls back to the default (30 min) on read, so this cannot
happen again. `0` (never expire) remains a valid explicit choice.

## Issue 3 — "Are features really working, not just frontend show?"

YES — verified end-to-end against production (see the live tests above):
login, refresh rotation, reservation create/read/delete, guest create/read/
delete all hit the real Postgres (cuids and fiscal-year numbers are generated
by the DB transaction, e.g. `Res-82/83-001`). After `ALLOW_PROD_WRITES=1`,
all module writes persist.

Note: `admin@meridian.com / admin123` returned 401 (the seeded admin password
was changed at some point) while `gm@meridian.com / gm123` and
`staff@meridian.com / staff123` still work — in case you wonder which login
to use.

## How to deploy the fix

The sandbox cannot push to GitHub (credentials were lost — the sandbox git
has 6 unpushed commits). Apply ONE of:

**Option A — you push from the sandbox** (if you re-add a GitHub token):
```bash
cd /home/z/my-project
git remote get-url origin        # your repo
git push origin main             # 6 commits, ~everything above
```

**Option B — apply this patch on your machine and push:**
1. Download `project-neo-auth-speed-session-fix.patch` (this folder).
2. In your local clone of the same branch:
   ```bash
   git am project-neo-auth-speed-session-fix.patch
   git push
   ```
3. Render auto-deploys from GitHub. Wait 3–5 min, then verify:
   - `https://project-neo-pep5.onrender.com/api/health` → all green
   - login → refresh the page → you STAY logged in
   - login timing ~0.7–0.9s warm (was 2–3s)

The patch contains all 6 unpushed commits:
- `9c760a7` self-diagnosing Supavisor failure classes
- `38b30f6` self-healing Supavisor pooler-host family (aws-0 → aws-1)
- `32cb95b` patch/docs bookkeeping
- `0ffd6a8` ALLOW_PROD_WRITES=1 declared in render.yaml
- `2391937` RFC-6265 cookie attributes + login hot-path slimming
- `4be21e7` one-roundtrip atomic rate limiting + session-timeout floor
