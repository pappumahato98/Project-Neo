/* Create dedicated SUPER ADMIN account with strong password */
import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

const db = new PrismaClient()

const SUPER_ADMIN = {
  email: 'superadmin@meridian.com',
  password: 'Neo@Super2025!',
  firstName: 'Super',
  lastName: 'Administrator',
  role: 'admin',
  department: 'Management',
  position: 'System Owner',
}

async function main() {
  const hash = await bcrypt.hash(SUPER_ADMIN.password, 12)

  const existing = await db.authUser.findUnique({ where: { email: SUPER_ADMIN.email } })
  if (existing) {
    await db.authUser.update({
      where: { email: SUPER_ADMIN.email },
      data: { passwordHash: hash, active: true, role: 'admin', failedLoginAttempts: 0, lockedUntil: null, lastPasswordChangedAt: new Date() }
    })
    console.log('🔄 Super admin updated')
  } else {
    await db.authUser.create({
      data: {
        email: SUPER_ADMIN.email,
        passwordHash: hash,
        lastPasswordChangedAt: new Date(),
        firstName: SUPER_ADMIN.firstName,
        lastName: SUPER_ADMIN.lastName,
        role: SUPER_ADMIN.role,
        department: SUPER_ADMIN.department,
        position: SUPER_ADMIN.position,
        active: true,
      }
    })
    console.log('✅ Super admin created')
  }

  const u = await db.authUser.findUnique({ where: { email: SUPER_ADMIN.email } })
  console.log(`   email    : ${u.email}`)
  console.log(`   role     : ${u.role}`)
  console.log(`   verified : ${bcrypt.compareSync(SUPER_ADMIN.password, u.passwordHash)}`)
}

main().catch(e => { console.error(e); process.exit(1) }).finally(() => db.$disconnect())
