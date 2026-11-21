import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

// Voucher type to prefix mapping
const VOUCHER_PREFIX: Record<string, string> = {
  Journal: 'JV',
  Payment: 'PV',
  Receipt: 'RV',
  Sales: 'SV',
  Contra: 'CV',
  Purchase: 'PV',
}

// GET /api/accounting/voucher-no?voucherType=Receipt&fiscalYear=2082/83
// Returns the next voucher number like "RV-82/83-01"
export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth

    const propertyId = await resolvePropertyId(req)

    try {
    const { searchParams } = req.nextUrl
    const voucherType = searchParams.get('voucherType') || 'Journal'
    const fiscalYear = searchParams.get('fiscalYear') || '2082/83'

    const prefix = VOUCHER_PREFIX[voucherType] || 'JV'

    // Extract short fiscal year format: "2082/83" → "82/83"
    const fyShort = fiscalYear.replace('20', '')

    // Find existing voucher numbers with this prefix and fiscal year pattern
    const pattern = `${prefix}-${fyShort}-`
    const existingEntries = await db.journalEntry.findMany({
      where: {
        propertyId,
        voucherNo: { startsWith: pattern },
      },
      select: { voucherNo: true },
      orderBy: { createdAt: 'desc' },
    })

    // Find the highest sequential number
    let maxSeq = 0
    for (const entry of existingEntries) {
      if (entry.voucherNo) {
        const parts = entry.voucherNo.split('-')
        const seq = parseInt(parts[parts.length - 1], 10)
        if (!isNaN(seq) && seq > maxSeq) {
          maxSeq = seq
        }
      }
    }

    const nextSeq = maxSeq + 1
    const voucherNo = `${prefix}-${fyShort}-${String(nextSeq).padStart(2, '0')}`

    return cachedJson({ voucherNo, prefix, fiscalYear: fyShort, seq: nextSeq }, req, { tier: 'short' })
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    console.error('Voucher number generation error:', msg)
    return cachedError('Failed to generate voucher number', 500, msg.substring(0, 200))
  }
}
