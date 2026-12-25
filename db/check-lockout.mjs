/* Check lockout state + unlock test account */
import { PrismaClient } from '@prisma/client'
import { normalizeProcessEnvDatabaseUrl } from '../scripts/lib/db-url.js'

// Pooler-safe DATABASE_URL (SQLSTATE 26000/22P03 defense — scripts/lib/db-url.js)
normalizeProcessEnvDatabaseUrl()

const db = new PrismaClient()

async function main() {
  const u = await db.authUser.findUnique({ where: { email: 'staff@meridian.com' } })
  console.log('BEFORE unlock:')
  console.log(`  failedLoginAttempts : ${u.failedLoginAttempts}`)
  console.log(`  lockedUntil         : ${u.lockedUntil?.toISOString() ?? 'null'}`)

  await db.authUser.update({
    where: { email: 'staff@meridian.com' },
    data: { failedLoginAttempts: 0, lockedUntil: null },
  })
  console.log('\n✅ staff@meridian.com unlocked (test cleanup)')

  // Show password audit trail for all admins
  const admins = await db.authUser.findMany({
    where: { role: 'admin' },
    select: { email: true, lastPasswordChangedAt: true, lastLoginAt: true, failedLoginAttempts: true, lockedUntil: true },
  })
  console.log('\nADMIN PASSWORD AUDIT TRAIL:')
  for (const a of admins) {
    console.log(`  ${a.email}`)
    console.log(`    lastPasswordChangedAt: ${a.lastPasswordChangedAt?.toISOString() ?? 'never recorded (seeded before this field existed)'}`)
    console.log(`    lastLoginAt          : ${a.lastLoginAt?.toISOString() ?? 'never'}`)
    console.log(`    failedLoginAttempts  : ${a.failedLoginAttempts}, lockedUntil: ${a.lockedUntil?.toISOString() ?? 'null'}`)
  }
}

main().catch(e => { console.error(e); process.exit(1) }).finally(() => db.$disconnect())
