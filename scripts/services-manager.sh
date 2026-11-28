#!/bin/bash
# ═══════════════════════════════════════════════════════════════════════════
# services-manager.sh — One-command ops for the full backend chain
#
#   nginx :8080 ──► Next.js :3000 ──► mini-services (mesh)
#                                      ├── realtime-service      :3004
#                                      ├── notification-service  :3005
#                                      └── report-service        :3006
#
# Usage: ./services-manager.sh {status|start|stop|restart|health|logs [svc]}
#
#   status   — table of every port: bound? pid? HTTP-healthy? (read-only)
#   start    — start any DOWN mini-service (idempotent: never spawns a twin
#              against a bound port — same probe semantics as the in-app
#              supervisor in src/instrumentation-node.ts)
#   stop     — stop mini-services (nginx and Next.js are never touched;
#              nginx → nginx-manager.sh, Next.js → dev-wrapper/sandbox)
#   restart  — stop + start
#   health   — end-to-end verification THROUGH nginx :8080: page, health API,
#              ping, WebSocket 101 upgrade, gzip, security headers, rate limit
#   logs     — tail the mesh logs (/tmp/<service>.log, shared with the
#              in-app supervisor's spawns)
#
# Why this exists alongside the in-app supervisor: the supervisor recovers
# a dead sidecar within ~60 s but backs off 5 min after 3 failed binds, and
# it cannot run when the Next.js process itself is down. This script gives
# an operator (or a post-recovery checklist) immediate visibility and
# one-shot recovery for the whole chain.
# ═══════════════════════════════════════════════════════════════════════════

set -u

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
MESH_DIR="$PROJECT_DIR/mini-services"

NGINX_PORT=8080
NEXT_PORT=3000
NGINX_PID_FILE="/home/z/.local/nginx/logs/nginx.pid"

# id|dir|port — ports are the single source of truth (must match
# mini-services/*/index.ts and the upstreams in nginx-sandbox.conf)
SERVICES=(
    "realtime-service|realtime-service|3004"
    "notification-service|notification-service|3005"
    "report-service|report-service|3006"
)

# ── helpers ────────────────────────────────────────────────────────────────

# port is bound? (any TCP listener counts — same rule as the supervisor:
# never spawn a twin against a bound port, even an unhealthy one)
port_bound() {
    ss -tln 2>/dev/null | awk '{print $4}' | rg -q ":$1\$"
}

# pid listening on port (first match), empty string if none
port_pid() {
    ss -tlnp 2>/dev/null | rg ":$1\s" | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1
}

# HTTP probe: 0 = healthy (2xx/3xx), 1 = bad answer, 2 = no answer at all
# arg1 = port, arg2 = path (default /health)
http_state() {
    local port="$1" path="${2:-/health}" code
    code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 2 "http://localhost:${port}${path}" 2>/dev/null) || return 2
    [ -z "$code" ] && return 2
    [ "$code" = "000" ] && return 2
    case "$code" in 2*|3*) return 0 ;; *) return 1 ;; esac
}

fmt_state() {
    # $1=http_state return code, $2=bound(0/1)
    if [ "$2" != "0" ]; then echo "down "; elif [ "$1" = "0" ]; then echo "ok   "; elif [ "$1" = "1" ]; then echo "bound(bad http)"; else echo "bound(no http)"; fi
}

svc_field() { echo "$1" | cut -d'|' -f"$2"; }

# ── status ─────────────────────────────────────────────────────────────────

cmd_status() {
    echo "════ Meridian backend chain ═════════════════════════════════"
    printf "%-24s %-6s %-8s %-6s %s\n" "COMPONENT" "PORT" "STATE" "PID" "NOTE"
    echo "─────────────────────────────────────────────────────────────"

    # nginx
    if port_bound "$NGINX_PORT"; then
        local nginx_pid; nginx_pid="$(port_pid "$NGINX_PORT")"
        http_state "$NGINX_PORT" "/"
        printf "%-24s %-6s %-8s %-6s %s\n" "nginx (reverse proxy)" "$NGINX_PORT" "$(fmt_state $? 0)" "$nginx_pid" "user-space build"
    else
        printf "%-24s %-6s %-8s %-6s %s\n" "nginx (reverse proxy)" "$NGINX_PORT" "down" "-" "start: scripts/nginx-manager.sh start"
    fi

    # next
    if port_bound "$NEXT_PORT"; then
        local next_pid; next_pid="$(port_pid "$NEXT_PORT")"
        http_state "$NEXT_PORT" "/api/ping"
        printf "%-24s %-6s %-8s %-6s %s\n" "Next.js app" "$NEXT_PORT" "$(fmt_state $? 0)" "$next_pid" "managed by dev-wrapper"
    else
        printf "%-24s %-6s %-8s %-6s %s\n" "Next.js app" "$NEXT_PORT" "down" "-" "managed by the sandbox — do not start here"
    fi

    # mesh
    for row in "${SERVICES[@]}"; do
        local id port pid
        id="$(svc_field "$row" 1)"; port="$(svc_field "$row" 3)"
        if port_bound "$port"; then
            pid="$(port_pid "$port")"
            http_state "$port" "/health"
            printf "%-24s %-6s %-8s %-6s %s\n" "$id" "$port" "$(fmt_state $? 0)" "$pid" "mini-service"
        else
            printf "%-24s %-6s %-8s %-6s %s\n" "$id" "$port" "down" "-" "recover: $0 start"
        fi
    done
    echo "─────────────────────────────────────────────────────────────"
}

# ── start / stop ───────────────────────────────────────────────────────────

cmd_start() {
    local started=0 alive=0
    for row in "${SERVICES[@]}"; do
        local id dir port
        id="$(svc_field "$row" 1)"; dir="$(svc_field "$row" 2)"; port="$(svc_field "$row" 3)"

        if port_bound "$port"; then
            echo "[skip] $id already bound on :$port (pid $(port_pid "$port"))"
            alive=$((alive + 1))
            continue
        fi
        if [ ! -f "$MESH_DIR/$dir/index.ts" ]; then
            echo "[warn] $id sources missing ($MESH_DIR/$dir/index.ts) — skipping"
            continue
        fi

        echo "[start] $id on :$port ..."
        # Same log target as the in-app supervisor, so `logs` sees both.
        (cd "$MESH_DIR/$dir" && nohup bun run dev >> "/tmp/$id.log" 2>&1 &)
        started=$((started + 1))
    done

    # wait for the spawned ports to bind (bun cold start is fast, but give
    # the EADDRINUSE retry loop a chance too)
    if [ "$started" -gt 0 ]; then
        echo "[wait] polling for ports to bind (max 20s) ..."
        for _ in $(seq 1 40); do
            local all_up=true
            for row in "${SERVICES[@]}"; do
                port_bound "$(svc_field "$row" 3)" || all_up=false
            done
            $all_up && break
            sleep 0.5
        done
    fi

    for row in "${SERVICES[@]}"; do
        local id port; id="$(svc_field "$row" 1)"; port="$(svc_field "$row" 3)"
        if port_bound "$port"; then
            echo "[ok]   $id :$port (pid $(port_pid "$port"))"
        else
            echo "[fail] $id did not bind :$port — see /tmp/$id.log"
        fi
    done
}

cmd_stop() {
    for row in "${SERVICES[@]}"; do
        local id port pid
        id="$(svc_field "$row" 1)"; port="$(svc_field "$row" 3)"
        pid="$(port_pid "$port")"
        if [ -n "$pid" ]; then
            echo "[stop] $id (pid $pid on :$port)"
            kill "$pid" 2>/dev/null
        else
            echo "[skip] $id not bound on :$port"
        fi
    done
    # graceful drain wait
    sleep 1
    for row in "${SERVICES[@]}"; do
        local id port; id="$(svc_field "$row" 1)"; port="$(svc_field "$row" 3)"
        if port_bound "$port"; then
            pid="$(port_pid "$port")"
            [ -n "$pid" ] && kill -9 "$pid" 2>/dev/null
            echo "[force] $id still bound after SIGTERM — SIGSENT pid $pid"
        fi
    done
    echo "[done] mesh stopped (nginx :$NGINX_PORT and Next.js :$NEXT_PORT untouched)"
}

# ── health: full chain THROUGH the nginx proxy ─────────────────────────────

cmd_health() {
    local pass=0 fail=0
    check() { # label, expected, actual
        if [ "$2" = "$3" ]; then
            printf "  [PASS] %-42s %s\n" "$1" "$3"
            pass=$((pass + 1))
        else
            printf "  [FAIL] %-42s %s (expected %s)\n" "$1" "$3" "$2"
            fail=$((fail + 1))
        fi
    }
    probe() { curl -s -o /dev/null -w "%{http_code}" --max-time 5 "$@"; }

    echo "════ End-to-end health through nginx :$NGINX_PORT ════"

    # 1. page renders through the proxy
    check "GET / (page via nginx)"                 "200" "$(probe http://localhost:$NGINX_PORT/)"

    # 2. backend API liveness through the proxy
    check "GET /api/ping (API via nginx)"          "200" "$(probe http://localhost:$NGINX_PORT/api/ping)"

    # 3. health endpoint (nginx-exposed alias)
    check "GET /health (alias → /api/health)"      "200" "$(probe http://localhost:$NGINX_PORT/health)"

    # 4. POST round-trip: nginx → Next.js → auth logic → JSON error
    local login_code
    login_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 \
        -X POST -H "Content-Type: application/json" \
        -d '{"email":"probe@test.local","password":"wrong"}' \
        http://localhost:$NGINX_PORT/api/auth/login)
    check "POST /api/auth/login (full stack)"      "401" "$login_code"

    # 5. WebSocket upgrade through the proxy (realtime bus)
    local ws_code
    ws_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 \
        -H "Connection: Upgrade" -H "Upgrade: websocket" \
        -H "Sec-WebSocket-Version: 13" \
        -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" \
        "http://localhost:$NGINX_PORT/socket.io/?EIO=4&transport=websocket")
    check "WS upgrade /socket.io/ (realtime bus)"  "101" "$ws_code"

    # 6. gzip compression negotiated
    local enc
    enc=$(curl -s -D - -o /dev/null --max-time 5 -H "Accept-Encoding: gzip" \
        http://localhost:$NGINX_PORT/ | rg -i '^content-encoding:' | tr -d '\r' | awk '{print tolower($2)}')
    check "gzip compression"                       "gzip" "${enc:-none}"

    # 7. security headers survive the proxy — exactly ONE X-Frame-Options
    # (count catches duplicate-header regressions: Next.js sends its own
    # copy which proxy_hide_header in the nginx snippet must strip)
    local hcount
    hcount=$(curl -s -D - -o /dev/null --max-time 5 http://localhost:$NGINX_PORT/ \
        | rg -ci '^x-frame-options: *sameorigin' || true)
    check "X-Frame-Options (single, SAMEORIGIN)"  "1" "${hcount:-0}"

    # 8. hidden files blocked
    check "hidden file /.env denied"               "403" "$(probe http://localhost:$NGINX_PORT/.env)"

    echo "───────────────────────────────────────────────────────────"
    echo "  result: $pass passed, $fail failed"
    [ "$fail" -eq 0 ] || {
        echo "  hints:"
        echo "    · 502/504 → a backend is down; run: $0 status && $0 start"
        echo "    · WS fail → realtime-service :3004 specifically"
        echo "    · 429 everywhere → rate limit zone tripped; wait 60 s"
        exit 1
    }
}

# ── logs ───────────────────────────────────────────────────────────────────

cmd_logs() {
    local target="${1:-}"
    if [ -n "$target" ]; then
        local f="/tmp/$target.log"
        [ -f "$f" ] && tail -n 50 "$f" || echo "no log at $f (service never started here)"
        return
    fi
    for row in "${SERVICES[@]}"; do
        local id; id="$(svc_field "$row" 1)"
        echo "── $id (/tmp/$id.log) ──"
        tail -n 8 "/tmp/$id.log" 2>/dev/null || echo "  (no log yet)"
    done
}

# ── dispatch ───────────────────────────────────────────────────────────────

case "${1:-}" in
    status)  cmd_status ;;
    start)   cmd_start ;;
    stop)    cmd_stop ;;
    restart) cmd_stop; sleep 1; cmd_start ;;
    health)  cmd_health ;;
    logs)    shift; cmd_logs "$@" ;;
    *) cat <<'EOF'
Usage: services-manager.sh {status|start|stop|restart|health|logs [service]}

  status   show port/pid/health for nginx, Next.js and the 3 mini-services
  start    start any down mini-service (idempotent, no twin spawns)
  stop     stop mini-services (nginx & Next.js are never touched)
  restart  stop + start the mesh
  health   verify the FULL chain through nginx :8080 (8 checks)
  logs     tail mesh logs (all, or one service id)
EOF
       exit 1 ;;
esac
