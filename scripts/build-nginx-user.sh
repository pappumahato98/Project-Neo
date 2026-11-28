#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════
# build-nginx-user.sh — Build & install the user-space nginx for the sandbox
#
# Rebuilds the reverse proxy documented in nginx/README.md:
#
#   Client → nginx (:8080) → Next.js (:3000)
#                           → Realtime Service (:3004, Socket.io/WebSocket)
#
# Why user-space: the sandbox has no root (no apt, no /etc/nginx, no :80), so
# nginx is compiled from source into $HOME/.local/nginx, listening on 8080.
# The repo stays the source of truth — this script deploys the committed
# configs (nginx-sandbox.conf, snippets/, sandbox site) into the install.
#
# Usage:
#   bash scripts/build-nginx-user.sh             # build if missing, deploy, test
#   bash scripts/build-nginx-user.sh --force     # rebuild even if binary exists
#   NGINX_VERSION=1.30.8 bash scripts/build-nginx-user.sh
#
# Idempotent: safe to re-run any time (source tarball cached in ~/.cache).
# Recovery after a sandbox reset:  bash scripts/build-nginx-user.sh \
#                                   && bash scripts/nginx-manager.sh start
# ═══════════════════════════════════════════════════════════════════════════
set -euo pipefail

NGINX_VERSION="${NGINX_VERSION:-1.30.8}"          # current stable line
PREFIX="${NGINX_PREFIX:-$HOME/.local/nginx}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
NGINX_DIR="$PROJECT_DIR/nginx"
SRC_CACHE="$HOME/.cache/nginx-src"
TARBALL="$SRC_CACHE/nginx-$NGINX_VERSION.tar.gz"
BUILD_DIR="$SRC_CACHE/nginx-$NGINX_VERSION"
NGINX_BIN="$PREFIX/sbin/nginx"

FORCE=false
[ "${1:-}" = "--force" ] && FORCE=true

GREEN='\033[0;32m'; AMBER='\033[0;33m'; RED='\033[0;31m'; BOLD='\033[1m'; RESET='\033[0m'
ok()   { echo -e "  ${GREEN}✓${RESET} $*"; }
warn() { echo -e "  ${AMBER}⚠${RESET} $*"; }
die()  { echo -e "  ${RED}✗ $*${RESET}"; exit 1; }

echo -e "${BOLD}═══ nginx $NGINX_VERSION — user-space build ═══${RESET}"

# ── 0. Toolchain check ──────────────────────────────────────────────────────
for t in gcc make curl tar; do
  command -v "$t" >/dev/null 2>&1 || die "$t not found — cannot build"
done
[ -f /usr/include/pcre2.h ]   || die "PCRE2 headers missing (libpcre2-dev)"
[ -f /usr/include/zlib.h ]    || die "zlib headers missing (zlib1g-dev)"
[ -f /usr/include/openssl/ssl.h ] || die "OpenSSL headers missing (libssl-dev)"
ok "toolchain present (gcc, make, PCRE2, zlib, OpenSSL)"

# ── 1. Short-circuit: binary already at the right version? ─────────────────
WAS_RUNNING=false
if [ -x "$NGINX_BIN" ]; then
  INSTALLED="$("$NGINX_BIN" -v 2>&1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+')" || INSTALLED=""
  if [ "$INSTALLED" = "$NGINX_VERSION" ] && [ "$FORCE" = false ]; then
    ok "nginx $NGINX_VERSION already installed at $PREFIX (use --force to rebuild)"
  else
    FORCE=true   # wrong version or forced → rebuild below
    [ "$INSTALLED" != "$NGINX_VERSION" ] && [ -n "$INSTALLED" ] && \
      warn "installed version $INSTALLED ≠ requested $NGINX_VERSION — rebuilding"
  fi
else
  FORCE=true
fi

if [ "$FORCE" = true ]; then
  # A running nginx holds the binary ("Text file busy") — stop it first
  if [ -f "$PREFIX/logs/nginx.pid" ] && kill -0 "$(cat "$PREFIX/logs/nginx.pid")" 2>/dev/null; then
    "$NGINX_BIN" -s stop 2>/dev/null || true
    WAS_RUNNING=true
    ok "stopped running nginx for the upgrade"
    sleep 1
  fi

  # ── 2. Fetch source (cached) ─────────────────────────────────────────────
  mkdir -p "$SRC_CACHE"
  if [ -f "$TARBALL" ]; then
    ok "source tarball cached: $TARBALL"
  else
    echo "  downloading nginx-$NGINX_VERSION …"
    curl -fSL --retry 3 -o "$TARBALL" "https://nginx.org/download/nginx-$NGINX_VERSION.tar.gz" \
      || die "download failed — check network access to nginx.org"
    ok "downloaded nginx-$NGINX_VERSION.tar.gz"
  fi

  # ── 3. Configure + compile ───────────────────────────────────────────────
  rm -rf "$BUILD_DIR"
  mkdir -p "$BUILD_DIR"
  tar -xzf "$TARBALL" -C "$SRC_CACHE"
  cd "$BUILD_DIR"

  echo "  configuring (prefix=$PREFIX) …"
  ./configure \
    --prefix="$PREFIX" \
    --with-http_ssl_module \
    --with-http_v2_module \
    --with-http_gzip_static_module \
    --with-http_gunzip_module \
    --with-http_stub_status_module \
    --with-threads \
    > /tmp/nginx-configure.log 2>&1 \
    || { tail -25 /tmp/nginx-configure.log; die "configure failed (log: /tmp/nginx-configure.log)"; }
  ok "configured (SSL, HTTP/2, gzip, stub_status, threads)"

  echo "  compiling ($(nproc) jobs) …"
  make -j"$(nproc)" > /tmp/nginx-make.log 2>&1 \
    || { tail -25 /tmp/nginx-make.log; die "make failed (log: /tmp/nginx-make.log)"; }
  ok "compiled"

  make install > /tmp/nginx-install.log 2>&1 || die "make install failed"
  ok "installed → $PREFIX"
fi

# ── 4. Deploy configs from the repo (source of truth) ──────────────────────
mkdir -p "$PREFIX/conf/snippets" "$PREFIX/conf/sites-enabled"
cp "$NGINX_DIR/nginx-sandbox.conf"                       "$PREFIX/conf/nginx.conf"
cp "$NGINX_DIR"/snippets/*.conf                          "$PREFIX/conf/snippets/"
cp "$NGINX_DIR/sites-available/meridian-pms-sandbox.conf" "$PREFIX/conf/sites-enabled/"
ok "deployed nginx-sandbox.conf + snippets + sandbox site from the repo"

# ── 5. Validate ─────────────────────────────────────────────────────────────
"$NGINX_BIN" -t || die "config test failed"
ok "configuration valid"

# ── 6. Restart if we stopped a running instance ─────────────────────────────
if [ "$WAS_RUNNING" = true ]; then
  "$NGINX_BIN" && ok "nginx restarted"
fi

echo ""
echo -e "${BOLD}Done.${RESET} nginx $("$NGINX_BIN" -v 2>&1 | sed 's/nginx version: //') at $PREFIX"
echo "  Start:    bash scripts/nginx-manager.sh start"
echo "  Status:   bash scripts/nginx-manager.sh status"
echo "  Verify:   curl -s http://localhost:8080/api/health"
