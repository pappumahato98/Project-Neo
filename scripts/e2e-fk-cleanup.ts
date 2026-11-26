import { config } from 'dotenv'
config()
async function main() {
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient()
  const PROP = 'prop-e2e-fkfix2'

  // Guests of the fixture (including guests referenced by seed-swept rows)
  const guestIds = (await db.guest.findMany({ where: { propertyId: PROP }, select: { id: true } })).map(g => g.id)

  // Any reservation/folio referencing fixture guests, regardless of the row's
  // own propertyId (the seed-swept demo rows included)
  for (const gid of guestIds) {
    const resIds = (await db.reservation.findMany({ where: { guestId: gid }, select: { id: true } })).map(r => r.id)
    for (const rid of resIds) {
      await db.folioTransaction.deleteMany({ where: { folio: { reservationId: rid } } })
      await db.folioPayment.deleteMany({ where: { folio: { reservationId: rid } } })
      await db.folio.deleteMany({ where: { reservationId: rid } })
      await db.roomRatePosting.deleteMany({ where: { reservationId: rid } })
      await db.reservation.delete({ where: { id: rid } })
    }
    await db.folio.deleteMany({ where: { guestId: gid } }).catch(() => undefined)
    await db.guestDocument.deleteMany({ where: { guestId: gid } }).catch(() => undefined)
    await db.loyaltyTransaction.deleteMany({ where: { guestId: gid } }).catch(() => undefined)
    await db.guest.deleteMany({ where: { id: gid } })
  }

  await db.room.deleteMany({ where: { propertyId: PROP } })
  await db.roomType.deleteMany({ where: { propertyId: PROP } })
  await db.journalEntry.deleteMany({ where: { propertyId: PROP } }).catch(() => undefined)
  await db.ledgerAccount.deleteMany({ where: { propertyId: PROP } }).catch(() => undefined)
  await db.property.delete({ where: { id: PROP } })

  const leftover = await db.property.findUnique({ where: { id: PROP } })
  const guests = await db.guest.count({ where: { propertyId: PROP } })
  console.log('cleanup done. property leftover:', !!leftover, '| fixture guests:', guests)
  await db.$disconnect()
}
main()
