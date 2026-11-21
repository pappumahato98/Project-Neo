import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  // SECURITY FIX (C-4): this endpoint previously had NO authentication —
  // the proxy's Bearer-presence check is defeated by any garbage token
  // ("Bearer x"). It exposes the full security-event log (IPs, user agents,
  // failed logins, privilege-escalation attempts) and the active-user
  // directory (names + emails) — a complete recon/phishing kit. Restricted
  // to admin/gm.
  const auth = await requireAuth(req, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

  try {
    const { searchParams } = req.nextUrl
    const startDate = searchParams.get('startDate')
    const endDate = searchParams.get('endDate')
    const userId = searchParams.get('userId')
    const eventType = searchParams.get('eventType') // security | activity
    const modFilter = searchParams.get('module')
    const level = searchParams.get('level') // for SecurityEvent: info, warning, critical
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10))
    const pageSize = Math.min(100, Math.max(1, parseInt(searchParams.get('pageSize') || '25', 10)))
    const skip = (page - 1) * pageSize

    // Build ActivityLog filters
    const activityWhere: Record<string, unknown> = {}
    if (startDate || endDate) {
      activityWhere.createdAt = {
        ...(startDate ? { gte: new Date(startDate) } : {}),
        ...(endDate ? { lte: new Date(endDate + 'T23:59:59.999Z') } : {}),
      }
    }
    if (userId) activityWhere.userId = userId
    if (modFilter) activityWhere.module = { contains: modFilter }

    // Build SecurityEvent filters
    const securityWhere: Record<string, unknown> = {}
    if (startDate || endDate) {
      securityWhere.createdAt = {
        ...(startDate ? { gte: new Date(startDate) } : {}),
        ...(endDate ? { lte: new Date(endDate + 'T23:59:59.999Z') } : {}),
      }
    }
    if (userId) securityWhere.userId = userId
    if (level) securityWhere.level = level

    // Fetch both types based on filter
    const showActivity = !eventType || eventType === 'activity'
    const showSecurity = !eventType || eventType === 'security'

    interface AuditEntry {
      id: string
      timestamp: string
      source: 'activity' | 'security'
      userId: string | null
      userName: string | null
      action: string
      module: string | null
      details: string | null
      ipAddress: string | null
      level: string | null
      userAgent: string | null
      path: string | null
      method: string | null
    }

    const entries: AuditEntry[] = []

    if (showActivity) {
      const activityLogs = await db.activityLog.findMany({
        where: activityWhere,
        orderBy: { createdAt: 'desc' },
        take: 200,
      })

      for (const log of activityLogs) {
        entries.push({
          id: log.id,
          timestamp: log.createdAt.toISOString(),
          source: 'activity',
          userId: log.userId,
          userName: log.userName,
          action: log.action,
          module: log.module,
          details: log.details,
          ipAddress: log.ipAddress,
          level: null,
          userAgent: null,
          path: null,
          method: null,
        })
      }
    }

    if (showSecurity) {
      const securityEvents = await db.securityEvent.findMany({
        where: securityWhere,
        orderBy: { createdAt: 'desc' },
        take: 200,
      })

      for (const evt of securityEvents) {
        entries.push({
          id: evt.id,
          timestamp: evt.createdAt.toISOString(),
          source: 'security',
          userId: evt.userId,
          userName: null,
          action: evt.type,
          module: null,
          details: evt.details,
          ipAddress: evt.ipAddress,
          level: evt.level,
          userAgent: evt.userAgent,
          path: evt.path,
          method: evt.method,
        })
      }
    }

    // Sort combined entries by timestamp descending
    entries.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())

    // Paginate
    const paged = entries.slice(skip, skip + pageSize)
    const total = entries.length

    // Get unique users for filter dropdown
    const users = await db.authUser.findMany({
      where: { active: true },
      select: { id: true, firstName: true, lastName: true, email: true },
      orderBy: { firstName: 'asc' },
    })

    return NextResponse.json({
      entries: paged,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
      users,
    })
  } catch (error) {
    console.error('[audit-trail] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch audit trail' }, { status: 500 })
  }
}
