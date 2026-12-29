-- Migration: POS terminal Customer Info / table features
-- Adds PosCompany (bill-to companies) + PosOrder extended customer fields
-- + PosTable.features introduced by the three-column POS terminal
-- (feat bfe7b5f: Table/Customer Info tabs, table merge & features,
--  Guest CRM link, bill-to companies).
--
-- Idempotent: uses IF NOT EXISTS everywhere so it is safe to run on databases
-- where the runtime self-healing sync (src/instrumentation.ts, schema-patches.json)
-- already created the table/columns — and vice versa.
--
-- Fixes production errors:
--   42P01 relation "public.PosCompany" does not exist
--   42703 column PosOrder.customerAddress does not exist
--   42703 column PosTable.features does not exist

-- ── PosOrder: extended customer info (Customer Info tab) ──
ALTER TABLE "PosOrder" ADD COLUMN IF NOT EXISTS "customerAddress" TEXT;
ALTER TABLE "PosOrder" ADD COLUMN IF NOT EXISTS "customerPanVat" TEXT;
ALTER TABLE "PosOrder" ADD COLUMN IF NOT EXISTS "companyId" TEXT;
ALTER TABLE "PosOrder" ADD COLUMN IF NOT EXISTS "crmGuestId" TEXT;

-- ── PosTable: features (Table Feature chips: Window, VIP, Outdoor, Booth…) ──
ALTER TABLE "PosTable" ADD COLUMN IF NOT EXISTS "features" TEXT;

-- ── PosCompany: bill-to companies (dropdown + inline '+' create) ──
CREATE TABLE IF NOT EXISTS "PosCompany" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "address" TEXT,
  "panVatNo" TEXT,
  "phone" TEXT,
  "contactPerson" TEXT,
  "active" BOOLEAN DEFAULT TRUE,
  "createdAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
  "propertyId" TEXT NOT NULL DEFAULT 'prop-001',
  CONSTRAINT "PosCompany_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PosCompany_propertyId_name_key" UNIQUE ("propertyId", "name")
);

-- ── Indexes (match schema @@index declarations) ──
CREATE INDEX IF NOT EXISTS "PosCompany_propertyId_idx" ON "PosCompany"("propertyId");
CREATE INDEX IF NOT EXISTS "PosOrder_companyId_idx" ON "PosOrder"("companyId");

-- ── Foreign keys (DROP IF EXISTS first: safe alongside the runtime self-heal) ──
ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_companyId_fkey";
ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "PosCompany"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PosCompany" DROP CONSTRAINT IF EXISTS "PosCompany_propertyId_fkey";
ALTER TABLE "PosCompany" ADD CONSTRAINT "PosCompany_propertyId_fkey"
  FOREIGN KEY ("propertyId") REFERENCES "Property"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
