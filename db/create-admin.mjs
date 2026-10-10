import { createClient } from '@supabase/supabase-js'

// ─── Configuration from Environment Variables ──────────────────────
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
const SERVICE_ROLE = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const DATABASE_URL = process.env.DATABASE_URL || ''

if (!SUPABASE_URL || !SERVICE_ROLE) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY env vars')
  process.exit(1)
}

if (!DATABASE_URL) {
  console.error('Missing DATABASE_URL env var')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE, {
  auth: { autoRefreshToken: false, persistSession: false }
})

// Find the admin AuthUser record in the database
const { PrismaClient } = await import('@prisma/client')
const prisma = new PrismaClient({
  datasources: { db: { url: DATABASE_URL } }
})

const adminProfile = await prisma.authUser.findFirst({
  where: { role: 'admin', active: true },
  select: { id: true, email: true, firstName: true, lastName: true }
})

if (!adminProfile) {
  console.error('No admin profile found in database!')
  process.exit(1)
}

console.log('Found admin profile:', adminProfile)

// Create Supabase Auth user with same ID
const { data, error } = await supabase.auth.admin.createUser({
  id: adminProfile.id,
  email: adminProfile.email,
  password: 'Admin@123',
  email_confirm: true,
  user_metadata: {
    first_name: adminProfile.firstName,
    last_name: adminProfile.lastName,
  }
})

if (error) {
  console.error('Error creating user:', error.message)
  // Try updating existing user instead
  const { data: updateData, error: updateError } = await supabase.auth.admin.updateUserById(
    adminProfile.id,
    { password: 'Admin@123', email_confirm: true }
  )
  if (updateError) {
    console.error('Error updating user:', updateError.message)
  } else {
    console.log('Updated existing user:', updateData.user.email)
  }
} else {
  console.log('Created Supabase Auth user:', data.user.email, data.user.id)
}

await prisma.$disconnect()
