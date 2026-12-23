/**
 * One-time data heal — legacy seeds inserted each PosFloor TWICE per
 * outlet (same name, different ids), doubling the floor chips and
 * splitting tables between the twins. Keeps the first twin per
 * (outlet, lower-cased name) — re-pointing the twin's tables to the
 * kept floor — then deletes the twin rows.
 */
import { db } from '@/lib/db'

const floors = await db.posFloor.findMany({
  orderBy: [{ outletId: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
  select: { id: true, outletId: true, name: true },
})

const keepByKey = new Map<string, string>()
const remap = new Map<string, string>()
for (const f of floors) {
  const key = `${f.outletId}::${f.name.trim().toLowerCase()}`
  const kept = keepByKey.get(key)
  if (!kept) keepByKey.set(key, f.id)
  else remap.set(f.id, kept)
}

console.log(`floors: ${floors.length}, duplicate twins: ${remap.size}`)
if (remap.size === 0) { console.log('nothing to do'); process.exit(0) }

for (const [twinId, keptId] of remap) {
  const moved = await db.posTable.updateMany({ where: { floorId: twinId }, data: { floorId: keptId } })
  await db.posFloor.delete({ where: { id: twinId } })
  console.log(`merged ${twinId.slice(-6)} → ${keptId.slice(-6)} (moved ${moved.count} tables)`)
}

const after = await db.posFloor.findMany({ select: { id: true, name: true, outletId: true } })
console.log(`floors after heal: ${after.length}`)
process.exit(0)
