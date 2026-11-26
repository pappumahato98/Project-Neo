/**
 * E2E FK fixture: create a SECOND property (simulating production where the
 * active property id is NOT 'prop-001'), with a room, guest, checked-in
 * reservation and open folio under it. Then the API tests can prove that
 * room-rate posting writes FolioTransaction/RoomRatePosting rows carrying
 * the ACTIVE property id instead of the 'prop-001' schema default.
 */
import { config } from 'dotenv'
config()

const PROP = 'prop-e2e-fkfix2'

async function main() {
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient()

  // Clean any previous fixture run (idempotent)
  const old = await db.property.findUnique({ where: { id: PROP }, select: { id: true } })
  if (old) {
    await db.reservation.deleteMany({ where: { propertyId: PROP } })
    await db.folio.deleteMany({ where: { propertyId: PROP } })
    await db.guest.deleteMany({ where: { propertyId: PROP } })
    await db.room.deleteMany({ where: { propertyId: PROP } })
    await db.roomType.deleteMany({ where: { propertyId: PROP } })
    await db.property.delete({ where: { id: PROP } })
    console.log('cleaned previous fixture')
  }

  const prop = await db.property.create({
    data: { id: PROP, name: 'E2E FK Test Hotel', code: 'E2E', city: 'Lalitpur' },
  })
  const rt = await db.roomType.create({
    data: { name: 'E2E Deluxe', code: 'E2E-DLX', baseOccupancy: 2, maxOccupancy: 2, propertyId: PROP },
  })
  const room = await db.room.create({
    data: { number: 'E01', typeId: rt.id, status: 'occupied', floor: 1, propertyId: PROP },
  })
  const guest = await db.guest.create({
    data: { firstName: 'E2E', lastName: 'Tester', propertyId: PROP },
  })
  const today = new Date(); today.setHours(0,0,0,0)
  const res = await db.reservation.create({
    data: {
      confirmationNo: `E2E-FK-${Date.now()}`,
      propertyId: PROP,
      guestId: guest.id,
      roomId: room.id,
      roomTypeId: rt.id,
      status: 'checked_in',
      checkIn: new Date(today.getTime() - 86400000),
      checkOut: new Date(today.getTime() + 86400000),
      roomRate: 9000,
    },
  })
  const folio = await db.folio.create({
    data: { reservationId: res.id, guestId: guest.id, folioType: 'guest', status: 'open', balance: 0, propertyId: PROP },
  })

  console.log(JSON.stringify({ propertyId: prop.id, reservationId: res.id, folioId: folio.id, roomId: room.id }, null, 1))
  await db.$disconnect()
}

main()
