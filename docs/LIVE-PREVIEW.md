# Live real-time preview of the dev stack

Two ways to watch the running dev server live while you develop:

## 1. Z.ai sandbox — Preview Panel
While working in the Z.ai environment, the **Preview Panel** on the right side of the
interface renders `localhost:3000` live and updates in real time as code changes.
Use the **"Open in New Tab"** button above the panel for a full-browser view.
(Tunnel binaries are blocked inside the Z.ai cloud sandbox by security policy.)

## 2. Your own machine — quick tunnel script
Run the gateway + dev server, then:

```bash
bash scripts/tunnel.sh
```

It prints a public `https://<random>.trycloudflare.com` URL that tunnels the local Caddy
gateway (port 81) — the full stack: Next.js app, API routes, WebSocket realtime
(`/socket.io`), and mini-services (`?XTransformPort=NNNN`). Open the URL on any device
(phone, tablet, another PC) and you see exactly what the dev server serves, in real time.

Notes:
- The quick-tunnel URL is **ephemeral** — a new random one on each run. For a stable
  named tunnel (`tunnel.example.com`), create a named tunnel in your Cloudflare Zero
  Trust dashboard and swap the command in `scripts/tunnel.sh`.
- Requires the `cloudflared` binary — install instructions are at the top of the script.
- `GATEWAY_PORT` env var overrides the default port (81).

## Production (Render)
Pushes to `main` auto-deploy to production. Table scrolling fixes: Sessions 64, 67, 68
(see git log). Production link: https://project-neo-pep5.onrender.com/
