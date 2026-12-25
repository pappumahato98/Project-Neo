/* Diagnostic: find admin users, verify candidate passwords, report last password change */
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'
import { normalizeProcessEnvDatabaseUrl } from '../scripts/lib/db-url.js'

// Pooler-safe DATABASE_URL (SQLSTATE 26000/22P03 defense — scripts/lib/db-url.js)
normalizeProcessEnvDatabaseUrl()

const db = new PrismaClient()

async function main() {
  const total = await db.authUser.count()
  console.log(`TOTAL authUser rows: ${total}`)

  const admins = await db.authUser.findMany({
    where: { role: { in: ['ADMIN', 'SUPER_ADMIN', 'SUPERUSER'] } },
    select: { id: true, email: true, name: true, role: true, passwordHash: true, createdAt: true, updatedAt: true, lastLoginAt: true }
  })
  console.log(`\nADMIN-ROLE USERS (${admins.length}):`)
  for (const a of admins) {
    console.log('---')
    console.log(`  id         : ${a.id}`)
    console.log(`  email      : ${a.email}`)
    console.log(`  name       : ${a.name}`)
    console.log(`  role       : ${a.role}`)
    console.log(`  createdAt  : ${a.createdAt?.toISOString()}`)
    console.log(`  updatedAt  : ${a.updatedAt?.toISOString()}  <- LAST CHANGE`)
    console.log(`  lastLoginAt: ${a.lastLoginAt?.toISOString() ?? 'never'}`)
    const candidates = ['admin123', 'Admin@123', 'admin', 'password123', 'Admin123!', 'P@ssw0rd', 'superadmin123']
    let matched = null
    for (const c of candidates) {
      if (a.passwordHash && bcrypt.compareSync(c, a.passwordHash)) { matched = c; break }
    }
    console.log(`  password   : ${matched ? `MATCHES "${matched}"` : 'no candidate matched'} (hash prefix: ${a.passwordHash?.slice(0, 12)}...)`)
  }

  // recent user activity — anything updated in last 7 days
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const recent = await db.authUser.findMany({
    where: { OR: [{ updatedAt: { gte: since } }, { createdAt: { gte: since } }] },
    select: { email: true, role: true, createdAt: true, updatedAt: true }
  })
  console.log(`\nUSERS CREATED/UPDATED IN LAST 7 DAYS (${recent.length}):`)
  recent.forEach(u => console.log(`  ${u.email} (${u.role}) created=${u.createdAt?.toISOString()} updated=${u.updatedAt?.toISOString()}`))

  // check for audit-ish models
  const tables = await db.$queryRaw`SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE '%audit%' OR name LIKE '%log%' OR name LIKE '%activity%')`
  console.log(`\nAUDIT-ISH TABLES: ${JSON.stringify(tables)}`)
}

main().catch(e => { console.error('ERROR:', e.message); process.exit(1) }).finally(() => db.$disconnect())
