-- Migration: Cross-module functional relationships
-- Adds FolioTransaction tracking fields and PosOrder relations to Folio/Reservation

-- 1. FolioTransaction: Add journal entry tracking + void flag
ALTER TABLE "FolioTransaction" ADD COLUMN IF NOT EXISTS "journalEntryId" TEXT;
ALTER TABLE "FolioTransaction" ADD COLUMN IF NOT EXISTS "isVoided" BOOLEAN NOT NULL DEFAULT false;

-- 2. PosOrder: Add foreign key relations to Reservation and Folio
-- (reservationId and folioId columns already exist as nullable Strings)
-- Add the foreign key constraints
ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_reservationId_fkey";
ALTER TABLE "PosOrder" DROP CONSTRAINT IF EXISTS "PosOrder_folioId_fkey";

ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_reservationId_fkey"
  FOREIGN KEY ("reservationId") REFERENCES "Reservation"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PosOrder" ADD CONSTRAINT "PosOrder_folioId_fkey"
  FOREIGN KEY ("folioId") REFERENCES "Folio"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- 3. Add indexes for the new FK columns and journalEntryId
CREATE INDEX IF NOT EXISTS "PosOrder_reservationId_idx" ON "PosOrder"("reservationId");
CREATE INDEX IF NOT EXISTS "PosOrder_folioId_idx" ON "PosOrder"("folioId");
CREATE INDEX IF NOT EXISTS "FolioTransaction_journalEntryId_idx" ON "FolioTransaction"("journalEntryId");
