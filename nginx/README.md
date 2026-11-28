# nginx Configuration — Meridian Hotel PMS

Production-ready nginx configuration for the Meridian Hotel Property Management System.

## User-Space Installation (Sandbox/Dev)

nginx is built from source and installed in user space for non-root
environments. **Reproducible**: everything lives in this repo, so after a
sandbox reset one command restores the whole proxy:

```bash
bash scripts/build-nginx-user.sh      # download+build if missing, deploy configs, test
bash scripts/nginx-manager.sh start   # start on :8080
```

- **Binary**: `/home/z/.local/nginx/sbin/nginx` (nginx **1.30.8 stable**)
- **Config**: `/home/z/.local/nginx/conf/nginx.conf` ← deployed from `nginx/nginx-sandbox.conf`
- **Logs**: `/home/z/.local/nginx/logs/` (access.log uses the `main` format with upstream timings)
- **Listen Port**: 8080 (non-root cannot bind <1024)
- **Features**: SSL, HTTP/2, gzip_static, gunzip, stub_status, threads (PCRE2 + zlib + OpenSSL from system headers)

### Quick Commands

```bash
# Build / rebuild (idempotent; --force to rebuild the binary)
bash scripts/build-nginx-user.sh [--force]

# Manage
bash scripts/nginx-manager.sh {start|stop|restart|reload|status|test|deploy}

# deploy = re-copy configs from the repo + test + reload
# (use after editing anything under nginx/)
bash scripts/nginx-manager.sh deploy
```

### Architecture (Sandbox)

```
Client → nginx (:8080) → Next.js (:3000)
                        → Realtime Service (:3004, Socket.io WebSocket)
```

The Caddy gateway (:81) continues to operate independently — it is the path
the Preview Panel uses. nginx on :8080 is the alternative reverse proxy with
additional features (gzip compression, upstream keepalive, rate limiting,
security headers, custom log formats) and the exact behavioral twin of the
production VPS config (same zones, same routing, same snippets — only the
port and include paths differ).

**Verified working through :8080** (curl + browser E2E): app pages, API,
`/health` alias, gzip, security headers, static-asset caching, hidden-file
deny (`.env`/`.git` → 403), rate limiting (429 JSON beyond burst), and the
**socket.io WebSocket upgrade** (`101 Switching Protocols`, JWT-authenticated
subscribe, live broadcast → browser refetch). The notification hub (:3005)
and report engine (:3006) need no routes — only the app calls them
server-side.

## Directory Structure

```
nginx/
├── nginx.conf                              # Main config (production, /etc/nginx)
├── nginx-sandbox.conf                      # Main config (user-space twin, :8080)
├── sites-available/
│   ├── meridian-pms.conf                   # HTTP site (port 80)
│   ├── meridian-pms-ssl.conf              # HTTPS site (port 443 + SSL)
│   └── meridian-pms-sandbox.conf          # Sandbox site (port 8080, conf-relative includes)
├── sites-enabled/                          # Symlinks to active sites (production)
├── snippets/
│   ├── security-headers.conf              # Reusable security headers
│   ├── proxy-params.conf                  # Proxy headers/timeouts/buffers (+ WS upgrade)
│   └── websocket-params.conf              # Self-contained params for /socket.io/ (long-lived, unbuffered)
└── README.md                              # This file

scripts/
├── build-nginx-user.sh                     # Reproducible sandbox build + config deploy
├── nginx-manager.sh                        # start|stop|restart|reload|status|test|deploy
├── services-manager.sh                     # Backend-chain ops: status/start/stop/restart/health/logs
└── setup-nginx.sh                          # Production (root) installer: apt nginx + configs + systemd
```

## Backend Verification & Recovery

The backend chain is four processes behind nginx:

```
nginx :8080 → Next.js :3000 → realtime :3004 · notification :3005 · report :3006
```

`scripts/services-manager.sh` is the one-command ops tool for the whole chain
(the in-app mesh supervisor in `src/instrumentation-node.ts` recovers dead
sidecars too, but can lag up to ~5 min with backoff and cannot run when the
Next.js process itself is down):

```bash
bash scripts/services-manager.sh status   # port/pid/health table for all 5 components
bash scripts/services-manager.sh health   # 8 end-to-end checks THROUGH nginx :8080
bash scripts/services-manager.sh start    # idempotent recovery of any down mini-service
bash scripts/services-manager.sh logs     # tail mesh logs (/tmp/<service>.log)
```

The `health` suite verifies the full round trip through the proxy: page 200,
`/api/ping`, `/health` alias, POST login round-trip (401 with JSON = the whole
stack works), **WebSocket 101 upgrade** on `/socket.io/`, gzip, single
`X-Frame-Options`, hidden-file 403. Reading failures:

| Symptom | Meaning |
|---|---|
| `502`/`504` | a backend process is down → `status` + `start` |
| WS check fails | realtime service `:3004` specifically |
| everything `429` | rate-limit zone tripped — wait 60 s |

## Quick Start

### One-Command Setup (Recommended)

```bash
# Install nginx, deploy configs, and start (HTTP only)
sudo bash scripts/setup-nginx.sh

# Setup with SSL configuration enabled
sudo bash scripts/setup-nginx.sh --ssl

# Check current nginx status
bash scripts/setup-nginx.sh --check
```

### Manual Setup

```bash
# 1. Install nginx
sudo apt update && sudo apt install -y nginx

# 2. Copy configuration files
sudo cp nginx/nginx.conf /etc/nginx/nginx.conf
sudo cp nginx/snippets/* /etc/nginx/snippets/
sudo cp nginx/sites-available/* /etc/nginx/sites-available/

# 3. Enable the site
sudo ln -s /etc/nginx/sites-available/meridian-pms.conf /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default

# 4. Test and start
sudo nginx -t && sudo systemctl restart nginx
```

## Configuration Architecture

### Main Config (`nginx.conf`)

The main configuration defines:

- **Worker processes**: Auto-detected based on CPU cores
- **Worker connections**: 1024 per worker
- **Gzip compression**: Enabled for text, CSS, JS, JSON, SVG, XML, fonts
- **Rate limiting zones**: Three zones with different thresholds
- **Real IP configuration**: Cloudflare + private network trust
- **Custom log format**: Includes upstream response times for monitoring
- **Upstream definitions**: `nextjs_app` (port 3000) and `realtime_service` (port 3004)

### Site Configs

| File | Port | Purpose |
|------|------|---------|
| `meridian-pms.conf` | 80 | HTTP — direct proxy or redirect to HTTPS |
| `meridian-pms-ssl.conf` | 80 + 443 | HTTP→HTTPS redirect + full SSL/TLS |

### Snippets (Reusable)

| File | Purpose |
|------|---------|
| `security-headers.conf` | CSP, XSS, Frame-Options, Referrer-Policy, Permissions-Policy |
| `proxy-params.conf` | Proxy headers, timeouts, buffers, WebSocket upgrade |

## Rate Limiting Details

Three rate limiting zones protect the application at different thresholds:

| Zone | Rate | Burst | Scope | Use Case |
|------|------|-------|-------|----------|
| `general` | 10 req/s | 20 | All pages | General browsing protection |
| `auth` | 2 req/s | 5 | `/api/auth/login`, `/api/auth/signup` | Brute-force prevention |
| `api` | 30 req/s | 50 | `/api/*` | API access protection |

Additionally, a **connection limit** of 50 simultaneous connections per IP prevents connection exhaustion.

Rate-limited requests receive a `429 Too Many Requests` response with a JSON body:

```json
{"error":"Too many requests","message":"Rate limit exceeded. Please try again later."}
```

### Tuning Rate Limits

Edit `nginx.conf` to adjust the zones:

```nginx
# Increase general rate from 10r/s to 20r/s
limit_req_zone $binary_remote_addr zone=general:10m rate=20r/s;

# Increase auth burst from 5 to 10
limit_req zone=auth burst=10 nodelay;
```

After changes, test and reload:

```bash
sudo nginx -t && sudo systemctl reload nginx
```

## SSL Setup with Let's Encrypt

### Prerequisites

- Domain `meridianhotel.com` pointing to your server's IP
- Port 80 accessible from the internet

### Method 1: Certbot (Recommended)

```bash
# Install certbot
sudo apt install -y certbot python3-certbot-nginx

# Obtain certificates (interactive)
sudo certbot --nginx -d meridianhotel.com -d www.meridianhotel.com

# Auto-renewal is configured by default
sudo certbot renew --dry-run   # Test renewal
```

### Method 2: Manual with nginx

```bash
# 1. Create webroot for ACME challenges
sudo mkdir -p /var/www/certbot

# 2. Obtain certificate using webroot
sudo certbot certonly --webroot \
  -w /var/www/certbot \
  -d meridianhotel.com \
  -d www.meridianhotel.com

# 3. Enable SSL site config
sudo bash scripts/setup-nginx.sh --ssl
```

### SSL Configuration Details

The SSL configuration follows **Mozilla Modern** recommendations:

- **Protocols**: TLSv1.2 and TLSv1.3 only
- **Ciphers**: ECDHE + AES-GCM + CHACHA20 (no RC4, no 3DES)
- **HSTS**: 6 months with subdomains and preload
- **OCSP Stapling**: Enabled for faster TLS handshakes
- **Session Cache**: 10MB shared, 1-day timeout
- **Session Tickets**: Disabled for forward secrecy

## Static File Caching Strategy

| Path / File Type | Production | Sandbox (dev backend) |
|-----------------|----------------|------------------------|
| `/_next/static/*` | 1 year, immutable | **No forced caching** |
| `/_next/image` | 7 days | **No forced caching** |
| `*.ico, *.jpg, *.png, *.svg, *.woff2` etc. | 1 year, immutable | ETag revalidation |
| HTML pages | No cache | No cache |

**Production** may use `immutable` because `next build` emits content-hashed
filenames — a changed file gets a new URL, so a pinned cache entry can never
go stale. Each location sets **one** authoritative
`Cache-Control: public, max-age=…, immutable` header (never `expires` +
`add_header` together — nginx would emit two conflicting `Cache-Control`
headers).

**Sandbox must NOT**: the dev server (Turbopack) serves chunks under **stable
filenames whose content changes on every edit**. Pinning them immutable froze
stale JavaScript in browsers behind the proxy — edits appeared to "not work"
until a hard cache reset. The sandbox site config therefore forwards the dev
server's own headers (`no-cache, must-revalidate` + weak ETag → cheap 304s).

## WebSocket / Socket.io Support

The realtime service (port 3004) is configured for WebSocket connections:

```nginx
location /socket.io/ {
    proxy_pass http://realtime_service;
    proxy_read_timeout  3600s;    # 1 hour for long-lived connections
    proxy_send_timeout  3600s;
    proxy_buffering     off;       # Disable buffering for real-time
    proxy_cache         off;
}
```

The WebSocket upgrade is handled by the `$connection_upgrade` map:

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}
```

## Security Headers

The `security-headers.conf` snippet applies comprehensive security headers:

| Header | Value | Purpose |
|--------|-------|---------|
| `X-Frame-Options` | `SAMEORIGIN` | Prevent clickjacking |
| `X-Content-Type-Options` | `nosniff` | Prevent MIME sniffing |
| `X-XSS-Protection` | `1; mode=block` | XSS filter (legacy browsers) |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Control referrer leakage |
| `Content-Security-Policy` | Comprehensive CSP | Prevent XSS, data injection |
| `Permissions-Policy` | Restrict features | Limit browser API access |
| `Cross-Origin-Opener-Policy` | `same-origin` | Cross-origin isolation |
| `Cross-Origin-Resource-Policy` | `same-origin` | Prevent CORB attacks |

**Deduplication**: the Next.js app sends its own copies of most of these
(from `next.config.ts`). The snippet's `proxy_hide_header` directives strip
the upstream copies so clients receive exactly **one** of each header — the
proxy is the single source of truth. Without this, browsers received doubled
headers (and two *different* CSPs, whose intersection browsers enforce).

### Content Security Policy

The CSP allows:
- **Scripts**: Self, inline (Next.js), jsdelivr CDN
- **Styles**: Self, inline, Google Fonts
- **Connections**: Self, WebSocket, Mapbox API
- **Images**: Self, data URIs, any HTTPS source
- **Fonts**: Self, data URIs, Google Fonts

Adjust the CSP in `snippets/security-headers.conf` as needed for your deployment.

## Performance Tuning Recommendations

### 1. Worker Processes

```nginx
# Auto-detect (recommended for most cases)
worker_processes auto;

# For dedicated servers with known core count:
worker_processes 4;
```

### 2. Worker Connections

```nginx
# Default (good for most deployments)
worker_connections 1024;

# High-traffic deployments
worker_connections 4096;
```

Also increase the file descriptor limit:

```bash
# In /etc/security/limits.conf
www-data soft nofile 65535
www-data hard nofile 65535
```

### 3. Keepalive Tuning

```nginx
# Client keepalive (in nginx.conf)
keepalive_timeout  75s;
keepalive_requests 100;

# Upstream keepalive (in upstream block)
upstream nextjs_app {
    server 127.0.0.1:3000;
    keepalive 32;    # Number of idle connections to maintain
}
```

### 4. Buffer Sizes

```nginx
# For large headers (e.g., cookies, JWT tokens)
client_header_buffer_size 2k;
large_client_header_buffers 4 16k;

# Proxy buffers for large responses
proxy_buffer_size   8k;
proxy_buffers       16 8k;
```

### 5. Open File Cache

Already configured in `nginx.conf`:

```nginx
open_file_cache          max=1000 inactive=20s;
open_file_cache_valid    30s;
open_file_cache_min_uses 2;
```

### 6. Brotli Compression (Optional)

If the `ngx_brotli` module is available:

```nginx
brotli            on;
brotli_comp_level 6;
brotli_types      text/plain text/css application/javascript
                  application/json application/xml image/svg+xml;
```

Install on Ubuntu:

```bash
sudo apt install -y nginx-module-brotli
# Then uncomment brotli lines in nginx.conf
```

### 7. Monitoring

The custom log format includes upstream timing:

```
rt=0.052 uct=0.001 uht=0.050 urt=0.050
```

- `rt`: Total request time
- `uct`: Upstream connect time
- `uht`: Upstream header time
- `urt`: Upstream response time

Use these for performance monitoring and alerting.

## Switching from Caddy (Dev) to nginx (Production)

### Development (Current — Caddy)

In development, Caddy runs on port 81 as the gateway:

```
Client → Caddy (:81) → Next.js (:3000)
                      → Realtime Service (:3004)
```

The `Caddyfile` handles:
- `XTransformPort` query parameter routing
- Basic reverse proxy
- Security headers
- Static file caching
- Health check endpoint
- WebSocket support
- JSON error responses

### Production (nginx)

In production, nginx replaces Caddy:

```
Client → nginx (:80/:443) → Next.js (:3000)
                           → Realtime Service (:3004)
```

### Migration Steps

1. **Stop Caddy** (if running as a system service):
   ```bash
   sudo systemctl stop caddy
   sudo systemctl disable caddy
   ```

2. **Set up nginx**:
   ```bash
   sudo bash scripts/setup-nginx.sh --ssl
   ```

3. **Update DNS** if needed (Caddy handles HTTPS automatically, nginx needs certbot)

4. **Verify** the setup:
   ```bash
   curl -I https://meridianhotel.com/health
   ```

5. **Monitor logs**:
   ```bash
   tail -f /var/log/nginx/access.log
   ```

### Key Differences

| Feature | Caddy (Dev) | nginx (Prod) |
|---------|-------------|--------------|
| HTTPS | Automatic (self-signed) | Let's Encrypt via certbot |
| Compression | Built-in | Configured (gzip/brotli) |
| Rate Limiting | Informational headers | Enforced with 429 responses |
| Security Headers | Basic | Comprehensive (CSP, Permissions) |
| Static Caching | Cache-Control headers | nginx expires + Cache-Control |
| WebSocket | Supported | Supported with upgrade map |
| Load Balancing | Single upstream | Multiple upstreams ready |
| Log Format | JSON | Custom with upstream timing |
| HSTS | Not set | 6 months + preload |

## Troubleshooting

### Common Issues

**502 Bad Gateway**
- Check if Next.js is running: `curl http://localhost:3000/api/health`
- Check nginx error log: `tail -50 /var/log/nginx/error.log`

**429 Too Many Requests**
- Rate limit triggered — check which zone: look in access log
- Temporarily increase burst or rate in `nginx.conf`

**WebSocket Not Connecting**
- Verify realtime service is running: `curl http://localhost:3004`
- Check upgrade headers in browser dev tools
- Verify `map $http_upgrade` is present in config

**SSL Certificate Errors**
- Renew certificates: `sudo certbot renew`
- Check certificate paths in `meridian-pms-ssl.conf`
- Verify OCSP stapling: `openssl s_client -connect meridianhotel.com:443 -status`

### Useful Commands

```bash
# Test configuration
sudo nginx -t

# Reload without downtime
sudo systemctl reload nginx

# Full restart (brief downtime)
sudo systemctl restart nginx

# Check status
systemctl status nginx

# Watch access log with upstream timing
tail -f /var/log/nginx/access.log | grep -oP 'rt=\S+ uct=\S+ uht=\S+ urt=\S+'

# Check rate limiting
tail -f /var/log/nginx/error.log | grep 'limiting requests'

# Verify SSL
curl -vI https://meridianhotel.com 2>&1 | grep -E 'subject|issuer|SSL'

# Check open connections
ss -tlnp | grep -E ':80|:443'
```
