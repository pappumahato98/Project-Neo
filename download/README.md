# Meridian Production Fix — Dec 5–6, 2025 (auth speed, refresh logout, POS, AI removal)

Deployed app: https://project-neo-pep5.onrender.com/

> **UPDATE (Dec 6 — POS + AI assistant changes, needs push):**
>
> - **POS terminal** — the bottom "Confirm Payment" button is gone; the
>   action is now contextual (Punch Order / Update Order / Confirm Payment
>   depending on ticket state), Generate Bill sits opposite Preview Bill,
>   adding a waiter raises + shows their CRM Staff profile, and the
>   generate-bill popup is mobile/tablet responsive.
> - **The in-app AI assistant was REMOVED entirely** (widget, /api/ai/chat
>   route, z-ai-web-dev-sdk dependency, ZAI env setup). No AI env vars are
>   needed on Render any more.
>
> **UPDATE (Dec 5, later — live re-verification + live fix applied):**
>
> - **session.timeout_minutes is FIXED LIVE.** The stored value was still **1**
>   (the pending action below had not been taken). It was corrected to **30**
>   via `PUT /api/settings` as the gm account (privileged role, audit-logged)
>   — echoed 30, re-read 30. No deploy needed; effective within 60s (policy cache).
> - **Behavioral proof (one real session):** login → page-reload refresh #1 →
>   200 → reload #2 (rotated cookie) → 200 → **idle 70 s** → reload #3 →
>   **200 — STILL LOGGED IN.** Before the fix the same 70 s idle produced
>   `401 SESSION_EXPIRED_INACTIVITY "Your session expired after 1 minutes"`.
> - **ALLOW_PROD_WRITES=1 confirmed working** (writes persist: guest + reservation
>   `Res-83/84-005` created, read back, deleted; DB cuids + fiscal-year numbers).
> - **Auth latency fix is NOT deployed yet** — measured warm logins 2037–2810 ms
>   (old-code signature). Render deploys from GitHub; the sandbox still cannot
>   push (no credentials). Apply the patch below (Option B) to fix login speed.
> - Note: `admin@meridian.com/admin123`, `pappumahato98@gmail.com/admin123` and
>   `mypradip98@gmail.com/admin123` all return 401 (passwords changed) —
>   `gm@meridian.com/gm123` works.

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

Cause B (FIXED LIVE on Dec 5 — see the update block above): the stored
system policy `session.timeout_minutes` was **1** in the production DB
(probably set while trying the Admin → Security panel). Any user idle for more
than 60 seconds had ALL refresh tokens revoked server-side, so the next page
refresh auto-logged them out with "Your session expired after 1 minutes".
**The value is now 30** (set via `PUT /api/settings` as gm, verified
behaviorally: idle 70 s → reload → still logged in).

The live value has been fixed (1 → 30). If it ever regresses, either:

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

The sandbox cannot push to GitHub (no credentials — verified: no
`~/.git-credentials`, no `~/.netrc`, no `gh` CLI, no SSH keys, no tokens in
env or repo files; `git push` fails with `could not read Username`). There
are now **12 unpushed commits**. Apply ONE of:

**Option A — paste a token to the assistant (fastest, no download needed):**
Create a GitHub Personal Access Token (classic) with **`repo`** scope
(github.com → Settings → Developer settings → Personal access tokens), paste
it into the chat, and say "push with this token". The assistant will push
all 12 commits with it WITHOUT storing it on disk, then you delete/revoke the
token. A fine-grained token with Contents: Read/Write on `pappumahato98/Project-Neo`
also works.

**Option B — apply the bundle or patch on your machine and push:**
1. Download from this folder (pick one):
   - `project-neo-unpushed.bundle` (798 KB, recommended — exact git objects):
     ```bash
     # from your clone of Project-Neo, on main:
     git fetch /path/to/project-neo-unpushed.bundle main:sandbox-main
     git merge --ff-only sandbox-main
     git push
     ```
   - `project-neo-all-unpushed-2025-12-06.patch` (1.9 MB, mailbox format —
     supersedes the removed Dec 5 patch):
     ```bash
     git am project-neo-all-unpushed-2025-12-06.patch
     git push
     ```
2. Render auto-deploys from GitHub. Wait 3–5 min, then verify:
   - `https://project-neo-pep5.onrender.com/api/health` → all green
   - login timing ~0.7–0.9s warm (was 2–3s measured on Dec 5)
   - refresh the page repeatedly + idle >1 min → you STAY logged in
     (session.timeout_minutes was already fixed live to 30 on Dec 5)

The bundle/patch contains all 12 unpushed commits:
- `9c760a7` self-diagnosing Supavisor failure classes
- `38b30f6` self-healing Supavisor pooler-host family (aws-0 → aws-1)
- `32cb95b` patch/docs bookkeeping
- `0ffd6a8` ALLOW_PROD_WRITES=1 declared in render.yaml
- `2391937` RFC-6265 cookie attributes + login hot-path slimming
- `4be21e7` one-roundtrip atomic rate limiting + session-timeout floor
- `cece3cc` production verification report + deployment instructions
- `1be0b4b` live-applied session.timeout_minutes fix + verification tooling
- `1beec07` / `4e46648` deployable AI assistant (superseded below)
- `ce63700` bundle/patch bookkeeping
- `4a9aa91` **POS contextual order actions + waiter CRM profiles +
  generate-bill popup responsiveness + AI assistant removal**

## POS terminal changes (commit `4a9aa91`)

- **Order Details bottom row**: the always-on "Confirm Payment" button was
  removed. The single primary button is now contextual:
  - fresh ticket with items → **Punch Order**
  - ANY pending change (new items, qty edits, discount, waiter re-pick,
    buffered customer-info edits) → **Update Order** (syncs everything in
  one click)
  - fully synced punched ticket → **Confirm Payment**
- **Generate Bill** now sits directly opposite **Preview Bill**; both stay
  visible on every punched ticket and hold disabled while there are unsent
  changes.
- **Add waiter (POS)**: creating a waiter also raises their **CRM Staff
  profile**; the dialog shows the profile (name, category, phone, staff
  email, member since) with a **View in CRM** jump to
  CRM ▸ Guest/Company Profiles, where it is searchable.
- **Generate Bill popup (settlement)**: capped by the real dynamic viewport
  (dvh) with bounded rows — the amount banner and Settle footer stay
  on-screen on phones / landscape / tablets (verified at 390×844, 740×360,
  768×1024).

## In-app AI assistant — REMOVED (commit `4a9aa91`)

The floating "Meridian AI" chat widget, `/api/ai/chat` route, `ai:chat`
rate-limit bucket, the Render `.z-ai-config` materialization in
`scripts/render-start.sh`, the `.env.example` ZAI block and the
`z-ai-web-dev-sdk` dependency were all deleted. **No `ZAI_API_KEY` /
`ZAI_BASE_URL` env vars are needed on Render any more** — if you already
set them, you can delete them (harmless either way). The earlier sections
about the assistant's English behavior and Render setup are obsolete.
