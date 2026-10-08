#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════
# setup-nginx.sh — Install and configure nginx for Meridian Hotel PMS
#
# Usage:
#   sudo bash scripts/setup-nginx.sh              # Full setup (HTTP only)
#   sudo bash scripts/setup-nginx.sh --ssl        # Setup with SSL config
#   sudo bash scripts/setup-nginx.sh --ssl-only   # Only configure SSL
#   bash scripts/setup-nginx.sh --check           # Check nginx status
#
# Requirements: Ubuntu 20.04+ or Debian 11+ with root/sudo access
# ═══════════════════════════════════════════════════════════════════════════
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
NGINX_DIR="$PROJECT_DIR/nginx"

BOLD='\033[1m'
GREEN='\033[0;32m'
AMBER='\033[0;33m'
RED='\033[0;31m'
CYAN='\033[0;36m'
DIM='\033[2m'
RESET='\033[0m'

# ── Parse Arguments ─────────────────────────────────────────────────────────
DO_SSL=false
DO_SSL_ONLY=false
DO_CHECK=false
for arg in "$@"; do
    case "$arg" in
        --ssl)       DO_SSL=true ;;
        --ssl-only)  DO_SSL_ONLY=true ;;
        --check)     DO_CHECK=true ;;
        --help|-h)
            echo "Usage: sudo bash $0 [--ssl|--ssl-only|--check]"
            exit 0
            ;;
    esac
done

# ── Banner ──────────────────────────────────────────────────────────────────
echo -e "${BOLD}╔════════════════════════════════════════════════════════════╗${RESET}"
echo -e "${BOLD}║   Meridian PMS — nginx Setup                               ║${RESET}"
echo -e "${BOLD}╚════════════════════════════════════════════════════════════╝${RESET}"
echo ""

# ── Status Check Mode ──────────────────────────────────────────────────────
if [ "$DO_CHECK" = true ]; then
    echo -e "${BOLD}nginx Status Check${RESET}"
    echo "─────────────────────────────────────────"

    if ! command -v nginx &>/dev/null; then
        echo -e "  ${RED}✗ nginx is NOT installed${RESET}"
        exit 1
    fi

    echo -e "  ${GREEN}✓${RESET} nginx version: $(nginx -v 2>&1)"
    echo -e "  ${GREEN}✓${RESET} Config path:    $(nginx -t 2>&1 | grep -oP 'configuration file \K.*' || echo 'N/A')"

    if [ -f /etc/nginx/sites-enabled/meridian-pms.conf ]; then
        echo -e "  ${GREEN}✓${RESET} HTTP site:      enabled"
    else
        echo -e "  ${AMBER}⚠${RESET} HTTP site:      NOT enabled"
    fi

    if [ -f /etc/nginx/sites-enabled/meridian-pms-ssl.conf ]; then
        echo -e "  ${GREEN}✓${RESET} HTTPS site:     enabled"
    else
        echo -e "  ${AMBER}⚠${RESET} HTTPS site:     NOT enabled"
    fi

    if systemctl is-active --quiet nginx 2>/dev/null; then
        echo -e "  ${GREEN}✓${RESET} Service:        running (PID: $(pgrep nginx | head -1))"
    else
        echo -e "  ${RED}✗${RESET} Service:        NOT running"
    fi

    if [ -f /etc/logrotate.d/nginx-meridian ]; then
        echo -e "  ${GREEN}✓${RESET} Log rotation:   configured"
    else
        echo -e "  ${AMBER}⚠${RESET} Log rotation:   NOT configured"
    fi

    echo ""
    echo -e "  ${DIM}Active connections:${RESET}"
    ss -tlnp 2>/dev/null | grep ':80\|:443' || echo "  (none)"
    exit 0
fi

# ── Root Check ──────────────────────────────────────────────────────────────
if [ "$EUID" -ne 0 ]; then
    echo -e "${RED}✗ This script must be run as root (use sudo)${RESET}"
    exit 1
fi

# ═══════════════════════════════════════════════════════════════════════════
# Step 1: Install nginx
# ═══════════════════════════════════════════════════════════════════════════
echo -e "${BOLD}Step 1: Installing nginx${RESET}"
echo "─────────────────────────────────────────"

if command -v nginx &>/dev/null; then
    echo -e "  ${GREEN}✓${RESET} nginx already installed: $(nginx -v 2>&1)"
else
    echo "  Updating package lists..."
    apt-get update -qq

    echo "  Installing nginx..."
    apt-get install -y -qq nginx

    echo -e "  ${GREEN}✓${RESET} nginx installed: $(nginx -v 2>&1)"
fi

# ═══════════════════════════════════════════════════════════════════════════
# Step 2: Deploy configuration files
# ═══════════════════════════════════════════════════════════════════════════
echo ""
echo -e "${BOLD}Step 2: Deploying configuration files${RESET}"
echo "─────────────────────────────────────────"

# Backup existing nginx.conf
if [ -f /etc/nginx/nginx.conf ]; then
    cp /etc/nginx/nginx.conf /etc/nginx/nginx.conf.bak.$(date +%Y%m%d%H%M%S)
    echo -e "  ${DIM}Backed up existing nginx.conf${RESET}"
fi

# Deploy main config
cp "$NGINX_DIR/nginx.conf" /etc/nginx/nginx.conf
echo -e "  ${GREEN}✓${RESET} Deployed nginx.conf → /etc/nginx/nginx.conf"

# Deploy snippets
mkdir -p /etc/nginx/snippets
cp "$NGINX_DIR/snippets/security-headers.conf" /etc/nginx/snippets/security-headers.conf
cp "$NGINX_DIR/snippets/proxy-params.conf" /etc/nginx/snippets/proxy-params.conf
echo -e "  ${GREEN}✓${RESET} Deployed security-headers.conf → /etc/nginx/snippets/"
echo -e "  ${GREEN}✓${RESET} Deployed proxy-params.conf → /etc/nginx/snippets/"

# Deploy site configs
cp "$NGINX_DIR/sites-available/meridian-pms.conf" /etc/nginx/sites-available/meridian-pms.conf
cp "$NGINX_DIR/sites-available/meridian-pms-ssl.conf" /etc/nginx/sites-available/meridian-pms-ssl.conf
echo -e "  ${GREEN}✓${RESET} Deployed meridian-pms.conf → /etc/nginx/sites-available/"
echo -e "  ${GREEN}✓${RESET} Deployed meridian-pms-ssl.conf → /etc/nginx/sites-available/"

# ═══════════════════════════════════════════════════════════════════════════
# Step 3: Enable site configurations (symlinks)
# ═══════════════════════════════════════════════════════════════════════════
echo ""
echo -e "${BOLD}Step 3: Enabling site configurations${RESET}"
echo "─────────────────────────────────────────"

# Remove default site if it exists
if [ -f /etc/nginx/sites-enabled/default ]; then
    rm -f /etc/nginx/sites-enabled/default
    echo -e "  ${DIM}Removed default site${RESET}"
fi

# Enable HTTP site
if [ ! -L /etc/nginx/sites-enabled/meridian-pms.conf ]; then
    ln -s /etc/nginx/sites-available/meridian-pms.conf /etc/nginx/sites-enabled/meridian-pms.conf
    echo -e "  ${GREEN}✓${RESET} Enabled meridian-pms.conf (HTTP)"
else
    echo -e "  ${GREEN}✓${RESET} meridian-pms.conf already enabled"
fi

# Enable SSL site if requested
if [ "$DO_SSL" = true ] || [ "$DO_SSL_ONLY" = true ]; then
    if [ ! -L /etc/nginx/sites-enabled/meridian-pms-ssl.conf ]; then
        ln -s /etc/nginx/sites-available/meridian-pms-ssl.conf /etc/nginx/sites-enabled/meridian-pms-ssl.conf
        echo -e "  ${GREEN}✓${RESET} Enabled meridian-pms-ssl.conf (HTTPS)"
    else
        echo -e "  ${GREEN}✓${RESET} meridian-pms-ssl.conf already enabled"
    fi

    # When SSL is enabled, disable the HTTP-only config
    # (the SSL config includes its own HTTP→HTTPS redirect block)
    if [ -L /etc/nginx/sites-enabled/meridian-pms.conf ] && [ "$DO_SSL_ONLY" != true ]; then
        rm -f /etc/nginx/sites-enabled/meridian-pms.conf
        echo -e "  ${DIM}Disabled HTTP-only config (SSL config handles redirect)${RESET}"
    fi
else
    echo -e "  ${DIM}SSL not enabled. Use --ssl flag to enable HTTPS.${RESET}"
fi

# ═══════════════════════════════════════════════════════════════════════════
# Step 4: Test nginx configuration
# ═══════════════════════════════════════════════════════════════════════════
echo ""
echo -e "${BOLD}Step 4: Testing nginx configuration${RESET}"
echo "─────────────────────────────────────────"

if nginx -t 2>&1; then
    echo -e "  ${GREEN}✓${RESET} nginx configuration is valid"
else
    echo -e "  ${RED}✗ nginx configuration test FAILED${RESET}"
    echo -e "  ${AMBER}⚠ Fix errors above before reloading nginx${RESET}"
    echo ""
    echo -e "  ${DIM}You can restore the backup with:${RESET}"
    echo -e "  ${DIM}  cp /etc/nginx/nginx.conf.bak.* /etc/nginx/nginx.conf${RESET}"
    exit 1
fi

# ═══════════════════════════════════════════════════════════════════════════
# Step 5: Configure log rotation
# ═══════════════════════════════════════════════════════════════════════════
echo ""
echo -e "${BOLD}Step 5: Configuring log rotation${RESET}"
echo "─────────────────────────────────────────"

cat > /etc/logrotate.d/nginx-meridian << 'EOF'
/var/log/nginx/*.log {
    daily
    missingok
    rotate 30
    compress
    delaycompress
    notifempty
    create 0640 www-data adm
    sharedscripts
    prerotate
        if [ -d /etc/logrotate.d/httpd-prerotate ]; then \
            run-parts /etc/logrotate.d/httpd-prerotate; \
        fi
    endscript
    postrotate
        invoke-rc.d nginx rotate >/dev/null 2>&1 || true
    endscript
}
EOF

echo -e "  ${GREEN}✓${RESET} Log rotation configured (30 days, daily, compressed)"

# ═══════════════════════════════════════════════════════════════════════════
# Step 6: Configure systemd
# ═══════════════════════════════════════════════════════════════════════════
echo ""
echo -e "${BOLD}Step 6: Configuring systemd for nginx${RESET}"
echo "─────────────────────────────────────────"

# Enable nginx to start on boot
systemctl enable nginx 2>/dev/null
echo -e "  ${GREEN}✓${RESET} nginx enabled on boot"

# Create override for hardening
mkdir -p /etc/systemd/system/nginx.service.d
cat > /etc/systemd/system/nginx.service.d/override.conf << 'EOF'
[Service]
# Security hardening
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
NoNewPrivileges=true
ReadWritePaths=/var/log/nginx /var/cache/nginx

# Restart on failure
Restart=on-failure
RestartSec=5s

# Resource limits
LimitNOFILE=65536
EOF

systemctl daemon-reload
echo -e "  ${GREEN}✓${RESET} systemd override configured (hardening + auto-restart)"

# ═══════════════════════════════════════════════════════════════════════════
# Step 7: Start/reload nginx
# ═══════════════════════════════════════════════════════════════════════════
echo ""
echo -e "${BOLD}Step 7: Starting nginx${RESET}"
echo "─────────────────────────────────────────"

if systemctl is-active --quiet nginx 2>/dev/null; then
    systemctl reload nginx
    echo -e "  ${GREEN}✓${RESET} nginx reloaded"
else
    systemctl start nginx
    echo -e "  ${GREEN}✓${RESET} nginx started"
fi

# ═══════════════════════════════════════════════════════════════════════════
# Summary
# ═══════════════════════════════════════════════════════════════════════════
echo ""
echo -e "${BOLD}════════════════════════════════════════════════════════════${RESET}"
echo -e "${GREEN}${BOLD}  ✓ nginx setup complete!${RESET}"
echo -e "${BOLD}════════════════════════════════════════════════════════════${RESET}"
echo ""
echo -e "  ${CYAN}Configuration:${RESET}"
echo "    Main config:   /etc/nginx/nginx.conf"
echo "    HTTP site:     /etc/nginx/sites-available/meridian-pms.conf"
echo "    HTTPS site:    /etc/nginx/sites-available/meridian-pms-ssl.conf"
echo "    Snippets:      /etc/nginx/snippets/"
echo ""
echo -e "  ${CYAN}Useful Commands:${RESET}"
echo "    nginx -t                    # Test configuration"
echo "    systemctl reload nginx      # Reload config"
echo "    systemctl restart nginx     # Restart nginx"
echo "    systemctl status nginx      # Check status"
echo "    tail -f /var/log/nginx/access.log  # Watch access log"
echo ""

if [ "$DO_SSL" != true ] && [ "$DO_SSL_ONLY" != true ]; then
    echo -e "  ${AMBER}Next Steps:${RESET}"
    echo "    1. Set up SSL:  sudo bash $0 --ssl"
    echo "    2. Or use Let's Encrypt:"
    echo "       apt install certbot python3-certbot-nginx"
    echo "       certbot --nginx -d meridianhotel.com -d www.meridianhotel.com"
    echo ""
fi
