import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedError, clearCacheHeaders } from '@/lib/api-response'
import { DEFAULT_CHART_OF_ACCOUNTS, ensureChartOfAccounts } from '@/lib/accounting/chart-of-accounts'
import { withModuleResilience } from '@/lib/resilience/guard'

export const maxDuration = 60

/**
 * POST /api/accounting/setup
 *
 * Initializes accounting tables by seeding the chart of accounts.
 * Idempotent — only creates accounts that are missing for the property.
 * This is a lightweight alternative to the full /api/seed for accounting setup.
 */
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req) // Any authenticated user can initialize accounting
  if (auth instanceof NextResponse) return auth

  const propertyId = await resolvePropertyId(req)

  try {
    const existing = await db.ledgerAccount.count({ where: { propertyId } })
    if (existing > 0) {
      // Property already initialized — top up any missing core accounts
      await ensureChartOfAccounts(propertyId)
      const after = await db.ledgerAccount.count({ where: { propertyId } })
      return NextResponse.json({ message: `Accounting already initialized (${existing} accounts exist${after > existing ? `, ${after - existing} added` : ''})`, count: after }, { headers: clearCacheHeaders() })
    }

    // Seed the full default chart of accounts (shared definition).
    // NOTE: SQLite does not support skipDuplicates — unique-constraint
    // races from concurrent setup calls are handled by the catch below.
    let created: { count: number } = { count: 0 }
    try {
      created = await db.ledgerAccount.createMany({
        data: DEFAULT_CHART_OF_ACCOUNTS.map((a) => ({ ...a, propertyId })),
      })
    } catch (seedErr: unknown) {
      const msg = seedErr instanceof Error ? seedErr.message : String(seedErr)
      if (!msg.includes('Unique constraint') && !msg.includes('UNIQUE')) {
        throw seedErr
      }
    }
    afterMutation('accounting')

    const total = await db.ledgerAccount.count({ where: { propertyId } })

    return NextResponse.json({
      message: `Accounting initialized with ${total} chart of accounts`,
      count: total,
      created: created.count,
    }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    if (msg.includes('relation') && (msg.includes('does not exist') || msg.includes('not found'))) {
      return NextResponse.json({
        error: 'Accounting tables not found in database',
        detail: msg,
        hint: 'Run "npx prisma db push" locally or redeploy to sync the schema.',
      }, { status: 503 })
    }
    console.error('Accounting setup error:', msg)
    return cachedError('Failed to initialize accounting', 500, msg.substring(0, 200))
  }
}
