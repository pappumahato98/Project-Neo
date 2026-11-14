#!/usr/bin/env bash
# Local secret scan — same detection spirit as the CI gitleaks job.
# Usage: bash scripts/security-scan.sh [--deep]
#   default: scans working tree for credential patterns
#   --deep : also scans .next build output & git-tracked files
set -euo pipefail
cd "$(dirname "$0")/.."

PATTERNS='(
  AKIA[0-9A-Z]{16}|
  gh[pousr]_[A-Za-z0-9]{20,}|
  sk-[A-Za-z0-9]{20,}|
  xox[baprs]-[A-Za-z0-9-]{10,}|
  -----BEGIN[[:space:]][A-Z ]*PRIVATE KEY-----|
  postgres(ql)?://[A-Za-z0-9_]+:[^@[:space:]"'"'"']+@|
  mysql://[A-Za-z0-9_]+:[^@[:space:]"'"'"']+@|
  mongodb(\+srv)?://[A-Za-z0-9_]+:[^@[:space:]"'"'"']+@|
  redis(s)?://[^@[:space:]"'"'"']+:[^@[:space:]"'"'"']+@|
  DATABASE_URL=["'"'"']?postgres[^"'"'"'[:space:]]*:[^@]*@
)'

FOUND=0
scan() {
  local target="$1" label="$2"
  while IFS= read -r line; do
    echo "  [!] $label: $line"
    FOUND=1
  done < <(grep -rEn "$PATTERNS" "$target" \
    --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' \
    --include='*.json' --include='*.yml' --include='*.yaml' --include='*.sh' \
    --include='*.sql' --include='*.env*' \
    --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=.git 2>/dev/null || true)
}

echo "── Secret scan: working tree"
scan src scripts db prisma mini-services .github 2>/dev/null || true
scan . --max-count=50 2>/dev/null || true

if [ "${1:-}" = "--deep" ] && [ -d .next ]; then
  echo "── Secret scan: build output (.next/static — client bundles)"
  scan .next/static 2>/dev/null || true
fi

# ─── API route auth guard (every /api/** route must authenticate) ──────
echo "── API route auth guard"
if ! bun scripts/check-api-auth.ts; then
  echo ""
  echo "❌ Route auth guard failed — see offenders above."
  exit 1
fi

if [ "$FOUND" -eq 1 ]; then
  echo ""
  echo "❌ Potential secrets detected — review the lines above."
  echo "   If these are false positives, refactor the pattern; NEVER commit real credentials."
  exit 1
fi
echo "✅ No credential patterns detected."
