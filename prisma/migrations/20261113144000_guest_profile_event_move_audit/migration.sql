-- Migration: CRM Guest/Company Profile fields + Event calendar move-audit
-- Fixes production PostgreSQL error 42703:
--   column Event.lastMoveReason does not exist
--
-- Covers everything added to prisma/schema.prisma since the last migration
-- (20261109000) that was NOT yet regenerated into the runtime
-- self-healing sync (src/instrumentation.ts, src/lib/schema-patches.json):
--   1. Event  — calendar drag-n-drop audit trail (lastMoveReason/At/By)
--   2. Guest  — Guest/Company Profile form fields (title, category,
--               companyName, vatPanNumber, telephone, website)
--   3. GuestCategory — CRM profile categories (Individual, Company, Staff,
--               Bank, Wallet… with the '+' quick-create flow)
--
-- schema-patches.json has ALSO been regenerated (bun run db:schema-patches),
-- so the runtime self-heal now covers these columns as well. This migration
-- exists so `prisma migrate deploy` / manual application also works and for
-- databases where the app boots before the sync runs.
--
-- Idempotent: uses IF NOT EXISTS everywhere (same style as
-- 20261109090000_pos_company_customer_info) — safe to run on databases where
-- the runtime self-healing sync already added the columns, and vice versa.

-- ── Event: calendar drag-n-drop audit trail ──────────────────────────────
-- (user request: moving an event on the banquet calendar records WHO moved
--  it, WHEN, and the operational reason)
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "lastMoveReason" TEXT;
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "lastMovedAt" TIMESTAMP(3);
ALTER TABLE "Event" ADD COLUMN IF NOT EXISTS "lastMovedBy" TEXT;

-- ── Guest: Guest/Company Profile form fields ─────────────────────────────
-- (user request: Mr/Mrs/Miss selector, category selector, company + VAT/PAN,
--  telephone, website — shared by CRM, POS customer info, front desk)
ALTER TABLE "Guest" ADD COLUMN IF NOT EXISTS "title" TEXT;
ALTER TABLE "Guest" ADD COLUMN IF NOT EXISTS "category" TEXT;
ALTER TABLE "Guest" ADD COLUMN IF NOT EXISTS "companyName" TEXT;
ALTER TABLE "Guest" ADD COLUMN IF NOT EXISTS "vatPanNumber" TEXT;
ALTER TABLE "Guest" ADD COLUMN IF NOT EXISTS "telephone" TEXT;
ALTER TABLE "Guest" ADD COLUMN IF NOT EXISTS "website" TEXT;

-- ── GuestCategory: CRM guest/company profile categories ──────────────────
CREATE TABLE IF NOT EXISTS "GuestCategory" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "color" TEXT,
  "propertyId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GuestCategory_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GuestCategory_propertyId_name_key" UNIQUE ("propertyId", "name")
);

CREATE INDEX IF NOT EXISTS "GuestCategory_propertyId_idx" ON "GuestCategory"("propertyId");

ALTER TABLE "GuestCategory" DROP CONSTRAINT IF EXISTS "GuestCategory_propertyId_fkey";
ALTER TABLE "GuestCategory" ADD CONSTRAINT "GuestCategory_propertyId_fkey"
  FOREIGN KEY ("propertyId") REFERENCES "Property"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
