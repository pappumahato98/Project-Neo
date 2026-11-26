# Meridian Mini-Services — Microservices Platform

Small, autonomous services that run beside the Next.js app. Each is an
independent Bun project with its own port, started with `bun run dev`
(hot reload), auto-started by the app's instrumentation and supervised
through the Admin → **Microservices** dashboard.

```
Browser ── user JWT ──► Next.js app :3000 (API gateway / BFF)
                          │  requireAuth + x-property-id (tenant scope)
                          │
                          ├── X-Internal-Secret ──► mini-services (loopback only)
                          │                          ├── realtime-service      :3004
                          │                          ├── notification-service  :3005
                          │                          └── report-service        :3006
                          │
                          └── browser socket io('/?XTransformPort=3004')
                                 property rooms · module rooms · service rooms
```

## Services

| Service | Port | Role |
|---|---|---|
| `realtime-service` | 3004 | Socket.io event bus. JWT-authenticated browser clients subscribe to `property:<id>` / `module:<name>` / `service:<id>` / `services` rooms. The app (and services) emit through `POST /broadcast` (internal secret). |
| `notification-service` | 3005 | Domain notification hub. API routes fire `notifyHub()`; the service routes by audience (all/role/user), tracks per-user read state, snapshots to `data.json` (own persistence — database-per-service) and fans out `notification:new` on the bus. |
| `report-service` | 3006 | Async report/job engine. Queued jobs (POS daily sales, night audit, occupancy) fetch datasets from the app via **API composition** (`POST /api/microservices/data`, internal secret), build CSV artifacts and publish live `report:progress` events. |

## Platform contracts

**Shared service kit** (`_shared/service-kit.ts`, zero dependencies) gives
every service:

- `GET /health` — public liveness probe (sanitized)
- `GET /metrics` — uptime, requests, errors, avg latency, memory, custom counters (internal secret)
- `GET /logs` — ring-buffer tail (internal secret)
- `POST /shutdown` — graceful drain (internal secret)
- heartbeat publishing every 20s to the bus's `services` room
- internal-secret auth, JSON body caps, graceful SIGTERM/SIGINT

**Auth model**

- Browser → app: user JWT (cookie / Bearer), tenant scoped by `x-property-id`.
- App ↔ services: `X-Internal-Secret` (`REALTIME_INTERNAL_SECRET`, falling back to `JWT_SECRET`).
- Browser → bus: user JWT on the socket handshake (same secret as the app).
- **Secret convergence:** services resolve the secret through
  `mini-services/_shared/env.ts` — `process.env` → `<repo-root>/.env` →
  `db/.dev-jwt-secret` (dev only) — the EXACT chain the app uses in
  `src/lib/auth/token.ts` (`getSigningSecret()`). Both sides always
  converge, so the mesh can never "seal" itself (rejecting every internal
  call with 401) when it is spawned with a bare environment or a sandbox
  boot regenerates `.env`.

**Data ownership** — only the app touches Prisma/SQLite. Services that need
data call the app's whitelisted dataset endpoint (`/api/microservices/data`)
or receive payloads with the request. No service opens the database file.

**Event names**

- `service:heartbeat` / `service:offline` — room `services`
- `report:progress` — room `services`
- `notification:new` — property room (bell) + visible to `services` subscribers
- `pos:changed`, `revenue:changed`, `activity:changed` — pre-existing property events

## Operations

- Start all: `bash scripts/recover-sandbox.sh` (or rely on instrumentation
  autostart when the dev server boots).
- Restart one: Admin → Microservices → Restart (graceful shutdown + respawn,
  admin/GM only, 30s cooldown).
- Logs: `/tmp/<service-id>.log` or Admin → Microservices → Logs.
- **Production (Render):** the mesh runs as single-host sidecars —
  `scripts/render-build.sh` compiles the services to CommonJS JS and
  `scripts/render-start.sh` starts them (loopback) alongside the app.
  Browser sockets degrade to polling unless a dedicated public bus is
  deployed (`NEXT_PUBLIC_REALTIME_URL`).

## Adding a service

1. `mkdir mini-services/my-service && cd mini-services/my-service`
2. `package.json` with `"dev": "bun --hot index.ts"` (no deps needed).
3. `index.ts`:

```ts
import { startService, ensureDevServer } from '../_shared/service-kit'

startService({
  spec: { id: 'my-service', name: 'My Service', port: 3007, version: '1.0.0', description: '…' },
  routes: (req, res, ctx) => {
    if (req.method === 'GET' && req.url?.startsWith('/things')) {
      if (!ctx.isInternalAuthorized(req)) { ctx.sendJson(res, 401, { error: 'secret' }); return true }
      ctx.sendJson(res, 200, { things: [] })
      return true
    }
    return false
  },
})
ensureDevServer()
```

4. Register it in `src/lib/microservices.ts` (`MICROSERVICES` catalog) and the
   instrumentation `SERVICES` list.
5. If it needs datasets, add a whitelisted branch to
   `src/app/api/microservices/data/route.ts` and fetch it with
   `MAIN_APP_URL` + the internal secret.
