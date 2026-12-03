import { createClient } from '@supabase/supabase-js'
import { PrismaClient } from '@prisma/client'
import { normalizeRuntimeDbUrl } from '../scripts/lib/db-url.js'

// ─── Configuration from Environment Variables ──────────────────────
// Pooler-safe URL (SQLSTATE 26000 defense — see scripts/lib/db-url.js)
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || ''
const SERVICE_ROLE = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
const DATABASE_URL = normalizeRuntimeDbUrl(process.env.DATABASE_URL || '')

if (!SUPABASE_URL || !SERVICE_ROLE || !DATABASE_URL) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, or DATABASE_URL env vars')
  process.exit(1)
}

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { autoRefreshToken: false, persistSession: false } })
const prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } })

// Get all Supabase Auth users
const { data, error } = await supabase.auth.admin.listUsers({ perPage: 100 })
const supabaseUsers = new Map(data.users.map(u => [u.email, u.id]))

// Get all AuthUser profiles
const profiles = await prisma.authUser.findMany({ select: { id: true, email: true } })

for (const profile of profiles) {
  const supabaseId = supabaseUsers.get(profile.email)
  if (!supabaseId) {
    console.log(`No Supabase user for ${profile.email} - skipping`)
    continue
  }
  if (profile.id === supabaseId) {
    console.log(`Already synced: ${profile.email}`)
    continue
  }
  
  console.log(`Syncing: ${profile.email} (${profile.id} -> ${supabaseId})`)
  
  // Delete activity logs
  const del = await prisma.activityLog.deleteMany({ where: { userId: profile.id } })
  if (del.count > 0) console.log(`  Deleted ${del.count} activity logs`)
  
  // Update profile ID
  try {
    await prisma.authUser.update({ where: { id: profile.id }, data: { id: supabaseId } })
    console.log(`  Updated AuthUser ID`)
  } catch(e) {
    console.error(`  Error: ${e.message.substring(0,100)}`)
  }
}

await prisma.$disconnect()
console.log('\nDone!')
