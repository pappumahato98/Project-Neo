/* Repair dev DB SystemSetting drift:
 *  - the table carries a stale GLOBAL unique index on `key` while the Prisma
 *    schema defines @@unique([key, propertyId]) → seedDefaults 500s with
 *    "Unique constraint failed on the fields: (`key`)" for any new property.
 *  - all rows are pinned to the dead `prop-001` test property.
 * Drops the stale index, recreates the composite one, re-points rows. */
import { PrismaClient } from '@prisma/client'

process.env.DATABASE_URL = 'file:/home/z/my-project/db/custom.db'
const p = new PrismaClient()

const idx = await p.$queryRawUnsafe(
  "SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='SystemSetting'",
)
console.log('before:', idx.map((i) => i.name).join(', '))

await p.$executeRawUnsafe('DROP INDEX IF EXISTS "SystemSetting_key_key"')
await p.$executeRawUnsafe(
  'CREATE UNIQUE INDEX IF NOT EXISTS "SystemSetting_key_propertyId_key" ON "SystemSetting"("key", "propertyId")',
)

const prop = await p.property.findFirst({ select: { id: true } })
const moved = await p.systemSetting.updateMany({
  where: { propertyId: 'prop-001' },
  data: { propertyId: prop.id },
})
console.log('re-pointed settings rows:', moved.count)

const after = await p.$queryRawUnsafe(
  "SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='SystemSetting'",
)
console.log('after:', after.map((i) => i.name).join(', '))
await p.$disconnect()
