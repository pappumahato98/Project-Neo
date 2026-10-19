---
Task ID: 1
Agent: main
Task: Fix 42P01 undefined table error and comprehensive schema sync overhaul

Work Log:
- Analyzed the 42P01 PostgreSQL error: ALTER TABLE ADD COLUMN was being called on tables that don't exist in the deployed Supabase database
- Discovered that the old syncSchema only created 2 tables (WebhookSubscription, WebhookDelivery) - but there are 99 models in the schema
- Found 186 unquoted string defaults in schema-patches.json (e.g., `DEFAULT staff` instead of `DEFAULT 'staff'`) which caused ALTER TABLE to silently fail on PostgreSQL
- Fixed all 186 unquoted defaults in schema-patches.json with proper PG quoting
- Rewrote syncSchema() in instrumentation.ts to:
  1. Check which tables exist via pg_tables (PG) or sqlite_master (SQLite)
  2. For missing tables: dynamically build CREATE TABLE IF NOT EXISTS from schema-patches.json data
  3. For existing tables: add missing columns via ALTER TABLE ADD COLUMN
  4. Include unique constraints from Prisma schema
- Added UNIQUE_CONSTRAINTS mapping for all Prisma @unique and @@unique fields
- Added more propertyId indexes (Reservation, Room, Guest, Folio)
- Verified ActivityLog.propertyId IS a valid scalar field - no code changes needed
- Committed and pushed to GitHub for Render deployment

Stage Summary:
- Fixed: 42P01 error (missing tables now auto-created)
- Fixed: 186 silently-failing ALTER TABLE statements (unquoted PG defaults)
- schema-patches.json: properly quoted PG string defaults
- instrumentation.ts: comprehensive dynamic schema sync for all 99 tables
- Pushed commit 9b8a20a to GitHub main
---
Task ID: 2
Agent: main
Task: Fix 42703 undefined column error in ApiKey table creation

Work Log:
- Error 42703: column "key" named in key does not exist — ApiKey model has keyHash/keyPrefix, not key/propertyId
- Removed invalid unique constraint for ApiKey from UNIQUE_CONSTRAINTS
- Also found and removed 3 other invalid constraints: RoomRestriction.code, Guest.confirmationNo, Channel.reservationId
- Verified all remaining 26 unique constraint entries against actual Prisma schema — all valid
- Fixed multi-word default in schema-patches.json: RoomType.bedConfig "1 King Bed" → "'1 King Bed'"
- Fixed corresponding SQLite defaults for consistency
- Tested SQLite CREATE TABLE generation: 99/99 tables created successfully
- Validated PG SQL structure: 0 issues found
- Committed and pushed to GitHub (429c65f, 3c18bd3)

Stage Summary:
- All 99 tables can now be created dynamically from schema-patches.json
- All PG string defaults are properly quoted
- All unique constraints reference valid columns
- Ready for Render deployment
