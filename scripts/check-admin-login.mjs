/* Check admin accounts and verify the test password (schema-safe minimal fields). */
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'
import { normalizeProcessEnvDatabaseUrl } from '../scripts/lib/db-url.js'

normalizeProcessEnvDatabaseUrl()
const db = new PrismaClient()

const users = await db.authUser.findMany({ select: { email: true, role: true, passwordHash: true } })
for (const u of users) {
  const pwOk = u.passwordHash ? bcrypt.compareSync('admin123', u.passwordHash) : false
  console.log(u.email.padEnd(28), (u.role ?? '').padEnd(14), `pw admin123=${pwOk}`)
}
console.log('DB =', (process.env.DATABASE_URL ?? '').slice(0, 70))
await db.$disconnect()
