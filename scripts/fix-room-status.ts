/**
 * fix-room-status.ts — one-off data migration for the live SQLite DB.
 *
 * The original seed wrote Room.status = 'dirty', which is NOT a valid room
 * status (valid: vacant_clean, vacant_dirty, occupied, cleaning, inspected,
 * out_of_order, out_of_inventory, on_change). The API reconcile loop and the
 * RoomBoard don't understand 'dirty', which broke room availability linkage.
 *
 * Run: bun scripts/fix-room-status.ts
 * (bun auto-loads .env, so DATABASE_URL points at db/custom.db)
 */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient()

async function main() {
  const dirtyRooms = await db.room.findMany({
    where: { status: 'dirty' },
    select: { id: true, number: true },
  })

  if (dirtyRooms.length === 0) {
    console.log('[fix-room-status] No rooms with legacy status "dirty" — nothing to do.')
    return
  }

  const result = await db.room.updateMany({
    where: { status: 'dirty' },
    data: { status: 'vacant_dirty' },
  })

  console.log(
    `[fix-room-status] Fixed ${result.count} room(s): 'dirty' → 'vacant_dirty' ` +
    `(${dirtyRooms.map((r) => r.number).join(', ')})`,
  )
}

main()
  .catch((err) => {
    console.error('[fix-room-status] FAILED:', err)
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
  })
