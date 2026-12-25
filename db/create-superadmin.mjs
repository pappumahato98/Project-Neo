/* Create dedicated SUPER ADMIN account with strong password.
 *
 * SECURITY: the password is NEVER hardcoded. It is read from the
 * SUPERADMIN_PASSWORD environment variable (or prompted for interactively
 * when stdin is a TTY). A missing/weak password aborts the script.
 * Store the generated password in your secret manager — see
 * docs/SECRETS_MANAGEMENT.md for the rotation runbook.
 */
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'
import { randomBytes } from 'crypto'
import { isatty } from 'tty'
import { createInterface } from 'readline'
import { normalizeProcessEnvDatabaseUrl } from '../scripts/lib/db-url.js'

// Pooler-safe DATABASE_URL (SQLSTATE 26000/22P03 defense — scripts/lib/db-url.js)
normalizeProcessEnvDatabaseUrl()

const db = new PrismaClient()

const SUPER_ADMIN_EMAIL = process.env.SUPERADMIN_EMAIL || 'superadmin@meridian.com'

function isWeak(pw) {
  return !pw || pw.length < 12 || /^(Neo@Super|Admin@|admin123|password)/i.test(pw)
}

async function readPassword() {
  if (process.env.SUPERADMIN_PASSWORD) return process.env.SUPERADMIN_PASSWORD
  if (!isatty(0)) {
    // Non-interactive: generate a strong one-time password and print it ONCE.
    return null // signal "generate"
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const ask = (q) => new Promise((res) => rl.question(q, res))
  const pw = await ask('New super-admin password (≥12 chars, or blank to auto-generate): ')
  rl.close()
  return pw.trim() || null
}

async function main() {
  let password = await readPassword()
  let generated = false
  if (!password) {
    password = randomBytes(18).toString('base64url')
    generated = true
  }
  if (isWeak(password)) {
    console.error('❌ Refusing weak/known-compromised password. Set SUPERADMIN_PASSWORD to a ≥12-char random value.')
    process.exit(1)
  }

  const hash = await bcrypt.hash(password, 12)

  const existing = await db.authUser.findUnique({ where: { email: SUPER_ADMIN_EMAIL } })
  if (existing) {
    await db.authUser.update({
      where: { email: SUPER_ADMIN_EMAIL },
      data: { passwordHash: hash, active: true, role: 'admin', failedLoginAttempts: 0, lockedUntil: null, lastPasswordChangedAt: new Date() }
    })
    console.log('🔄 Super admin updated')
  } else {
    await db.authUser.create({
      data: {
        email: SUPER_ADMIN_EMAIL,
        passwordHash: hash,
        lastPasswordChangedAt: new Date(),
        firstName: 'Super',
        lastName: 'Administrator',
        role: 'admin',
        department: 'Management',
        position: 'System Owner',
        active: true,
      }
    })
    console.log('✅ Super admin created')
  }

  const u = await db.authUser.findUnique({ where: { email: SUPER_ADMIN_EMAIL } })
  console.log(`   email    : ${u.email}`)
  console.log(`   role     : ${u.role}`)
  console.log(`   verified : ${bcrypt.compareSync(password, u.passwordHash)}`)
  if (generated) {
    console.log('\n   ⚠️  ONE-TIME PASSWORD (store in your secret manager NOW, will not be shown again):')
    console.log(`   ${password}\n`)
  }
}

main().catch(e => { console.error(e); process.exit(1) }).finally(() => db.$disconnect())
