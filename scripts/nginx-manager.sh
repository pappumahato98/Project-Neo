#!/bin/bash
# ═══════════════════════════════════════════════════════════════════════════
# nginx-manager.sh — Manage the user-space nginx reverse proxy
#
# Usage: ./nginx-manager.sh {start|stop|restart|reload|status|test|deploy}
#
# deploy — re-copy the configs from the repo (nginx-sandbox.conf, snippets/,
#          sandbox site) into ~/.local/nginx, test, and reload. Use after
#          editing anything under nginx/.
# ═══════════════════════════════════════════════════════════════════════════

NGINX_BIN="/home/z/.local/nginx/sbin/nginx"
NGINX_PID="/home/z/.local/nginx/logs/nginx.pid"
NGINX_CONF="/home/z/.local/nginx/conf/nginx.conf"
PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
NGINX_DIR="$PROJECT_DIR/nginx"

deploy_configs() {
    mkdir -p /home/z/.local/nginx/conf/snippets /home/z/.local/nginx/conf/sites-enabled
    cp "$NGINX_DIR/nginx-sandbox.conf"                        "$NGINX_CONF"
    cp "$NGINX_DIR"/snippets/*.conf                           /home/z/.local/nginx/conf/snippets/
    cp "$NGINX_DIR/sites-available/meridian-pms-sandbox.conf" /home/z/.local/nginx/conf/sites-enabled/
    echo "Configs deployed from $NGINX_DIR"
}

case "$1" in
    start)
        if [ -f "$NGINX_PID" ] && kill -0 "$(cat "$NGINX_PID")" 2>/dev/null; then
            echo "nginx is already running (PID: $(cat "$NGINX_PID"))"
        else
            echo "Starting nginx..."
            $NGINX_BIN
            echo "nginx started (PID: $(cat "$NGINX_PID"))"
        fi
        ;;
    stop)
        if [ -f "$NGINX_PID" ] && kill -0 "$(cat "$NGINX_PID")" 2>/dev/null; then
            echo "Stopping nginx..."
            $NGINX_BIN -s stop
            echo "nginx stopped"
        else
            echo "nginx is not running"
        fi
        ;;
    restart)
        if [ -f "$NGINX_PID" ] && kill -0 "$(cat "$NGINX_PID")" 2>/dev/null; then
            echo "Restarting nginx..."
            $NGINX_BIN -s reopen
            $NGINX_BIN -s reload
            echo "nginx restarted"
        else
            echo "nginx is not running, starting..."
            $NGINX_BIN
            echo "nginx started"
        fi
        ;;
    reload)
        if [ -f "$NGINX_PID" ] && kill -0 "$(cat "$NGINX_PID")" 2>/dev/null; then
            echo "Reloading nginx configuration..."
            $NGINX_BIN -s reload
            echo "nginx reloaded"
        else
            echo "nginx is not running"
        fi
        ;;
    deploy)
        deploy_configs
        if $NGINX_BIN -t; then
            if [ -f "$NGINX_PID" ] && kill -0 "$(cat "$NGINX_PID")" 2>/dev/null; then
                $NGINX_BIN -s reload
                echo "nginx reloaded with the new configs"
            else
                echo "nginx is not running — start it with: $0 start"
            fi
        else
            echo "Config test FAILED — not reloading. Fix the errors above."
            exit 1
        fi
        ;;
    status)
        if [ -f "$NGINX_PID" ] && kill -0 "$(cat "$NGINX_PID")" 2>/dev/null; then
            echo "nginx is running (PID: $(cat "$NGINX_PID"))"
            echo "Version: $($NGINX_BIN -v 2>&1)"
            echo "Listening on port 8080"
        else
            echo "nginx is not running"
        fi
        ;;
    test)
        echo "Testing nginx configuration..."
        $NGINX_BIN -t
        ;;
    *)
        echo "Usage: $0 {start|stop|restart|reload|status|test|deploy}"
        exit 1
        ;;
esac
