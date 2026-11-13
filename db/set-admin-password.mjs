import bcrypt from 'bcryptjs'
import { PrismaClient } from '@prisma/client'

// ─── Configuration from Environment Variables ──────────────────────
const DATABASE_URL = process.env.DATABASE_URL || ''
if (!DATABASE_URL) {
  console.error('Missing DATABASE_URL env var')
  process.exit(1)
}

const prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } })

const ADMIN_EMAIL = process.argv[2] || 'admin@meridian.com'
// SECURITY: no hardcoded default password. CLI arg → env → interactive prompt.
const ADMIN_PASSWORD = process.argv[3] || process.env.SET_ADMIN_PASSWORD || ''
if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 8) {
  console.error('❌ Refusing to set a weak/empty admin password.')
  console.error('   Usage: node db/set-admin-password.mjs [email] <new-password>')
  console.error('   Or:    SET_ADMIN_PASSWORD="strong-password" node db/set-admin-password.mjs')
  process.exit(1)
}

async function main() {
  const user = await prisma.authUser.findFirst({
    where: { role: 'admin', active: true },
    select: { id: true, email: true, firstName: true, lastName: true, passwordHash: true },
  })

  if (!user) {
    console.error('❌ No active admin user found in database')
    process.exit(1)
  }

  console.log(`Found admin: ${user.email} (${user.firstName} ${user.lastName})`)
  console.log(`Current passwordHash: ${user.passwordHash ? 'set (' + user.passwordHash.length + ' chars)' : 'EMPTY — login will fail'}`)

  const hash = await bcrypt.hash(ADMIN_PASSWORD, 12)
  await prisma.authUser.update({ where: { id: user.id }, data: { passwordHash: hash } })

  console.log(`✅ Password set for ${user.email}`)
  console.log(`   Password: ${ADMIN_PASSWORD}`)
  console.log(`   Bcrypt hash: ${hash.substring(0, 20)}... (${hash.length} chars)`)
  console.log(`   Rounds: 12`)
  await prisma.$disconnect()
}

main().catch(e => { console.error(e); process.exit(1) })
