import { postRoomRevenue } from '../src/lib/accounting/auto-post'
async function main() {
  const r = await postRoomRevenue({
    folioId: 'cmwhn6y6j000xqhhfz0tug05j',
    reservationId: 'cmwhn3v8c000uqhhfzazfyrag',
    guestName: 'Verification Test Guest',
    amount: 6000,
    taxAmount: 780,
    description: 'Room charges for 2 night(s) — 106',
    postedBy: 'Test Harness',
  })
  console.log('RESULT:', JSON.stringify(r))
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1) })
