import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, requireDb, resolvePropertyId } from '@/lib/db'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { broadcastEvent } from '@/lib/broadcast'
import type { Prisma } from '@prisma/client'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { withModuleResilience } from '@/lib/resilience/guard'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

    const propertyId = await resolvePropertyId(request)

    try {
    const { searchParams } = new URL(request.url)
    const status = searchParams.get('status')

    const cacheKey = `bank-accounts:list:${status || ''}`
    const data = await getOrSet(propertyCacheKey(cacheKey, propertyId), async () => {
      const where: Prisma.BankAccountWhereInput = { propertyId }

      if (status) where.status = status

      const accounts = await db.bankAccount.findMany({
        where,
        include: {
          transactions: {
            orderBy: { date: 'desc' },
            take: 5, // latest 5 transactions per account
          },
        },
        orderBy: { bankName: 'asc' },
      })

      // Compute total balance from all active accounts
      const activeAccounts = accounts.filter((a) => a.status === 'active')
      const totalBalance = activeAccounts.reduce((s, a) => s + a.currentBalance, 0)
      const totalAvailable = activeAccounts.reduce((s, a) => s + a.availableBalance, 0)

      // Reconciliation summary
      const pendingTransactions = await db.bankTransaction.count({
        where: { status: 'pending' },
      })
      const lastReconciliationDate = accounts
        .map((a) => a.lastTransactionDate)
        .filter(Boolean)
        .sort()
        .pop() || null

      return {
        accounts,
        reconciliation: {
          totalBalance: Math.round(totalBalance * 100) / 100,
          totalAvailable: Math.round(totalAvailable * 100) / 100,
          activeCount: activeAccounts.length,
          frozenCount: accounts.filter((a) => a.status === 'frozen').length,
          closedCount: accounts.filter((a) => a.status === 'closed').length,
          pendingTransactions,
          lastReconciliationDate,
        },
      }
    }, 120000)

    return cachedJson(data, request, { tier: 'short' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Bank accounts API GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    // Detect schema-not-yet-synced errors
    if (msg.includes('does not exist') || msg.includes('relation') || msg.includes('column')) {
      return cachedError('Database schema is out of date. A column or table is missing.', 503, msg.substring(0, 300))
    }
    return cachedError('Failed to fetch bank accounts', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

    const propertyId = await resolvePropertyId(request)

    try {
    const body = await request.json()
    const { bankName, accountNumber, accountType, currency, openingBalance, branch, ifscSwiftCode, glAccountId } = body

    if (!bankName || !accountNumber || !accountType || !currency || openingBalance === undefined) {
      return cachedError('Missing required fields: bankName, accountNumber, accountType, currency, openingBalance', 400)
    }

    // On creation: currentBalance = availableBalance = openingBalance
    const account = await withRetry(() =>
      db.bankAccount.create({
      data: {
        propertyId,
          bankName,
          accountNumber,
          accountType,
          currency,
          openingBalance: parseFloat(openingBalance) || 0,
          currentBalance: parseFloat(openingBalance) || 0,
          availableBalance: parseFloat(openingBalance) || 0,
          branch: branch || null,
          ifscSwiftCode: ifscSwiftCode || null,
          glAccountId: glAccountId || null,
          status: 'active',
        },
      }),
    )

    afterMutation('accounting')
    broadcastEvent('bank-account:created', account)
    return NextResponse.json({ account }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Bank accounts API POST error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create bank account', 500, msg.substring(0, 300))
  }
}

export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(request: NextRequest) {
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
  if (auth instanceof NextResponse) return auth

  const dbErr = await requireDb(request)
  if (dbErr) return dbErr

    const propertyId = await resolvePropertyId(request)

    try {
    const body = await request.json()
    const { id, action, ...data } = body

    if (!id) {
      return cachedError('ID is required', 400)
    }

    // Verify account exists
    const existing = await db.bankAccount.findFirst({ where: { id, propertyId } })
    if (!existing) {
      return cachedError('Bank account not found', 404)
    }

    let updateData: Prisma.BankAccountUpdateInput = {}

    if (action === 'freeze') {
      updateData = { status: 'frozen' }
    } else if (action === 'close') {
      updateData = { status: 'closed' }
    } else if (action === 'unfreeze') {
      updateData = { status: 'active' }
    } else {
      // Edit details
      updateData = {
        bankName: data.bankName ?? undefined,
        accountNumber: data.accountNumber ?? undefined,
        accountType: data.accountType ?? undefined,
        currency: data.currency ?? undefined,
        branch: data.branch ?? undefined,
        ifscSwiftCode: data.ifscSwiftCode ?? undefined,
        glAccountId: data.glAccountId ?? undefined,
        currentBalance: data.currentBalance !== undefined ? parseFloat(data.currentBalance) : undefined,
        availableBalance: data.availableBalance !== undefined ? parseFloat(data.availableBalance) : undefined,
      }
    }

    const account = await withRetry(() =>
      db.bankAccount.update({
        where: { id },
        data: updateData,
      }),
    )

    afterMutation('accounting')
    broadcastEvent('bank-account:updated', account)
    return NextResponse.json({ account }, { headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Bank accounts API PATCH error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to update bank account', 500, msg.substring(0, 300))
  }
}
