import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ['admin'])
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    await db.systemSetting.deleteMany({ where: { propertyId } })
    // The GET endpoint will auto-seed defaults on next call
    return NextResponse.json({ success: true, message: 'All settings reset to defaults' })
  } catch (error) {
    console.error('Settings reset error:', error)
    return NextResponse.json({ error: 'Failed to reset settings' }, { status: 500 })
  }
}
