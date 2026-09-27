#!/bin/bash
# Start PostgreSQL server for Meridian PMS
# Usage: bash scripts/start-pg.sh

PG_DIR="/home/z/pgsql"
export PATH="$PG_DIR/bin:$PATH"
export PGDATA="$PG_DIR/data"

# Check if PostgreSQL is already running
if pg_isready -h localhost -p 5432 2>/dev/null; then
  echo "✅ PostgreSQL is already running on localhost:5432"
  exit 0
fi

# Start PostgreSQL
echo "⏳ Starting PostgreSQL..."
pg_ctl -D "$PG_DIR/data" -l "$PG_DIR/logfile" start

# Wait for it to be ready
for i in $(seq 1 10); do
  if pg_isready -h localhost -p 5432 2>/dev/null; then
    echo "✅ PostgreSQL started successfully on localhost:5432"
    echo "   Database: meridian_pms"
    echo "   User: meridian_app"
    echo "   Connection: postgresql://meridian_app:meridian_app_dev_2024@localhost:5432/meridian_pms?schema=public"
    exit 0
  fi
  sleep 1
done

echo "❌ PostgreSQL failed to start"
exit 1
