-- Migration: NeoPOS order fields (Task ID 9)
-- Adds PosOrder.orderType + PosOrder.guestName introduced by the NeoPOS rebuild.
--
-- Idempotent: uses ADD COLUMN IF NOT EXISTS so it is safe to run on databases
-- where the runtime self-healing sync (src/instrumentation.ts, schema-patches.json)
-- already added the columns.
--
-- Fixes production error: 42703 "column PosOrder.orderType does not exist"

ALTER TABLE "PosOrder" ADD COLUMN IF NOT EXISTS "orderType" TEXT DEFAULT 'dine_in';
ALTER TABLE "PosOrder" ADD COLUMN IF NOT EXISTS "guestName" TEXT;

-- Backfill: historical orders created before the column existed are dine-in
-- or room-service depending on their reservation link.
UPDATE "PosOrder"
SET "orderType" = CASE
  WHEN "reservationId" IS NOT NULL THEN 'room_service'
  ELSE 'dine_in'
END
WHERE "orderType" IS NULL OR "orderType" = '';
