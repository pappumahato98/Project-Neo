import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, requireDb, resolvePropertyId } from '@/lib/db'
import { afterMutation } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import { requireAuth } from '@/lib/security/auth-helpers'
import { postAssetImpairment } from '@/lib/accounting/auto-post'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

/**
 * Working-condition management for a fixed asset.
 *
 *   GET  /api/fixed-assets/[id]/condition        → condition history (audit trail)
 *   POST /api/fixed-assets/[id]/condition        → change condition (with optional impairment)
 *
 * Canonical condition values: excellent | good | fair | poor | damaged | under_repair
 * Every change is recorded in AssetConditionLog (who/when/why/valuation impact).
 * An impairment (valuation write-down) optionally posts a balanced journal to
 * the GL: DR 5510 Impairment Loss / CR 1600 Accumulated Depreciation.
 */

const VALID_CONDITIONS = ['excellent', 'good', 'fair', 'poor', 'damaged', 'under_repair'] as const
type Condition = (typeof VALID_CONDITIONS)[number]

/** Conditions considered "not fully working" — impairment allowed/encouraged. */
const IMPAIRMENT_CONDITIONS: readonly string[] = ['poor', 'damaged', 'under_repair']

function normalizeCondition(raw: unknown): Condition | null {
  if (typeof raw !== 'string') return null
  const c = raw.trim().toLowerCase()
  return (VALID_CONDITIONS as readonly string[]).includes(c) ? (c as Condition) : null
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

  const propertyId = await resolvePropertyId(request)

  try {
    const { id } = await params

    const asset = await db.fixedAsset.findFirst({ where: { id, propertyId } })
    if (!asset) return cachedError('Fixed asset not found', 404)

    const logs = await db.assetConditionLog.findMany({
      where: { assetId: id },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })

    return cachedJson({
      assetId: id,
      assetName: asset.name,
      condition: asset.condition || 'good',
      conditionNotes: asset.conditionNotes,
      lastConditionCheck: asset.lastConditionCheck?.toISOString() ?? null,
      logs: logs.map((l) => ({
        id: l.id,
        fromCondition: l.fromCondition,
        toCondition: l.toCondition,
        reason: l.reason,
        notes: l.notes,
        valuationImpact: l.valuationImpact,
        bookValueBefore: l.bookValueBefore,
        bookValueAfter: l.bookValueAfter,
        journalEntryId: l.journalEntryId,
        changedBy: l.changedByName || l.changedBy,
        createdAt: l.createdAt.toISOString(),
      })),
    }, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Asset condition GET error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch condition history', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

  const propertyId = await resolvePropertyId(request)
  const changedBy = auth.user.id
  const changedByName = `${auth.user.firstName} ${auth.user.lastName}`.trim() || auth.user.email

  try {
    const { id } = await params
    const body = await request.json()
    const { toCondition, reason, notes, impairmentAmount, postToLedger } = body as {
      toCondition?: string
      reason?: string
      notes?: string
      impairmentAmount?: number | string
      postToLedger?: boolean
    }

    // ── Validation ────────────────────────────────────────────
    const next = normalizeCondition(toCondition)
    if (!next) {
      return cachedError(`Invalid condition. Must be one of: ${VALID_CONDITIONS.join(', ')}`, 400)
    }

    const asset = await db.fixedAsset.findFirst({ where: { id, propertyId } })
    if (!asset) return cachedError('Fixed asset not found', 404)

    const from = normalizeCondition(asset.condition) ?? 'good'
    if (from === next) {
      return cachedError(`Asset is already in '${next}' condition`, 400)
    }

    if (asset.status?.toLowerCase() === 'disposed') {
      return cachedError('Cannot change the condition of a disposed asset', 400)
    }

    if (!reason || typeof reason !== 'string' || !reason.trim()) {
      return cachedError('A reason is required for every condition change', 400)
    }

    // ── Impairment validation ─────────────────────────────────
    let impairment = 0
    if (impairmentAmount !== undefined && impairmentAmount !== null && impairmentAmount !== '') {
      impairment = Math.round((parseFloat(String(impairmentAmount)) || 0) * 100) / 100
      if (impairment < 0) {
        return cachedError('Impairment amount cannot be negative', 400)
      }
      if (impairment > 0 && !IMPAIRMENT_CONDITIONS.includes(next)) {
        return cachedError(
          `Impairment write-downs are only allowed when the condition is one of: ${IMPAIRMENT_CONDITIONS.join(', ')}`,
          400,
        )
      }
      if (impairment > asset.bookValue) {
        return cachedError(
          `Impairment (NPR ${impairment.toFixed(2)}) cannot exceed the asset book value (NPR ${asset.bookValue.toFixed(2)})`,
          400,
        )
      }
    }

    const bookValueBefore = Math.round(asset.bookValue * 100) / 100
    const bookValueAfter = Math.round((asset.bookValue - impairment) * 100) / 100

    // ── Persist: log + asset update ───────────────────────────
    const log = await db.assetConditionLog.create({
      data: {
        assetId: id,
        propertyId,
        fromCondition: from,
        toCondition: next,
        reason: reason.trim().substring(0, 500),
        notes: notes ? String(notes).trim().substring(0, 2000) : null,
        valuationImpact: impairment,
        bookValueBefore,
        bookValueAfter,
        changedBy,
        changedByName,
      },
    })

    const updatedAsset = await withRetry(() =>
      db.fixedAsset.update({
        where: { id },
        data: {
          condition: next,
          conditionNotes: notes ? String(notes).trim().substring(0, 2000) : asset.conditionNotes,
          lastConditionCheck: new Date(),
          ...(impairment > 0
            ? { bookValue: bookValueAfter, netBookValue: bookValueAfter }
            : {}),
        },
      }),
    )

    afterMutation('maintenance')

    // ── Optional GL posting (impairment journal) ─────────────
    let journal: { posted: boolean; entryId?: string; reason?: string } | null = null
    if (impairment > 0 && postToLedger !== false) {
      journal = await postAssetImpairment({
        logId: log.id,
        assetId: id,
        assetName: asset.name,
        fromCondition: from,
        toCondition: next,
        impairmentAmount: impairment,
        postedBy: changedByName,
        propertyId,
      })
      if (journal.posted && journal.entryId) {
        // Link the journal back onto the audit log row
        await db.assetConditionLog
          .update({ where: { id: log.id }, data: { journalEntryId: journal.entryId } })
          .catch(() => undefined) // non-fatal — the log row already exists
      }
      afterMutation('accounting')
    }

    broadcastEvent('fixed-asset:condition_changed', {
      assetId: id,
      assetName: asset.name,
      fromCondition: from,
      toCondition: next,
      impairment,
      journalPosted: journal?.posted ?? false,
      changedBy: changedByName,
    })

    return NextResponse.json(
      {
        asset: updatedAsset,
        log: {
          ...log,
          journalEntryId: journal?.entryId ?? log.journalEntryId,
        },
        journal,
      },
      { status: 201, headers: clearCacheHeaders() },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Asset condition POST error:', error)
    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update asset condition', 500, msg.substring(0, 300))
  }
}
