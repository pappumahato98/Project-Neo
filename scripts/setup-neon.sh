#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────
# setup-neon.sh — Automated Neon PostgreSQL setup for Meridian Hotel PMS
#
# This script:
#   1. Checks for the Neon CLI, installs if needed
#   2. Authenticates with Neon (guides user through browser login)
#   3. Creates a Neon project named "meridian-pms"
#   4. Gets the pooled and direct connection strings
#   5. Updates .env file with the connection strings
#   6. Runs prisma db push to create the schema
#   7. Seeds the database with initial data
#   8. Shows connection info
#
# Prerequisites:
#   - Node.js 18+ and npm/bun
#   - A Neon account (free at https://neon.tech)
#
# Usage:
#   bash scripts/setup-neon.sh            # Interactive setup
#   NEON_API_KEY=xxx bash scripts/setup-neon.sh  # Non-interactive
# ──────────────────────────────────────────────────────────────────────

set -euo pipefail

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m' # No Color

PROJECT_NAME="meridian-pms"
ENV_FILE=".env"
REGION="${NEON_REGION:-aws-us-east-2}"

echo -e "${CYAN}"
echo "╔══════════════════════════════════════════════════════════════╗"
echo "║         Meridian Hotel PMS — Neon PostgreSQL Setup           ║"
echo "╚══════════════════════════════════════════════════════════════╝"
echo -e "${NC}"

# ─── Step 1: Check/Install Neon CLI ─────────────────────────────────
echo -e "${BLUE}[1/8] Checking for Neon CLI...${NC}"

if command -v neon &> /dev/null; then
    NEON_VERSION=$(neon --version 2>/dev/null || echo "unknown")
    echo -e "  ${GREEN}✅ Neon CLI found: $NEON_VERSION${NC}"
else
    echo -e "  ${YELLOW}⚠️  Neon CLI not found — installing...${NC}"
    if command -v npm &> /dev/null; then
        npm install -g @neondatabase/neonctl
    elif command -v bun &> /dev/null; then
        bun install -g @neondatabase/neonctl
    else
        echo -e "  ${RED}❌ Neither npm nor bun found. Please install Node.js first.${NC}"
        exit 1
    fi
    echo -e "  ${GREEN}✅ Neon CLI installed${NC}"
fi

# ─── Step 2: Authenticate with Neon ─────────────────────────────────
echo -e "${BLUE}[2/8] Authenticating with Neon...${NC}"

if [ -n "${NEON_API_KEY:-}" ]; then
    echo -e "  ${GREEN}✅ Using NEON_API_KEY from environment${NC}"
    export NEON_API_KEY
else
    # Check if already authenticated
    if neon whoami &> /dev/null; then
        echo -e "  ${GREEN}✅ Already authenticated with Neon${NC}"
    else
        echo -e "  ${YELLOW}📝 Opening browser for Neon authentication...${NC}"
        echo "   Please sign in or create a free account at https://neon.tech"
        neon auth
        echo -e "  ${GREEN}✅ Authenticated with Neon${NC}"
    fi
fi

# ─── Step 3: Create Neon Project ────────────────────────────────────
echo -e "${BLUE}[3/8] Creating Neon project '$PROJECT_NAME'...${NC}"

# Check if project already exists
EXISTING_PROJECT=$(neon projects list --output json 2>/dev/null | grep -c "\"name\":\"$PROJECT_NAME\"" || echo "0")

if [ "$EXISTING_PROJECT" -gt 0 ]; then
    echo -e "  ${YELLOW}⚠️  Project '$PROJECT_NAME' already exists — using existing project${NC}"
    PROJECT_ID=$(neon projects list --output json 2>/dev/null | grep -o "\"id\":\"[^\"]*\"" | head -1 | cut -d'"' -f4)
else
    # Create new project
    CREATE_OUTPUT=$(neon projects create \
        --name "$PROJECT_NAME" \
        --region "$REGION" \
        --branch main \
        --output json 2>&1)

    if echo "$CREATE_OUTPUT" | grep -q "id"; then
        PROJECT_ID=$(echo "$CREATE_OUTPUT" | grep -o '"id":"[^"]*"' | head -1 | cut -d'"' -f4)
        echo -e "  ${GREEN}✅ Project created: $PROJECT_ID${NC}"
    else
        echo -e "  ${RED}❌ Failed to create project${NC}"
        echo "   Output: $CREATE_OUTPUT"
        echo ""
        echo "   You can create a project manually at https://console.neon.tech"
        echo "   Then set DATABASE_URL and DATABASE_DIRECT_URL in your .env file"
        exit 1
    fi
fi

# ─── Step 4: Get Connection Strings ─────────────────────────────────
echo -e "${BLUE}[4/8] Getting connection strings...${NC}"

# Get the default branch and database
if [ -n "${PROJECT_ID:-}" ]; then
    # Get pooled connection string (for runtime)
    POOLED_URL=$(neon connection-string "$PROJECT_ID" --branch-name main --database-name neondb --role-name neondb_owner --pooled 2>/dev/null || echo "")
    
    # Get direct connection string (for migrations)
    DIRECT_URL=$(neon connection-string "$PROJECT_ID" --branch-name main --database-name neondb --role-name neondb_owner 2>/dev/null || echo "")
fi

# Fallback: prompt user if automatic detection failed
if [ -z "${POOLED_URL:-}" ] || [ -z "${DIRECT_URL:-}" ]; then
    echo -e "  ${YELLOW}⚠️  Could not auto-detect connection strings${NC}"
    echo ""
    echo "   Please visit https://console.neon.tech/app/projects/$PROJECT_ID"
    echo "   and copy the connection strings from the Dashboard tab."
    echo ""
    read -rp "   Enter pooled connection URL (postgresql://...pooler.neon.tech...): " POOLED_URL
    read -rp "   Enter direct connection URL (postgresql://...neon.tech...): " DIRECT_URL
fi

if [ -z "${POOLED_URL:-}" ]; then
    echo -e "  ${RED}❌ No pooled connection URL provided. Aborting.${NC}"
    exit 1
fi

if [ -z "${DIRECT_URL:-}" ]; then
    # If no direct URL, use the pooled URL (will work for most operations)
    DIRECT_URL="$POOLED_URL"
    echo -e "  ${YELLOW}⚠️  No direct URL provided — using pooled URL for both${NC}"
fi

echo -e "  ${GREEN}✅ Pooled URL:  ${POOLED_URL//:*@/:***@}${NC}"
echo -e "  ${GREEN}✅ Direct URL:   ${DIRECT_URL//:*@/:***@}${NC}"

# ─── Step 5: Update .env File ────────────────────────────────────────
echo -e "${BLUE}[5/8] Updating .env file...${NC}"

if [ -f "$ENV_FILE" ]; then
    # Backup existing .env
    cp "$ENV_FILE" "${ENV_FILE}.backup.$(date +%Y%m%d%H%M%S)"
    echo -e "  ${GREEN}✅ Backed up existing .env${NC}"
    
    # Update or add DATABASE_URL
    if grep -q "^DATABASE_URL=" "$ENV_FILE"; then
        sed -i "s|^DATABASE_URL=.*|DATABASE_URL=${POOLED_URL}|" "$ENV_FILE"
    else
        echo "DATABASE_URL=${POOLED_URL}" >> "$ENV_FILE"
    fi
    
    # Update or add DATABASE_DIRECT_URL
    if grep -q "^DATABASE_DIRECT_URL=" "$ENV_FILE"; then
        sed -i "s|^DATABASE_DIRECT_URL=.*|DATABASE_DIRECT_URL=${DIRECT_URL}|" "$ENV_FILE"
    else
        echo "DATABASE_DIRECT_URL=${DIRECT_URL}" >> "$ENV_FILE"
    fi
    
    # Update or add NEON_DATABASE_URL
    if grep -q "^NEON_DATABASE_URL=" "$ENV_FILE"; then
        sed -i "s|^NEON_DATABASE_URL=.*|NEON_DATABASE_URL=${POOLED_URL}|" "$ENV_FILE"
    else
        echo "NEON_DATABASE_URL=${POOLED_URL}" >> "$ENV_FILE"
    fi
else
    # Create new .env file
    cat > "$ENV_FILE" << EOF
# ─── Database (Neon PostgreSQL) ─────────────────────────────────────
DATABASE_URL=${POOLED_URL}
DATABASE_DIRECT_URL=${DIRECT_URL}
NEON_DATABASE_URL=${POOLED_URL}

# ─── JWT Secret ──────────────────────────────────────────────────────
JWT_SECRET="$(node -e 'console.log(require(\"crypto\").randomBytes(48).toString(\"hex\"))')"

# ─── Keep-Alive ──────────────────────────────────────────────────────
KEEP_ALIVE=true
EOF
fi

echo -e "  ${GREEN}✅ .env file updated${NC}"

# ─── Step 6: Push Prisma Schema ─────────────────────────────────────
echo -e "${BLUE}[6/8] Pushing Prisma schema to Neon...${NC}"

# Ensure prisma schema uses postgresql provider
# The schema should already be set9 to postgresql after migration
export DATABASE_URL="$POOLED_URL"
export DATABASE_DIRECT_URL="$DIRECT_URL"

# Generate Prisma client
npx prisma generate 2>&1 | tail -3
echo -e "  ${GREEN}✅ Prisma client generated${NC}"

# Push schema to database
if npx prisma db push 2>&1; then
    echo -e "  ${GREEN}✅ Schema pushed to Neon PostgreSQL${NC}"
else
    echo -e "  ${RED}❌ Failed to push schema. Check your connection strings.${NC}"
    exit 1
fi

# ─── Step 7: Seed Database ───────────────────────────────────────────
echo -e "${BLUE}[7/8] Seeding database with initial data...${NC}"

SEED_FORCE=1 node prisma/seed.js 2>&1 | tail -5

echo -e "  ${GREEN}✅ Database seeded${NC}"

# ─── Step 8: Show Connection Info ────────────────────────────────────
echo -e "${BLUE}[8/8] Connection info:${NC}"
echo ""
echo -e "${CYAN}  ╔═══════════════════════════════════════════════════════════════╗${NC}"
echo -e "${CYAN}  ║               🎉 Neon PostgreSQL Setup Complete!              ║${NC}"
echo -e "${CYAN}  ╚═══════════════════════════════════════════════════════════════╝${NC}"
echo ""
echo "  Project:    $PROJECT_NAME"
echo "  Project ID: ${PROJECT_ID:-N/A}"
echo "  Region:     $REGION"
echo ""
echo "  Connection Strings (in .env):"
echo "    DATABASE_URL         = ${POOLED_URL//:*@/:***@}"
echo "    DATABASE_DIRECT_URL  = ${DIRECT_URL//:*@/:***@}"
echo ""
echo "  Next steps:"
echo "    1. Run: bun run dev"
echo "    2. Login: admin@meridian.com / admin123"
echo "    3. Dashboard: https://console.neon.tech/app/projects/$PROJECT_ID"
echo ""
echo "  To migrate data from SQLite:"
echo "    bun run neon:migrate"
echo ""
