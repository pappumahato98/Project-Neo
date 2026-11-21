import { NextRequest, NextResponse } from 'next/server'
import { requireAuth, requireRole } from '@/lib/security/auth-helpers'
import { updateIncidentStatus, type IncidentStatus } from '@/lib/resilience/incidents'

/**
 * PATCH /api/system/incidents/[id] — incident lifecycle (admin/gm only).
 *
 *   { status: 'acknowledged' }                     → an admin is on it
 *   { status: 'resolved', note?: 'reason' }         → fixed; lands in history
 *   { status: 'open' }                              → reopen (was a false fix)
 *
 * Resolving also clears the incident from the memory ring so the System
 * Health page reflects it instantly.
 */

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }
const STATUSES: IncidentStatus[] = ['open', 'acknowledged', 'resolved']

export async function PATCH(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const roleErr = await requireRole('admin', 'gm')(request, auth.user)
  if (roleErr) return roleErr

  const { id } = await ctx.params

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400, headers: NO_STORE })
  }

  const status = String(body.status ?? '')
  if (!STATUSES.includes(status as IncidentStatus)) {
    return NextResponse.json(
      { error: `status must be one of: ${STATUSES.join(', ')}` },
      { status: 400, headers: NO_STORE },
    )
  }

  const note = typeof body.note === 'string' ? body.note.slice(0, 500) : undefined
  const by = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email

  const updated = await updateIncidentStatus(id, status as IncidentStatus, by, note)
  if (!updated) {
    return NextResponse.json({ error: 'Incident not found' }, { status: 404, headers: NO_STORE })
  }

  return NextResponse.json({ ok: true, incident: updated }, { headers: NO_STORE })
}
