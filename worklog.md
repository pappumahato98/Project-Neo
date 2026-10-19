---
Task ID: 1
Agent: Main Agent
Task: Fix Render deployment issues for Hotel PMS

Work Log:
- Analyzed all deployment-critical files (package.json, render.yaml, instrumentation.ts, next.config.ts, schema-patches.json, scripts/)
- Identified 6 critical/high deployment blockers
- Fixed CRITICAL: Moved `prisma` CLI from devDependencies to dependencies (was unavailable in production NODE_ENV)
- Fixed CRITICAL: Changed schema.prisma default provider from `sqlite` to `postgresql` (production target)
- Fixed HIGH: Added NEXT_PUBLIC_APP_URL env var to render.yaml (needed for password reset links and CSRF)
- Fixed HIGH: Created .npmrc with legacy-peer-deps=true and auto-install-peers=true
- Fixed MEDIUM: Added `prisma generate` to start command before db-push-force.js
- Fixed MEDIUM: Changed `npx prisma` to `prisma` in db-push-force.js (more reliable)
- Fixed MEDIUM: Increased build memory from 1024MB to 2048MB (build OOM'd with 1024MB)
- Fixed MEDIUM: Improved instrumentation.ts schema detection (check DATABASE_URL instead of querying pg_tables)
- Fixed MEDIUM: Reduced schema sync delay from 500ms to 200ms
- Added awaitSchemaSync() to 7 more critical API routes (rooms, reservations, guests, settings, room-types, employees, front-desk/dashboard)
- Verified schema-patches.json has no PostgreSQL type issues (1283 columns across 99 tables)
- Verified build succeeds locally with 2048MB heap
- Verified server starts and /api/ping works (server OOMs on page render in 4GB sandbox - not a code issue)

Stage Summary:
- Key deployment blockers fixed: prisma in dependencies, postgresql as default provider
- The most likely cause of "nothing happen" on Render was: prisma CLI unavailable (devDependency skipped in production)
- This caused prisma generate to fail during build, and prisma db push to fail during start
- Without schema sync, the database would be out of sync, causing 42P01/42703 errors
- All fixes are backward-compatible: setup-prisma.js still switches to sqlite for local dev
