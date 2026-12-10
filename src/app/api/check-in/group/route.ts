import { NextRequest, NextResponse } from 'next/server'
import { db, withRetry, isPoolTimeoutError, poolTimeoutResponse, resolvePropertyId } from '@/lib/db'
import { getSettingsMap, afterMutation } from '@/lib/cache'
import { requireAuth } from '@/lib/security/auth-helpers'
import { cachedError, clearCacheHeaders } from '@/lib/api-response'
import { autoPostRoomRates } from '@/lib/room-rate-auto-post'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── Group / package-wise check-in ──────────────────────────────
// Front-desk flow for checking in SEVERAL rooms at once under one
// group (e.g. a family takes 3 rooms on the "Family Getaway"
// package). Every reservation created here shares one groupCode so
// the In-House view and folio screens can treat the rooms as a
// single stay block. Mirrors src/app/api/check-in/route.ts.

// ─── Generate unique 8-char alphanumeric confirmation number ───
async function generateConfirmationNo(): Promise<string> {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  for (let attempt = 0; attempt < 10; attempt++) {
    let code = ''
    for (let i = 0; i < 8; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length))
    }
    const existing = await db.reservation.findUnique({ where: { confirmationNo: code } })
    if (!existing) return code
  }
  throw new Error('Failed to generate unique confirmation number after 10 attempts')
}

// ─── Calculate number of nights between two dates ──────────────
function calcNights(checkIn: Date, checkOut: Date): number {
  return Math.max(1, Math.ceil((checkOut.getTime() - checkIn.getTime()) / (1000 * 60 * 60 * 24)))
}

// ─── Apply default check-in / check-out times ──────────────────
function applyDefaultTime(date: Date, timeStr: string): void {
  const [h, m] = timeStr.split(':').map(Number)
  date.setHours(h, m, 0, 0)
}

// ─── Generate unique group code: GRP-XXXXXX ────────────────────
// Ambiguity-free charset (no 0/O, 1/I) so the code survives being
// read aloud over the phone or hand-copied onto a registration card.
async function generateGroupCode(): Promise<string> {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  for (let attempt = 0; attempt < 10; attempt++) {
    let code = 'GRP-'
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length))
    }
    const existing = await db.reservation.findFirst({ where: { groupCode: code } })
    if (!existing) return code
  }
  throw new Error('Failed to generate unique group code after 10 attempts')
}

// ─── Request body type ─────────────────────────────────────────
interface GroupRoomPayload {
  roomId: string
  roomTypeId: string
  roomRate: number
  adults: number
  children: number
}

interface GroupCheckInRequestBody {
  // Existing guest OR inline new-guest object
  guestId?: string
  guest?: {
    firstName: string
    lastName: string
    phone?: string
    email?: string
    nationality?: string
    idType?: string
    idNumber?: string
    address?: string
    city?: string
    country?: string
  }

  // Dates (may be date-only strings — default times applied)
  checkIn: string
  checkOut: string

  // Group / package labels shared by every room
  groupName?: string
  packageName?: string

  // One entry per room being checked in
  rooms: GroupRoomPayload[]

  // Advance payment applied once to the FIRST room's folio (master)
  advanceAmount?: number
  advancePaymentMethod?: string
  advanceReference?: string

  // Guest documents attached to the first reservation
  documents?: Array<{
    docType: string
    docNumber?: string
    docExpiry?: string
    issueCountry?: string
    issueDate?: string
    placeOfIssue?: string
    notes?: string
  }>

  // Audit
  checkedInBy?: string
}

// ─── POST: check in a group of rooms under one code ────────────
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)
    const body: GroupCheckInRequestBody = await request.json()
    const {
      guestId,
      guest: guestData,
      checkIn: checkInStr,
      checkOut: checkOutStr,
      groupName,
      packageName,
      rooms,
      advanceAmount,
      advancePaymentMethod,
      advanceReference,
      documents,
      checkedInBy,
    } = body

    // ── Validate rooms payload early ────────────────────────
    if (!Array.isArray(rooms) || rooms.length === 0) {
      return cachedError('rooms must be a non-empty array for group check-in', 400)
    }
    for (let i = 0; i < rooms.length; i++) {
      const room = rooms[i]
      if (!room.roomId || !room.roomTypeId) {
        return cachedError(`rooms[${i}]: roomId and roomTypeId are required`, 400)
      }
      if (typeof room.roomRate !== 'number' || isNaN(room.roomRate) || room.roomRate < 0) {
        return cachedError(`rooms[${i}]: roomRate must be a non-negative number`, 400)
      }
      if (typeof room.adults !== 'number' || room.adults < 1) {
        return cachedError(`rooms[${i}]: adults must be a number of at least 1`, 400)
      }
      if (typeof room.children !== 'number' || room.children < 0) {
        return cachedError(`rooms[${i}]: children must be a non-negative number`, 400)
      }
    }
    // A room can only be checked in once per group — duplicates would
    // double-occupy it and split the folio into two
    const seenRoomIds = new Set<string>()
    for (const room of rooms) {
      if (seenRoomIds.has(room.roomId)) {
        return cachedError(`Duplicate roomId in payload (${room.roomId}). Each room may only be checked in once per group.`, 400)
      }
      seenRoomIds.add(room.roomId)
    }

    // ── Validate dates ──────────────────────────────────────
    if (!checkInStr || !checkOutStr) {
      return cachedError('checkIn and checkOut dates are required', 400)
    }
    const checkInDate = new Date(checkInStr)
    const checkOutDate = new Date(checkOutStr)
    if (isNaN(checkInDate.getTime()) || isNaN(checkOutDate.getTime())) {
      return cachedError('Invalid check-in or check-out date', 400)
    }
    if (checkOutDate <= checkInDate) {
      return cachedError('Check-out must be after check-in', 400)
    }

    // ── Read system settings (tax rate + default times) ─────
    const settings = await getSettingsMap()
    const taxRate = (settings.taxRate as number) ?? 13
    const defaultCheckInTime = (settings.defaultCheckIn as string) ?? '14:00'
    const defaultCheckOutTime = (settings.defaultCheckOut as string) ?? '11:00'

    // Apply default times if only dates were provided (midnight)
    if (checkInDate.getHours() === 0 && checkInDate.getMinutes() === 0) {
      applyDefaultTime(checkInDate, defaultCheckInTime)
    }
    if (checkOutDate.getHours() === 0 && checkOutDate.getMinutes() === 0) {
      applyDefaultTime(checkOutDate, defaultCheckOutTime)
    }

    // ── Resolve property ────────────────────────────────────
    const property = await db.property.findUnique({ where: { id: propertyId } })
    if (!property) {
      return cachedError('No active property found', 400)
    }

    // ── Resolve or create guest ─────────────────────────────
    let guestIdToUse: string
    let guestName: string
    if (guestId) {
      const existingGuest = await db.guest.findUnique({ where: { id: guestId } })
      if (!existingGuest) {
        return cachedError('Guest not found', 404)
      }
      guestIdToUse = guestId
      guestName = `${existingGuest.firstName} ${existingGuest.lastName}`.trim()
    } else if (guestData) {
      if (!guestData.firstName || !guestData.lastName) {
        return cachedError('Guest firstName and lastName are required', 400)
      }
      const newGuest = await db.guest.create({
        data: {
          propertyId,
          firstName: guestData.firstName,
          lastName: guestData.lastName,
          email: guestData.email || null,
          phone: guestData.phone || null,
          nationality: guestData.nationality || null,
          idType: guestData.idType || null,
          idNumber: guestData.idNumber || null,
          address: guestData.address || null,
          city: guestData.city || null,
          country: guestData.country || null,
        },
      })
      guestIdToUse = newGuest.id
      guestName = `${newGuest.firstName} ${newGuest.lastName}`.trim()
    } else {
      return cachedError('Either guestId or guest object is required for group check-in', 400)
    }

    // ── Validate EVERY room before touching the DB ──────────
    // Pre-flight all rooms so a blocked room aborts the whole
    // group before any reservation/folio is written.
    const validatedRooms: Array<{
      payload: GroupRoomPayload
      room: { id: string; number: string; typeId: string; status: string }
    }> = []
    for (const roomPayload of rooms) {
      const room = await db.room.findUnique({
        where: { id: roomPayload.roomId },
        include: { type: true },
      })
      if (!room) {
        return cachedError(`Room not found (roomId: ${roomPayload.roomId})`, 404)
      }
      if (!['vacant_clean', 'vacant_dirty', 'inspected'].includes(room.status)) {
        return cachedError(`Room ${room.number} is not available for group check-in (current status: ${room.status}). Please select vacant or inspected rooms.`, 409)
      }
      // The reservation must carry the room's REAL type — a mismatched
      // roomTypeId would poison folio auto-posting and occupancy stats
      if (room.typeId !== roomPayload.roomTypeId) {
        return cachedError(`Room ${room.number} does not belong to the supplied roomTypeId. Please re-select the room.`, 400)
      }
      validatedRooms.push({ payload: roomPayload, room })
    }

    // ── Shared stay facts ───────────────────────────────────
    const groupCode = await generateGroupCode()
    const nights = calcNights(checkInDate, checkOutDate)
    // Human-readable trace of WHY these reservations exist, kept compact
    const groupNote = `Group check-in${groupName ? ` "${groupName}"` : ''}${packageName ? ` · package: ${packageName}` : ''} (${rooms.length} rooms)`

    // ── Create every reservation (sequential, withRetry for
    //    transient SQLite/PG error resilience) ────────────────
    const created = await withRetry(async () => {
      const createdEntries: Array<{
        reservationId: string
        folioId: string
        roomId: string
        roomNumber: string
        roomRate: number
      }> = []

      for (const { payload, room } of validatedRooms) {
        const confirmationNo = await generateConfirmationNo()
        const totalAmount = payload.roomRate * nights * (1 + taxRate / 100)

        const reservation = await db.reservation.create({
          data: {
            confirmationNo,
            propertyId: property.id,
            guestId: guestIdToUse,
            roomId: room.id,
            roomTypeId: room.typeId,
            status: 'checked_in',
            reservationType: 'group',
            groupCode,
            groupName: groupName || null,
            packageName: packageName || null,
            adults: payload.adults || 1,
            children: payload.children || 0,
            checkIn: checkInDate,
            checkOut: checkOutDate,
            roomRate: payload.roomRate,
            totalAmount,
            paidAmount: 0,
            source: 'walk_in',
            paymentStatus: 'unpaid',
            guaranteed: false,
            bookedBy: checkedInBy || 'Group check-in',
            notes: groupNote,
          },
        })

        // Occupied as soon as the group is checked in
        await db.room.update({
          where: { id: room.id },
          data: { status: 'occupied' },
        })

        // Folio per room (find-then-create mirrors check-in route)
        let folio = await db.folio.findFirst({
          where: { reservationId: reservation.id, folioType: 'guest' },
        })
        if (!folio) {
          folio = await db.folio.create({
            data: {
              propertyId,
              reservationId: reservation.id,
              guestId: guestIdToUse,
              folioType: 'guest',
              status: 'open',
              balance: 0,
            },
          })
        }

        createdEntries.push({
          reservationId: reservation.id,
          folioId: folio.id,
          roomId: room.id,
          roomNumber: room.number,
          roomRate: payload.roomRate,
        })
      }

      // ── Advance payment: applied ONCE to the FIRST room's
      //    folio (master folio of the group) ───────────────────
      if (advanceAmount && advanceAmount > 0 && createdEntries.length > 0) {
        const master = createdEntries[0]
        const masterReservation = await db.reservation.findUnique({
          where: { id: master.reservationId },
          select: { totalAmount: true },
        })

        await db.folioPayment.create({
          data: {
            propertyId,
            folioId: master.folioId,
            paymentMethod: advancePaymentMethod || 'cash',
            amount: advanceAmount,
            reference: advanceReference || null,
            receivedBy: checkedInBy || null,
            status: 'completed',
          },
        })

        await db.reservation.update({
          where: { id: master.reservationId },
          data: {
            paidAmount: { increment: advanceAmount },
            paymentStatus:
              masterReservation && advanceAmount >= masterReservation.totalAmount
                ? 'paid'
                : 'partial',
          },
        })

        // Payment reduces the debit balance on the master folio
        await db.folio.update({
          where: { id: master.folioId },
          data: { balance: { decrement: advanceAmount } },
        })
      }

      // ── Guest documents attached to the FIRST reservation ─
      if (documents && documents.length > 0 && createdEntries.length > 0) {
        await db.guestDocument.createMany({
          data: documents.map((doc) => ({
            propertyId,
            reservationId: createdEntries[0].reservationId,
            guestId: guestIdToUse,
            docType: doc.docType,
            docNumber: doc.docNumber || null,
            docExpiry: doc.docExpiry ? new Date(doc.docExpiry) : null,
            issueCountry: doc.issueCountry || null,
            issueDate: doc.issueDate ? new Date(doc.issueDate) : null,
            placeOfIssue: doc.placeOfIssue || null,
            notes: doc.notes || null,
          })),
        })
      }

      // ── Guest stats: ONE stay for the whole group ─────────
      await db.guest.update({
        where: { id: guestIdToUse },
        data: {
          totalStays: { increment: 1 },
          lastStayAt: new Date(),
        },
      })

      return createdEntries
    })

    // ── Auto-post room rates to every folio after check-in ─
    // Best-effort per reservation — a failure here must not fail
    // the whole check-in (mirrors the single check-in route).
    for (const entry of created) {
      if (entry.roomRate > 0) {
        try {
          await autoPostRoomRates({
            reservationId: entry.reservationId,
            folioId: entry.folioId,
            roomId: entry.roomId,
            roomNumber: entry.roomNumber,
            roomRate: entry.roomRate,
            checkIn: checkInDate,
            checkOut: checkOutDate,
            postedBy: checkedInBy || 'System',
            guestName: guestName || undefined,
            propertyId,
          })
        } catch (autoPostErr) {
          console.error('[group-check-in] Auto-post room rates failed:', autoPostErr)
        }
      }
    }

    // Invalidate caches for rooms, reservations, dashboard
    afterMutation('check-in')

    // ── Return the full group as created ────────────────────
    const reservations = await db.reservation.findMany({
      where: { groupCode, propertyId },
      include: {
        guest: { select: { id: true, firstName: true, lastName: true, phone: true } },
        room: { select: { number: true, type: { select: { name: true } } } },
        folios: { select: { id: true, balance: true, status: true } },
      },
      orderBy: { createdAt: 'asc' },
    })

    return NextResponse.json(
      { groupCode, groupName: groupName || null, packageName: packageName || null, reservations },
      { status: 201, headers: clearCacheHeaders() },
    )
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Group check-in API error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to process group check-in', 500, msg.substring(0, 300))
  }
}

// ─── GET: current in-house groups ───────────────────────────────
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(request)

    const reservations = await db.reservation.findMany({
      where: { propertyId, status: 'checked_in', groupCode: { not: null } },
      include: {
        guest: { select: { id: true, firstName: true, lastName: true } },
        room: { select: { number: true, type: { select: { name: true } } } },
        folios: { select: { id: true, balance: true, status: true } },
      },
      take: 400,
      orderBy: { checkIn: 'desc' },
    })

    // Group in JS by groupCode (a plain groupBy on the column would
    // lose the per-room rows we need to render the expandable lists)
    const byCode = new Map<string, typeof reservations>()
    for (const res of reservations) {
      const code = res.groupCode as string // filtered not-null above
      const list = byCode.get(code)
      if (list) {
        list.push(res)
      } else {
        byCode.set(code, [res])
      }
    }

    const groups = Array.from(byCode.entries())
      .map(([code, list]) => {
        const first = list[0]
        // Groups may be checked in with slightly different timestamps —
        // show the widest stay window and the first guest as contact
        const checkIn = list.reduce(
          (acc, r) => (new Date(r.checkIn) > acc ? new Date(r.checkIn) : acc),
          new Date(first.checkIn),
        )
        const checkOut = list.reduce(
          (acc, r) => (new Date(r.checkOut) > acc ? new Date(r.checkOut) : acc),
          new Date(first.checkOut),
        )
        return {
          groupCode: code,
          groupName: first.groupName,
          packageName: first.packageName,
          checkIn,
          checkOut,
          guestName: first.guest
            ? `${first.guest.firstName} ${first.guest.lastName}`.trim()
            : '—',
          totalAmount: list.reduce((sum, r) => sum + (r.totalAmount || 0), 0),
          paidAmount: list.reduce((sum, r) => sum + (r.paidAmount || 0), 0),
          rooms: list.map((r) => ({
            reservationId: r.id,
            confirmationNo: r.confirmationNo,
            roomNumber: r.room?.number ?? '—',
            roomType: r.room?.type?.name ?? '—',
            adults: r.adults,
            children: r.children,
            roomRate: r.roomRate,
            folioBalance: r.folios.reduce((sum, f) => sum + (f.balance || 0), 0),
          })),
        }
      })
      // Latest check-in first — the freshest group sits on top
      .sort((a, b) => new Date(b.checkIn).getTime() - new Date(a.checkIn).getTime())

    return NextResponse.json({ groups })
  } catch (error) {
    if (isPoolTimeoutError(error)) return poolTimeoutResponse()
    console.error('Group check-in GET error:', error)

    const msg = error instanceof Error ? error.message : String(error)
    return cachedError('Failed to fetch in-house groups', 500, msg.substring(0, 300))
  }
}
