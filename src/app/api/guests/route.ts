import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { healAndRetry } from '@/lib/schema-heal'
import type { Prisma } from '@prisma/client'
import { getOrSet, afterMutation, propertyCacheKey } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedJson, cachedError, clearCacheHeaders } from '@/lib/api-response'
import { normalizePhone } from '@/lib/validation'
import { withModuleResilience } from '@/lib/resilience/guard'
import { findGuestDuplicate, guestLabel } from '@/lib/dedupe'

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const { searchParams } = new URL(request.url)
    const search = searchParams.get('search')
    const vipLevel = searchParams.get('vipLevel')

    // ── Property isolation: scope ALL queries to the active property ──
    const propertyId = await resolvePropertyId(request)

    const where: Prisma.GuestWhereInput = { propertyId }

    if (search) {
      // Multi-token search: EVERY token must appear in at least one field
      // (AND-of-ORs). This makes full-name queries like "John Smith" match
      // across firstName + lastName — a plain OR-contains on the raw string
      // returned 0 results because no single field holds the full name
      // (user report: Guest Ledger search "not found" for existing guests).
      const tokens = search.split(/\s+/).filter(Boolean)
      where.AND = tokens.map((t) => ({
        OR: [
          { firstName: { contains: t } },
          { lastName: { contains: t } },
          { email: { contains: t } },
          { phone: { contains: t } },
          { telephone: { contains: t } },
          { nationality: { contains: t } },
          // Guest/Company Profile search (user request: company, VAT/PAN)
          { companyName: { contains: t } },
          { vatPanNumber: { contains: t } },
          // room number search — the ledger picker promises "or room no."
          { reservations: { some: { room: { number: { contains: t } } } } },
        ],
      }))
    }

    if (vipLevel) {
      where.vipLevel = vipLevel
    }

    const cacheKey = propertyCacheKey(`guests:list:${search || ''}:${vipLevel || ''}`, propertyId)
    // Request-time schema healing: if the startup self-heal failed (e.g. a
    // cold wake where the DB wasn't reachable yet), the first query fails
    // with 42703 "column does not exist" — heal the Guest columns on
    // demand and retry once instead of 500-ing until the next restart.
    let result = await healAndRetry(() => getOrSet(cacheKey, async () => {
      const guests = await withRetry(() => db.guest.findMany({
        where,
        select: {
          id: true, firstName: true, lastName: true, email: true, phone: true,
          vipLevel: true, nationality: true, address: true, city: true, country: true,
          createdAt: true, updatedAt: true,
          // Guest/Company Profile fields (user request: full profile form)
          title: true, category: true, companyName: true, vatPanNumber: true,
          telephone: true, website: true,
          // loyalty + lifetime stats — the Guest/Company Profile sheet renders
          // all of these; leaving them out of the select previously produced
          // undefined → "Invalid time value" / VipBadge crashes (user report)
          loyaltyPoints: true, loyaltyTier: true, preferences: true,
          totalStays: true, totalRevenue: true, lastStayAt: true,
          idType: true, idNumber: true, gender: true, dateOfBirth: true, notes: true,
          // reservations power BOTH the Guest Ledger picker's room/company
          // line AND the POS Room Service in-house guest list — the select
          // used to be search-only, which left RoomServiceView with
          // g.reservations === undefined → zero in-house rooms (user report)
          reservations: {
            select: {
              id: true,
              confirmationNo: true,
              company: true,
              status: true,
              checkIn: true,
              checkOut: true,
              room: { select: { number: true } },
            },
            take: 5,
            orderBy: { checkIn: 'desc' } as Prisma.ReservationOrderByWithRelationInput,
          },
        },
        // Limit results when searching to prevent flooding with single-char queries
        ...(search ? { take: 20 } : { take: 100 }),
        orderBy: { createdAt: 'desc' },
      }))
      return { guests, total: guests.length }
    }, 60000), ['Guest'])

    // ── Digit-normalized phone pass (POS CRM lookup, user request): typing
    // 6+ digits must match the CRM database. Stored phones keep their
    // formatting ("+91-98765-43210"), so a raw SQL contains misses — strip
    // non-digits on both sides in JS and merge the matches into the SQL
    // result set (dedup by id, newest first, same 20-cap as the SQL search).
    const digitQuery = (search ?? '').trim()
    if (/^\d{4,}$/.test(digitQuery)) {
      const cachedAll = await getOrSet(
        propertyCacheKey('guests:all-for-phone-search', propertyId),
        async () => db.guest.findMany({
          where: { propertyId },
          select: { id: true, phone: true, telephone: true },
          take: 2000,
          orderBy: { createdAt: 'desc' },
        }),
        60000,
      )
      const hitIds = new Set(
        (cachedAll ?? [])
          .filter((g) =>
            normalizePhone(g.phone ?? '').includes(digitQuery)
            || normalizePhone(g.telephone ?? '').includes(digitQuery))
          .map((g) => g.id),
      )
      if (hitIds.size > 0) {
        const merged = [...(result.guests as Record<string, unknown>[])]
        const seen = new Set(merged.map((g) => g.id))
        for (const id of hitIds) {
          if (seen.has(id)) continue
          const g = await withRetry(() => db.guest.findUnique({
            where: { id },
            include: {
              reservations: {
                select: {
                  id: true, confirmationNo: true, company: true, status: true,
                  checkIn: true, checkOut: true,
                  room: { select: { number: true } },
                },
                take: 5,
                orderBy: { checkIn: 'desc' } as Prisma.ReservationOrderByWithRelationInput,
              },
            },
          }))
          if (g) { merged.push(g as unknown as Record<string, unknown>); seen.add(id) }
        }
        result = { guests: merged, total: merged.length } as typeof result
      }
    }

    return cachedJson(result, request, { tier: 'medium' })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Guests API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch guest profiles', 500, msg.substring(0, 300))
  }
}

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Wait for schema sync before querying (prevents cold-start 42P01/42703 errors)
  await awaitSchemaSync()
  try {
    const body = await request.json()
    const {
      firstName, lastName, email, phone, nationality,
      idType, idNumber, dateOfBirth, gender, address, city, country,
      vipLevel,
      // Guest/Company Profile form fields (user request)
      title, category, companyName, vatPanNumber, telephone, website,
    } = body

    // Single-word names are legitimate (e.g. “Sita”) — lastName may be
    // empty; only firstName is mandatory.
    if (!firstName) {
      return cachedError('First name is required', 400)
    }
    const lastNameSafe = lastName || ''

    // ── Property isolation: scope to the active property ──
    const propertyId = await resolvePropertyId(request)

    // ── Duplicate CRM profile block (user request): a profile is a
    //    duplicate when the full name matches AND the same phone
    //    no/mobile OR the same VAT/PAN is already on file (or the new
    //    profile carries neither, so nothing distinguishes it). ──
    const dupScan = await healAndRetry(() => withRetry(() =>
      db.guest.findMany({
        where: { propertyId },
        select: { id: true, firstName: true, lastName: true, phone: true, telephone: true, vatPanNumber: true },
        take: 5000,
        orderBy: { createdAt: 'desc' },
      })), ['Guest'])
    const clash = findGuestDuplicate(dupScan, {
      firstName,
      lastName: lastNameSafe,
      phone: phone || null,
      telephone: telephone || null,
      vatPanNumber: vatPanNumber || null,
    })
    if (clash) {
      const dupVat = clash.vatPanNumber ? ` · VAT/PAN ${clash.vatPanNumber}` : ''
      const clashPhone = clash.phone || clash.telephone
      const dupPhone = clashPhone ? ` · ${clashPhone}` : ''
      return cachedError(
        `A CRM profile for "${guestLabel(clash)}" already exists${dupPhone}${dupVat} — profiles cannot be duplicated by name and phone / VAT-PAN`,
        409,
      )
    }

    const guest = await healAndRetry(() => withRetry(() => db.guest.create({
      data: {
        propertyId,
        firstName,
        lastName: lastNameSafe,
        email: email || null,
        phone: phone || null,
        nationality: nationality || null,
        idType: idType || null,
        idNumber: idNumber || null,
        dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : null,
        gender: gender || null,
        address: address || null,
        city: city || null,
        country: country || null,
        vipLevel: vipLevel || 'none',
        title: title || null,
        category: category || null,
        companyName: companyName || null,
        vatPanNumber: vatPanNumber || null,
        telephone: telephone || null,
        website: website || null,
      },
    })), ['Guest'])

    afterMutation('guests')
    return NextResponse.json({ guest }, { status: 201, headers: clearCacheHeaders() })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Create guest error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to create guest', 500, msg.substring(0, 300))
  }
}