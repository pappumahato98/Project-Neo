import { db } from '../src/lib/db'
import { randomBytes } from 'crypto'
import { hash } from 'bcryptjs'

const today = new Date()
function daysFromNow(n: number): Date { const d = new Date(today); d.setDate(d.getDate() + n); d.setHours(12,0,0,0); return d }
function daysFromNowStr(n: number): string { return daysFromNow(n).toISOString().split('T')[0] }
function daysAgoStr(n: number): string { return daysFromNow(-n).toISOString().split('T')[0] }
function rand(min: number, max: number): number { return Math.floor(Math.random() * (max - min + 1)) + min }
function pick<T>(arr: T[]): T { return arr[Math.floor(Math.random() * arr.length)] }
function randFloat(min: number, max: number): number { return Math.round((Math.random() * (max - min) + min) * 100) / 100 }

async function main() {
  // Idempotent seed: Skip if database already has data (unless SEED_FORCE=1)
  if (!process.env.SEED_FORCE) {
    const existingUserCount = await db.authUser.count()
    if (existingUserCount > 0) {
      console.log('⏭️  Database already has data — skipping seed (set SEED_FORCE=1 to force)')
      return
    }
  }
  console.log('🌱 Seeding Meridian Hotel PMS...')

  // ─── 1. Auth Users ────────────────────────────────────────
  const adminId = 'admin-001'
  const gmId = 'gm-001'
  const staffId = 'staff-001'

  // Hash passwords so login works immediately after seed
  const adminPasswordHash = await hash('admin123', 10)
  const gmPasswordHash = await hash('gm123', 10)
  const staffPasswordHash = await hash('staff123', 10)

  await db.authUser.createMany({ data: [
    { id: adminId, email: 'admin@meridian.com', passwordHash: adminPasswordHash, firstName: 'Rajesh', lastName: 'Sharma', role: 'admin', department: 'Management', position: 'General Manager', active: true, lastLoginAt: new Date() },
    { id: gmId, email: 'gm@meridian.com', passwordHash: gmPasswordHash, firstName: 'Sita', lastName: 'Thapa', role: 'gm', department: 'Management', position: 'Deputy GM', active: true },
    { id: staffId, email: 'staff@meridian.com', passwordHash: staffPasswordHash, firstName: 'Hari', lastName: 'Bahadur', role: 'staff', department: 'Front Desk', position: 'Receptionist', active: true },
    { id: 'staff-002', email: 'ram@meridian.com', passwordHash: staffPasswordHash, firstName: 'Ram', lastName: 'Kumar', role: 'staff', department: 'Housekeeping', position: 'HK Supervisor', active: true },
    { id: 'staff-003', email: 'anita@meridian.com', passwordHash: staffPasswordHash, firstName: 'Anita', lastName: 'Gurung', role: 'manager', department: 'F&B', position: 'F&B Manager', active: true },
    { id: 'staff-004', email: 'prakash@meridian.com', passwordHash: staffPasswordHash, firstName: 'Prakash', lastName: 'Rai', role: 'supervisor', department: 'Front Desk', position: 'FD Supervisor', active: true },
    { id: 'staff-005', email: 'maya@meridian.com', passwordHash: staffPasswordHash, firstName: 'Maya', lastName: 'Jha', role: 'staff', department: 'Front Desk', position: 'Night Auditor', active: true },
    { id: 'staff-006', email: 'dipak@meridian.com', passwordHash: staffPasswordHash, firstName: 'Dipak', lastName: 'Maharjan', role: 'staff', department: 'Housekeeping', position: 'Room Attendant', active: true },
    { id: 'staff-007', email: 'sunita@meridian.com', passwordHash: staffPasswordHash, firstName: 'Sunita', lastName: 'Ranjit', role: 'staff', department: 'Housekeeping', position: 'Laundry Attendant', active: true },
    { id: 'staff-008', email: 'bijay@meridian.com', passwordHash: staffPasswordHash, firstName: 'Bijay', lastName: 'Shrestha', role: 'manager', department: 'Housekeeping', position: 'HK Manager', active: true },
    { id: 'staff-009', email: 'kriti@meridian.com', passwordHash: staffPasswordHash, firstName: 'Kriti', lastName: 'Basnet', role: 'staff', department: 'F&B', position: 'Waitress', active: true },
    { id: 'staff-010', email: 'suresh@meridian.com', passwordHash: staffPasswordHash, firstName: 'Suresh', lastName: 'Tamang', role: 'staff', department: 'F&B', position: 'Chef', active: true },
    { id: 'staff-011', email: 'nisha@meridian.com', passwordHash: staffPasswordHash, firstName: 'Nisha', lastName: 'Adhikari', role: 'supervisor', department: 'F&B', position: 'F&B Supervisor', active: true },
    { id: 'staff-012', email: 'ramesh@meridian.com', passwordHash: staffPasswordHash, firstName: 'Ramesh', lastName: 'Karki', role: 'staff', department: 'Accounting', position: 'Accountant', active: true },
    { id: 'staff-013', email: 'gita@meridian.com', passwordHash: staffPasswordHash, firstName: 'Gita', lastName: 'Poudel', role: 'staff', department: 'Accounting', position: 'Cashier', active: true },
    { id: 'staff-014', email: 'arjun@meridian.com', passwordHash: staffPasswordHash, firstName: 'Arjun', lastName: 'Lama', role: 'staff', department: 'Maintenance', position: 'Technician', active: true },
    { id: 'staff-015', email: 'kalpana@meridian.com', passwordHash: staffPasswordHash, firstName: 'Kalpana', lastName: 'Dahal', role: 'staff', department: 'Front Desk', position: 'Bell Desk', active: true },
    { id: 'staff-016', email: 'manish@meridian.com', passwordHash: staffPasswordHash, firstName: 'Manish', lastName: 'Newar', role: 'staff', department: 'Security', position: 'Security Guard', active: true },
    { id: 'staff-017', email: 'pema@meridian.com', passwordHash: staffPasswordHash, firstName: 'Pema', lastName: 'Sherpa', role: 'supervisor', department: 'Front Desk', position: 'Concierge', active: true },
    { id: 'staff-018', email: 'sandhya@meridian.com', passwordHash: staffPasswordHash, firstName: 'Sandhya', lastName: 'Khadka', role: 'staff', department: 'Spa & Wellness', position: 'Spa Therapist', active: true },
    { id: 'staff-019', email: 'dilip@meridian.com', passwordHash: staffPasswordHash, firstName: 'Dilip', lastName: 'Malla', role: 'staff', department: 'Sales & Marketing', position: 'Sales Executive', active: true },
    { id: 'staff-020', email: 'laxmi@meridian.com', passwordHash: staffPasswordHash, firstName: 'Laxmi', lastName: 'Thapa', role: 'manager', department: 'Sales & Marketing', position: 'Sales Manager', active: true },
  ]})
  console.log('  ✅ Auth users')

  // ─── 2. Property ──────────────────────────────────────────
  const prop1 = await db.property.create({ data: { id: 'prop-1', name: 'Meridian Hotel', code: 'MH', address: 'Thamel, Kathmandu', city: 'Kathmandu', country: 'Nepal', currency: 'NPR', taxRate: 13, serviceCharge: 10, starRating: 5, totalRooms: 81, phone: '+977-1-4567890', email: 'info@meridianhotel.com' }})
  console.log('  ✅ Property')

  // ─── 3. System Settings ───────────────────────────────────
  await db.systemSetting.createMany({ data: [
    { category: 'general', key: 'hotelName', value: 'Meridian Hotel', propertyId: prop1.id },
    { category: 'general', key: 'hotelCode', value: 'MH', propertyId: prop1.id },
    { category: 'tax', key: 'taxRate', value: '13', propertyId: prop1.id },
    { category: 'tax', key: 'serviceCharge', value: '10', propertyId: prop1.id },
    { category: 'policies', key: 'defaultCheckIn', value: '14:00', propertyId: prop1.id },
    { category: 'policies', key: 'defaultCheckOut', value: '11:00', propertyId: prop1.id },
    { category: 'policies', key: 'cancellationPolicy', value: 'moderate', propertyId: prop1.id },
    { category: 'payment', key: 'acceptCash', value: 'true', propertyId: prop1.id },
    { category: 'payment', key: 'acceptCard', value: 'true', propertyId: prop1.id },
    { category: 'security', key: 'autoLogout', value: '30min', propertyId: prop1.id },
  ]})
  console.log('  ✅ Settings')

  // ─── 4. Room Types ────────────────────────────────────────
  const roomTypes = await Promise.all([
    db.roomType.create({ data: { name: 'Standard Room', code: 'STD', baseOccupancy: 2, maxOccupancy: 2, bedConfig: 'Twin', amenities: JSON.stringify(['WiFi','TV','AC']), sortOrder: 1, propertyId: prop1.id }}),
    db.roomType.create({ data: { name: 'Deluxe Room', code: 'DLX', baseOccupancy: 2, maxOccupancy: 3, bedConfig: 'Double', amenities: JSON.stringify(['WiFi','TV','AC','Mini Bar','Safe']), sortOrder: 2, propertyId: prop1.id }}),
    db.roomType.create({ data: { name: 'Superior Room', code: 'SPR', baseOccupancy: 2, maxOccupancy: 3, bedConfig: 'King', amenities: JSON.stringify(['WiFi','TV','AC','Mini Bar','Safe','City View']), sortOrder: 3, propertyId: prop1.id }}),
    db.roomType.create({ data: { name: 'Suite', code: 'STE', baseOccupancy: 2, maxOccupancy: 4, bedConfig: 'King', amenities: JSON.stringify(['WiFi','TV','AC','Mini Bar','Safe','Living Room','Bathtub']), sortOrder: 4, propertyId: prop1.id }}),
    db.roomType.create({ data: { name: 'Deluxe Suite', code: 'DST', baseOccupancy: 2, maxOccupancy: 4, bedConfig: 'King', amenities: JSON.stringify(['WiFi','TV','AC','Mini Bar','Safe','Living Room','Mountain View','Butler']), sortOrder: 5, propertyId: prop1.id }}),
    db.roomType.create({ data: { name: 'Presidential Suite', code: 'PST', baseOccupancy: 2, maxOccupancy: 6, bedConfig: 'King + Twin', amenities: JSON.stringify(['WiFi','TV','AC','Mini Bar','Safe','Living Room','Dining Room','Jacuzzi','Butler']), sortOrder: 6, propertyId: prop1.id }}),
  ])
  const basePrices = [3500, 5500, 7500, 12000, 18000, 25000]
  console.log('  ✅ Room types')

  // ─── 5. Rooms (81 rooms) ───────────────────────────────────
  const roomTypeMap = [
    { typeId: roomTypes[0].id, count: 24 },
    { typeId: roomTypes[1].id, count: 20 },
    { typeId: roomTypes[2].id, count: 15 },
    { typeId: roomTypes[3].id, count: 10 },
    { typeId: roomTypes[4].id, count: 7 },
    { typeId: roomTypes[5].id, count: 5 },
  ]
  const roomStatuses = ['vacant_clean','vacant_clean','vacant_clean','occupied','occupied','occupied','occupied','vacant_dirty','out_of_order']
  const wings = ['East','West','North']
  const rooms: { number: string; typeId: string; floor: number; wing: string; building: string; status: string; propertyId: string }[] = []
  let roomIdx = 0
  for (const config of roomTypeMap) {
    for (let i = 0; i < config.count; i++) {
      const floor = Math.floor(roomIdx / 27) + 1
      const roomOnFloor = roomIdx % 27 + 1
      rooms.push({ number: `${floor}${String(roomOnFloor).padStart(2, '0')}`, typeId: config.typeId, floor, wing: wings[i % 3], building: 'Main Building', status: pick(roomStatuses), propertyId: prop1.id })
      roomIdx++
    }
  }
  await db.room.createMany({ data: rooms })
  console.log('  ✅ Rooms:', rooms.length)

  // ─── 6. Rate Plans ────────────────────────────────────────
  const ratePlans = await Promise.all([
    db.ratePlan.create({ data: { name: 'Best Available Rate', code: 'BAR', propertyId: prop1.id, baseRate: 5500, channel: 'direct', active: true }}),
    db.ratePlan.create({ data: { name: 'Corporate Rate', code: 'CORP', propertyId: prop1.id, baseRate: 4700, channel: 'corporate', active: true }}),
    db.ratePlan.create({ data: { name: 'OTA Rate', code: 'OTA', propertyId: prop1.id, baseRate: 6000, channel: 'ota', active: true }}),
    db.ratePlan.create({ data: { name: 'Group Rate', code: 'GRP', propertyId: prop1.id, baseRate: 4400, channel: 'group', active: true }}),
  ])
  console.log('  ✅ Rate plans')

  // ─── 7. Daily Rates ───────────────────────────────────────
  const dailyRates: { ratePlanId: string; date: Date; rate: number; available: number; propertyId: string }[] = []
  for (const rp of ratePlans) {
    for (let d = -7; d <= 30; d++) {
      const date = daysFromNow(d)
      const dow = date.getDay()
      const mult = (dow === 0 || dow === 5 || dow === 6) ? 1.2 : 1.0
      dailyRates.push({ ratePlanId: rp.id, date, rate: Math.round(rp.baseRate * mult), available: 81 - rand(20, 50), propertyId: prop1.id })
    }
  }
  await db.dailyRate.createMany({ data: dailyRates })
  console.log('  ✅ Daily rates:', dailyRates.length)

  // ─── 8. Guests ────────────────────────────────────────────
  const guestsData = [
    { firstName: 'John', lastName: 'Smith', email: 'john.smith@email.com', phone: '+1-555-0101', nationality: 'American', vipLevel: 'platinum', city: 'New York', country: 'USA' },
    { firstName: 'Priya', lastName: 'Sharma', email: 'priya.sharma@email.com', phone: '+91-98765-43210', nationality: 'Indian', vipLevel: 'gold', city: 'Delhi', country: 'India' },
    { firstName: 'David', lastName: 'Chen', email: 'david.chen@email.com', phone: '+86-139-1234-5678', nationality: 'Chinese', vipLevel: 'silver', city: 'Beijing', country: 'China' },
    { firstName: 'Yuki', lastName: 'Tanaka', email: 'yuki.tanaka@email.com', phone: '+81-90-1234-5678', nationality: 'Japanese', vipLevel: 'gold', city: 'Tokyo', country: 'Japan' },
    { firstName: 'Rajesh', lastName: 'Adhikari', email: 'rajesh.a@email.com', phone: '+977-98510-12345', nationality: 'Nepali', vipLevel: 'none', city: 'Kathmandu', country: 'Nepal' },
    { firstName: 'Sarah', lastName: 'Johnson', email: 'sarah.j@email.com', phone: '+44-7700-900123', nationality: 'British', vipLevel: 'silver', city: 'London', country: 'UK' },
    { firstName: 'Michael', lastName: 'Brown', email: 'michael.b@email.com', phone: '+1-555-0202', nationality: 'American', vipLevel: 'none', city: 'Los Angeles', country: 'USA' },
    { firstName: 'Anita', lastName: 'Magar', email: 'anita.m@email.com', phone: '+977-98510-54321', nationality: 'Nepali', vipLevel: 'gold', city: 'Pokhara', country: 'Nepal' },
    { firstName: 'Tenzing', lastName: 'Sherpa', email: 'tenzing.s@email.com', phone: '+977-98410-12345', nationality: 'Nepali', vipLevel: 'none', city: 'Namche', country: 'Nepal' },
    { firstName: 'Emma', lastName: 'Wilson', email: 'emma.w@email.com', phone: '+61-4-1234-5678', nationality: 'Australian', vipLevel: 'platinum', city: 'Sydney', country: 'Australia' },
    { firstName: 'Mohammed', lastName: 'Al-Rashid', email: 'mohammed.a@email.com', phone: '+971-50-123-4567', nationality: 'Emirati', vipLevel: 'gold', city: 'Dubai', country: 'UAE' },
    { firstName: 'Lisa', lastName: 'Müller', email: 'lisa.m@email.com', phone: '+49-170-1234567', nationality: 'German', vipLevel: 'none', city: 'Berlin', country: 'Germany' },
    { firstName: 'Arjun', lastName: 'Karki', email: 'arjun.k@email.com', phone: '+977-98512-34567', nationality: 'Nepali', vipLevel: 'silver', city: 'Kathmandu', country: 'Nepal' },
    { firstName: 'Sophie', lastName: 'Dubois', email: 'sophie.d@email.com', phone: '+33-6-12-34-56-78', nationality: 'French', vipLevel: 'none', city: 'Paris', country: 'France' },
    { firstName: 'Kenji', lastName: 'Watanabe', email: 'kenji.w@email.com', phone: '+81-80-9876-5432', nationality: 'Japanese', vipLevel: 'gold', city: 'Osaka', country: 'Japan' },
  ]
  await db.guest.createMany({ data: guestsData.map((g, i) => ({
    ...g, gender: i % 2 === 0 ? 'male' : 'female', totalStays: rand(1, 15), totalRevenue: randFloat(5000, 500000), loyaltyPoints: rand(100, 10000), loyaltyTier: g.vipLevel === 'none' ? 'none' : g.vipLevel === 'silver' ? 'silver' : g.vipLevel === 'gold' ? 'gold' : 'platinum',
    preferences: JSON.stringify({ pillowType: pick(['firm','soft']), roomPreference: pick(['high floor','quiet']) }),
    propertyId: prop1.id,
  }))})
  console.log('  ✅ Guests')

  const allGuests = await db.guest.findMany()
  const allRooms = await db.room.findMany()
  const occupiedRooms = allRooms.filter(r => r.status === 'occupied')

  // ─── 9. Reservations ──────────────────────────────────────
  const reservations: { confirmationNo: string; propertyId: string; guestId: string; roomTypeId: string; roomId: string | null; status: string; checkIn: Date; checkOut: Date; adults: number; children: number; totalAmount: number; roomRate: number; source: string; notes: string | null }[] = []
  const statuses = ['confirmed','confirmed','confirmed','checked_in','checked_in','checked_in','checked_out','checked_out','tentative','cancelled','no_show']
  const sources = ['direct','ota','corporate','walk_in','phone','email']

  for (let i = 0; i < 25; i++) {
    const guest = pick(allGuests)
    const rtIdx = rand(0, roomTypes.length - 1)
    const rt = roomTypes[rtIdx]
    const status = pick(statuses)
    const source = pick(sources)
    const nights = rand(1, 7)
    let checkIn: Date, checkOut: Date
    let roomId: string | null = null

    if (status === 'checked_out' || status === 'no_show') {
      const daysBack = rand(2, 14)
      checkIn = daysFromNow(-(daysBack + nights))
      checkOut = daysFromNow(-daysBack)
    } else if (status === 'checked_in') {
      checkIn = daysFromNow(-rand(0, 3))
      checkOut = daysFromNow(rand(1, 5))
      roomId = occupiedRooms.length > 0 ? pick(occupiedRooms).id : null
    } else {
      checkIn = daysFromNow(rand(0, 14))
      checkOut = daysFromNow(nights + rand(0, 14))
    }
    const roomRate = basePrices[rtIdx]
    const totalAmount = roomRate * nights
    reservations.push({ confirmationNo: `MH-${String(1000 + i).padStart(6, '0')}`, propertyId: prop1.id, guestId: guest.id, roomTypeId: rt.id, roomId, status, checkIn, checkOut, adults: rand(1, 2), children: Math.random() > 0.7 ? rand(1, 2) : 0, totalAmount, roomRate, source, notes: null })
  }
  await db.reservation.createMany({ data: reservations })
  console.log('  ✅ Reservations:', reservations.length)

  const allReservations = await db.reservation.findMany({ include: { guest: true } })

  // ─── 10. Folios & Transactions — for ALL checked_in/confirmed reservations ──
  const folioEligible = allReservations.filter(r => r.status === 'checked_in' || r.status === 'confirmed')
  for (let i = 0; i < folioEligible.length; i++) {
    const res = folioEligible[i]
    if (!res.guestId) continue
    const folio = await db.folio.create({ data: { reservationId: res.id, guestId: res.guestId, folioType: i % 4 === 0 ? 'master' : 'guest', status: res.status === 'checked_in' ? 'open' : (i < folioEligible.length * 0.7 ? 'open' : 'closed'), propertyId: prop1.id }})

    // Room charges
    const nights = Math.max(1, Math.ceil((res.checkOut.getTime() - res.checkIn.getTime()) / 86400000))
    for (let d = 0; d < Math.min(nights, 5); d++) {
      const amt = randFloat(3000, 15000)
      await db.folioTransaction.create({ data: { folioId: folio.id, transactionType: 'room', description: `Room charge - ${roomTypes.find(rt => rt.id === res.roomTypeId)?.name || 'Room'}`, amount: amt, totalAmount: amt, quantity: 1, outlet: 'Room', propertyId: prop1.id }})
    }
    if (Math.random() > 0.4) { const amt = randFloat(1500, 5000); await db.folioTransaction.create({ data: { folioId: folio.id, transactionType: 'f_and_b', description: 'The Terrace Restaurant', amount: amt, totalAmount: amt, quantity: 1, outlet: 'Restaurant', propertyId: prop1.id }}) }
    if (Math.random() > 0.6) { const amt = randFloat(800, 3000); await db.folioTransaction.create({ data: { folioId: folio.id, transactionType: 'f_and_b', description: 'Sky Lounge Bar', amount: amt, totalAmount: amt, quantity: 1, outlet: 'Bar', propertyId: prop1.id }}) }
    if (Math.random() > 0.8) { const amt = randFloat(3000, 8000); await db.folioTransaction.create({ data: { folioId: folio.id, transactionType: 'spa', description: 'Himalayan Spa Treatment', amount: amt, totalAmount: amt, quantity: 1, outlet: 'Spa', propertyId: prop1.id }}) }
    if (Math.random() > 0.7) { const amt = randFloat(300, 1500); await db.folioTransaction.create({ data: { folioId: folio.id, transactionType: 'laundry', description: 'Laundry Service', amount: amt, totalAmount: amt, quantity: 1, outlet: 'Laundry', propertyId: prop1.id }}) }

    // Payments
    if (folio.status === 'closed' || Math.random() > 0.5) {
      const methods = ['cash','card','bank_transfer','digital_wallet']
      const method = pick(methods)
      await db.folioPayment.create({ data: { folioId: folio.id, paymentMethod: method, amount: randFloat(5000, 50000), reference: `PAY-${randomBytes(4).toString('hex').toUpperCase()}`, cardType: method === 'card' ? pick(['visa','mastercard']) : null, propertyId: prop1.id }})
    }
  }
  console.log('  ✅ Folios & transactions:', folioEligible.length)

  // ─── 11. POS Outlets ──────────────────────────────────────
  const outlets = await Promise.all([
    db.outlet.create({ data: { name: 'The Terrace Restaurant', code: 'REST', type: 'restaurant', propertyId: prop1.id }}),
    db.outlet.create({ data: { name: 'Sky Lounge Bar', code: 'BAR', type: 'bar', propertyId: prop1.id }}),
    db.outlet.create({ data: { name: 'Himalayan Spa', code: 'SPA', type: 'spa', propertyId: prop1.id }}),
    db.outlet.create({ data: { name: 'Room Service', code: 'RS', type: 'business_center', propertyId: prop1.id }}),
  ])

  // ─── 12. Tax Configuration ────────────────────────────────
  await db.taxConfiguration.createMany({ data: [
    { name: 'VAT 13%', type: 'vat', rate: 13, isDefault: true, appliesTo: 'all', outletId: null, propertyId: prop1.id },
    { name: 'Service Charge 10%', type: 'service_charge', rate: 10, isDefault: true, appliesTo: 'all', outletId: null, propertyId: prop1.id },
    { name: 'VAT 13% - Restaurant', type: 'vat', rate: 13, isActive: true, isDefault: false, appliesTo: 'food', outletId: outlets[0].id, propertyId: prop1.id },
    { name: 'VAT 13% - Bar', type: 'vat', rate: 13, isActive: true, isDefault: false, appliesTo: 'beverage', outletId: outlets[1].id, propertyId: prop1.id },
    { name: 'VAT 13% - Spa', type: 'vat', rate: 13, isActive: true, isDefault: false, appliesTo: 'all', outletId: outlets[2].id, propertyId: prop1.id },
  ]})
  console.log('  ✅ Tax configurations')

  // ─── 13. Menu Items ───────────────────────────────────────
  const menuItemsData = [
    { name: 'Dal Bhat Set', category: 'Main Course', price: 650, outletId: outlets[0].id },
    { name: 'Chicken Momo', category: 'Starter', price: 450, outletId: outlets[0].id },
    { name: 'Thukpa', category: 'Soup', price: 350, outletId: outlets[0].id },
    { name: 'Grilled Chicken', category: 'Main Course', price: 1200, outletId: outlets[0].id },
    { name: 'Paneer Tikka', category: 'Starter', price: 550, outletId: outlets[0].id },
    { name: 'Fish Curry', category: 'Main Course', price: 950, outletId: outlets[0].id },
    { name: 'Garden Salad', category: 'Salad', price: 400, outletId: outlets[0].id },
    { name: 'Chocolate Cake', category: 'Dessert', price: 350, outletId: outlets[0].id },
    { name: 'Mojito', category: 'Cocktail', price: 600, outletId: outlets[1].id },
    { name: 'Draft Beer', category: 'Beer', price: 450, outletId: outlets[1].id },
    { name: 'Whiskey Sour', category: 'Cocktail', price: 750, outletId: outlets[1].id },
    { name: 'Red Wine (Glass)', category: 'Wine', price: 800, outletId: outlets[1].id },
    { name: 'Swedish Massage', category: 'Massage', price: 4500, outletId: outlets[2].id },
    { name: 'Facial Treatment', category: 'Facial', price: 3000, outletId: outlets[2].id },
    { name: 'Club Sandwich', category: 'Main Course', price: 800, outletId: outlets[3].id },
    { name: 'Coffee', category: 'Beverage', price: 250, outletId: outlets[3].id },
    { name: 'Fresh Juice', category: 'Beverage', price: 300, outletId: outlets[3].id },
  ]
  await db.menuItem.createMany({ data: menuItemsData.map(m => ({ ...m, available: true, propertyId: prop1.id })) })
  console.log('  ✅ POS outlets & menu')

  // ─── 14. POS Orders ───────────────────────────────────────
  const allMenuItems = await db.menuItem.findMany()
  for (let i = 0; i < 20; i++) {
    const outlet = pick(outlets)
    const outletItems = allMenuItems.filter(m => m.outletId === outlet.id)
    if (outletItems.length === 0) continue
    const order = await db.posOrder.create({
      data: { outletId: outlet.id, status: pick(['closed','closed','closed','served','ready','in_progress','open','voided']), tableNumber: Math.random() > 0.5 ? rand(1, 15) : null, serverName: pick(['Ramesh','Sunita','Pramila']), guestCount: rand(1, 4), totalAmount: 0, propertyId: prop1.id }
    })
    let total = 0
    for (let j = 0; j < rand(1, 4); j++) {
      const item = pick(outletItems)
      const qty = rand(1, 3)
      total += item.price * qty
      await db.orderItem.create({ data: { orderId: order.id, menuItemId: item.id, quantity: qty, unitPrice: item.price, totalPrice: item.price * qty, status: pick(['served','ready','in_progress']), propertyId: prop1.id }})
    }
    await db.posOrder.update({ where: { id: order.id }, data: { totalAmount: total } })
  }
  console.log('  ✅ POS orders')

  // ─── 15. Housekeeping Tasks ───────────────────────────────
  const hkStatuses = ['pending','assigned','in_progress','cleaned','inspected']
  const hkPriorities = ['low','normal','normal','high','high','rush']
  const dirtyRooms = allRooms.filter(r => r.status === 'vacant_dirty' || r.status === 'occupied')
  const hkTasks = []
  for (let i = 0; i < 25; i++) {
    const room = dirtyRooms.length > 0 ? pick(dirtyRooms) : pick(allRooms)
    const task = await db.hkTask.create({ data: { roomId: room.id, taskType: pick(['checkout','stayover','turndown','deep_clean','maintenance']), priority: pick(hkPriorities), status: pick(hkStatuses), assignedTo: pick([staffId, 'staff-002', null] as string[]), scheduledTime: daysFromNow(rand(-1, 2)), estimatedMinutes: rand(20, 60), notes: i % 5 === 0 ? 'VIP guest' : null, propertyId: prop1.id }})
    hkTasks.push(task)
  }
  console.log('  ✅ HK tasks')

  // ─── 15b. HK Inspection Audit ─────────────────────────────
  const inspectedTasks = hkTasks.filter(t => t.status === 'inspected' || t.status === 'cleaned')
  for (const task of inspectedTasks.slice(0, 5)) {
    const room = allRooms.find(r => r.id === task.roomId)
    await db.hkInspectionAudit.create({ data: { hkTaskId: task.id, roomId: task.roomId, roomNumber: room?.number || '000', action: task.status === 'inspected' ? 'approve' : 'reject_reassign', performedBy: pick(['Bijay Shrestha','Sunita Tamang','Hari Bahadur']), reason: task.status === 'inspected' ? null : 'Room not up to standard', checklistJson: JSON.stringify({ bed: true, bathroom: true, floor: true, dusting: Math.random() > 0.3, supplies: Math.random() > 0.2 }), propertyId: prop1.id }})
  }
  console.log('  ✅ HK inspection audit')

  // ─── 15c. Lost & Found ────────────────────────────────────
  await db.lostFound.createMany({ data: [
    { itemName: 'iPhone 15 Pro', category: 'electronics', description: 'Black iPhone found under bed', storageLocation: 'Security Office', foundBy: 'Dipak Maharjan', roomId: pick(allRooms).id, status: 'found', propertyId: prop1.id },
    { itemName: 'Gold Necklace', category: 'jewelry', description: 'Small gold necklace in bathroom', storageLocation: 'Front Desk Safe', foundBy: 'Sunita Ranjit', roomId: pick(allRooms).id, status: 'found', propertyId: prop1.id },
    { itemName: 'Passport - Japanese', category: 'documents', description: 'Japanese passport in drawer', storageLocation: 'Front Desk Safe', foundBy: 'Hari Bahadur', status: 'claimed', claimedBy: 'Yuki Tanaka', identityVerified: true, propertyId: prop1.id },
    { itemName: 'Laptop Charger', category: 'electronics', description: 'Dell laptop charger', storageLocation: 'Lost & Found Cabinet', foundBy: 'Kalpana Dahal', status: 'found', propertyId: prop1.id },
    { itemName: 'Leather Wallet', category: 'other', description: 'Brown leather wallet with cards', storageLocation: 'Security Office', foundBy: 'Manish Newar', status: 'claimed', claimedBy: 'John Smith', identityVerified: true, propertyId: prop1.id },
  ]})
  console.log('  ✅ Lost & found')

  // ─── 16. HK WorkFlow ──────────────────────────────────────
  for (let i = 0; i < 6; i++) {
    await db.hkWorkFlow.create({ data: { title: pick(['AC Repair','Plumbing Issue','TV Replacement','Wi-Fi Fix','Furniture Repair','Light Replacement']), category: pick(['maintenance','repair','service']), priority: pick(hkPriorities), status: pick(['open','in_progress','completed']), roomId: pick(allRooms).id, assignedTo: pick([staffId, 'staff-002']), requestedDate: daysFromNow(-rand(0, 5)), propertyId: prop1.id }})
  }
  console.log('  ✅ HK workflow')

  // ─── 17. Employees ────────────────────────────────────────
  const empData = [
    { firstName: 'Ramesh', lastName: 'Shrestha', department: 'Front Desk', position: 'Receptionist' },
    { firstName: 'Sunita', lastName: 'Tamang', department: 'Front Desk', position: 'Night Auditor' },
    { firstName: 'Bikash', lastName: 'Rai', department: 'Housekeeping', position: 'Room Attendant' },
    { firstName: 'Kamala', lastName: 'Lama', department: 'Housekeeping', position: 'Room Attendant' },
    { firstName: 'Deepak', lastName: 'Maharjan', department: 'F&B', position: 'Chef' },
    { firstName: 'Pramila', lastName: 'Pokharel', department: 'F&B', position: 'Waitress' },
    { firstName: 'Suresh', lastName: 'Koirala', department: 'Maintenance', position: 'Technician' },
    { firstName: 'Gita', lastName: 'Devkota', department: 'Accounts', position: 'Accountant' },
    { firstName: 'Nabin', lastName: 'Poudel', department: 'Security', position: 'Security Guard' },
    { firstName: 'Srijana', lastName: 'Rijal', department: 'Spa', position: 'Therapist' },
    { firstName: 'Bishnu', lastName: 'Gautam', department: 'Concierge', position: 'Bell Boy' },
    { firstName: 'Mina', lastName: 'Bhandari', department: 'Reservation', position: 'Agent' },
    { firstName: 'Dipak', lastName: 'Acharya', department: 'F&B', position: 'Sous Chef' },
    { firstName: 'Asha', lastName: 'KC', department: 'Housekeeping', position: 'Laundry Supervisor' },
    { firstName: 'Raju', lastName: 'Thapa', department: 'Maintenance', position: 'Electrician' },
    { firstName: 'Nirmala', lastName: 'Subedi', department: 'Front Desk', position: 'Shift Leader' },
    { firstName: 'Prakash', lastName: 'Dahal', department: 'F&B', position: 'Bar Manager' },
    { firstName: 'Sarita', lastName: 'Nepal', department: 'HR', position: 'HR Manager' },
    { firstName: 'Manoj', lastName: 'Basnet', department: 'IT', position: 'IT Officer' },
    { firstName: 'Kavita', lastName: 'Mishra', department: 'Sales', position: 'Sales Manager' },
  ]
  await db.employee.createMany({ data: empData.map(e => ({ ...e, email: `${e.firstName.toLowerCase()}.${e.lastName.toLowerCase()}@meridian.com`, phone: `+977-98${rand(4,5)}${rand(10,99)}-${rand(1000,9999)}`, hireDate: daysFromNow(-rand(30, 1000)), salary: randFloat(15000, 80000), propertyId: prop1.id }))})
  console.log('  ✅ Employees')

  const allEmployees = await db.employee.findMany()

  // ─── 18. Departments ──────────────────────────────────────
  const departments = await Promise.all([
    db.department.create({ data: { name: 'Front Office', code: 'FO', budget: 500000, headId: allEmployees.find(e => e.position === 'Shift Leader')?.id, propertyId: prop1.id }}),
    db.department.create({ data: { name: 'Food & Beverage', code: 'FNB', budget: 800000, headId: allEmployees.find(e => e.position === 'Chef')?.id, propertyId: prop1.id }}),
    db.department.create({ data: { name: 'Housekeeping', code: 'HK', budget: 300000, headId: allEmployees.find(e => e.position === 'Laundry Supervisor')?.id, propertyId: prop1.id }}),
    db.department.create({ data: { name: 'Maintenance', code: 'MNT', budget: 200000, headId: allEmployees.find(e => e.position === 'Technician')?.id, propertyId: prop1.id }}),
    db.department.create({ data: { name: 'Accounting', code: 'ACC', budget: 150000, headId: allEmployees.find(e => e.position === 'Accountant')?.id, propertyId: prop1.id }}),
    db.department.create({ data: { name: 'Human Resources', code: 'HR', budget: 100000, headId: allEmployees.find(e => e.position === 'HR Manager')?.id, propertyId: prop1.id }}),
    db.department.create({ data: { name: 'Sales & Marketing', code: 'SM', budget: 250000, headId: allEmployees.find(e => e.position === 'Sales Manager')?.id, propertyId: prop1.id }}),
    db.department.create({ data: { name: 'Security', code: 'SEC', budget: 120000, headId: allEmployees.find(e => e.position === 'Security Guard')?.id, propertyId: prop1.id }}),
    db.department.create({ data: { name: 'Spa & Wellness', code: 'SPA', budget: 100000, headId: allEmployees.find(e => e.position === 'Therapist')?.id, propertyId: prop1.id }}),
  ])
  console.log('  ✅ Departments')

  // ─── 19. Attendance ───────────────────────────────────────
  for (let d = -7; d <= 0; d++) {
    const date = daysFromNow(d)
    for (const emp of allEmployees.slice(0, 15)) {
      await db.attendance.create({ data: { employeeId: emp.id, employeeName: `${emp.firstName} ${emp.lastName}`, department: emp.department, position: emp.position, date, status: pick(['present','present','present','absent','on_leave']), checkIn: `${String(rand(7,10)).padStart(2,'0')}:00`, checkOut: `${String(rand(17,20)).padStart(2,'0')}:00`, propertyId: prop1.id }})
    }
  }
  console.log('  ✅ Attendance')

  // ─── 20. Payroll ──────────────────────────────────────────
  const months = ['2025-12','2026-01','2026-02']
  for (const month of months) {
    for (const emp of allEmployees.slice(0, 10)) {
      const base = emp.salary || 20000
      await db.payroll.create({ data: { employeeId: emp.id, employeeName: `${emp.firstName} ${emp.lastName}`, department: emp.department, position: emp.position, month, baseSalary: base, variablePay: Math.random() > 0.7 ? randFloat(2000, 10000) : 0, overtime: randFloat(0, 5000), deductions: randFloat(500, 2000), netPay: base + randFloat(0, 5000) - randFloat(500, 2000), status: month === '2026-02' ? 'pending' : 'paid', propertyId: prop1.id }})
    }
  }
  console.log('  ✅ Payroll')

  // ─── 21. Salary Structures ────────────────────────────────
  for (const emp of allEmployees) {
    const base = emp.salary || randFloat(15000, 80000)
    await db.salaryStructure.create({ data: { employeeId: emp.id, baseSalary: base, hra: base * 0.2, da: base * 0.1, transport: 2000, medical: 1500, specialAllow: base * 0.05, effectiveDate: daysAgoStr(rand(30, 365)), propertyId: prop1.id }})
  }
  console.log('  ✅ Salary structures')

  // ─── 22. Benefit Plans ────────────────────────────────────
  const benefitPlans = await Promise.all([
    db.benefitPlan.create({ data: { name: 'Provident Fund', category: 'statutory', type: 'pf', employeeContribPct: 10, employerContribPct: 10, enrolledCount: allEmployees.length, description: 'Employee Provident Fund as per Nepal labor law', propertyId: prop1.id }}),
    db.benefitPlan.create({ data: { name: 'Gratuity', category: 'statutory', type: 'gratuity', employerContribPct: 4.81, enrolledCount: allEmployees.length, description: 'Gratuity as per Nepal Gratuity Act', propertyId: prop1.id }}),
    db.benefitPlan.create({ data: { name: 'Health Insurance', category: 'voluntary', type: 'health_insurance', employeeContribPct: 0, employerContribPct: 0, maxAmount: 25000, enrolledCount: 15, description: 'Group health insurance coverage', propertyId: prop1.id }}),
    db.benefitPlan.create({ data: { name: 'Social Security Fund', category: 'statutory', type: 'pf', employeeContribPct: 0, employerContribPct: 0, enrolledCount: allEmployees.length, description: 'Nepal Social Security Fund contribution', propertyId: prop1.id }}),
  ])
  console.log('  ✅ Benefit plans')

  // ─── 23. Deduction Types ──────────────────────────────────
  await db.deductionType.createMany({ data: [
    { name: 'Provident Fund', type: 'statutory', ratePct: 10, applicability: 'all', propertyId: prop1.id },
    { name: 'Social Security Fund', type: 'statutory', ratePct: 0, fixedAmount: 400, applicability: 'all', propertyId: prop1.id },
    { name: 'Income Tax', type: 'statutory', ratePct: 0, fixedAmount: 0, applicability: 'above_threshold', threshold: 500000, propertyId: prop1.id },
    { name: 'Insurance Premium', type: 'voluntary', ratePct: 0, fixedAmount: 1500, applicability: 'all', propertyId: prop1.id },
  ]})
  console.log('  ✅ Deduction types')

  // ─── 24. Employee Benefits & Deductions ───────────────────
  for (const emp of allEmployees.slice(0, 12)) {
    await db.employeeBenefit.create({ data: { employeeId: emp.id, name: 'Provident Fund', type: 'retirement', amount: (emp.salary || 20000) * 0.1, frequency: 'monthly', propertyId: prop1.id }})
    await db.employeeBenefit.create({ data: { employeeId: emp.id, name: 'Transport Allowance', type: 'allowance', amount: 2000, frequency: 'monthly', propertyId: prop1.id }})
    if (Math.random() > 0.5) { await db.employeeBenefit.create({ data: { employeeId: emp.id, name: 'Health Insurance', type: 'insurance', amount: 1500, frequency: 'monthly', propertyId: prop1.id }}) }

    await db.employeeDeduction.create({ data: { employeeId: emp.id, name: 'Provident Fund', type: 'statutory', amount: (emp.salary || 20000) * 0.1, frequency: 'monthly', propertyId: prop1.id }})
    await db.employeeDeduction.create({ data: { employeeId: emp.id, name: 'Social Security Fund', type: 'statutory', amount: 400, frequency: 'monthly', propertyId: prop1.id }})
  }
  console.log('  ✅ Employee benefits & deductions')

  // ─── 25. Leave Requests ───────────────────────────────────
  for (let i = 0; i < 8; i++) {
    const emp = pick(allEmployees)
    const leaveType = pick(['annual','sick','casual','unpaid'])
    const start = daysFromNow(rand(-14, 30))
    const dur = rand(1, 5)
    const end = daysFromNow(rand(-14, 30) + dur)
    await db.leaveRequest.create({ data: { employeeId: emp.id, employeeName: `${emp.firstName} ${emp.lastName}`, department: emp.department, leaveType, startDate: start, endDate: end, duration: dur, status: pick(['Pending','Approved','Approved','Rejected']), reason: `${leaveType} leave request`, approvedBy: pick(['admin-001','gm-001']), propertyId: prop1.id }})
  }
  console.log('  ✅ Leave requests')

  // ─── 26. Shift Assignments ────────────────────────────────
  for (let d = -7; d <= 7; d++) {
    const date = daysFromNow(d)
    for (const emp of allEmployees.slice(0, 8)) {
      try {
        await db.shiftAssignment.create({ data: { employeeId: emp.id, date, shiftType: pick(['morning','evening','night','off']), propertyId: prop1.id }})
      } catch { /* skip duplicate */ }
    }
  }
  console.log('  ✅ Shift assignments')

  // ─── 27. Overtime Entries ─────────────────────────────────
  for (let i = 0; i < 10; i++) {
    const emp = pick(allEmployees)
    const hourlyRate = ((emp.salary || 20000) / 30 / 8)
    const otHours = randFloat(1, 4)
    await db.overtimeEntry.create({ data: { employeeId: emp.id, date: daysAgoStr(rand(0, 14)), startTime: '18:00', endTime: `${String(18 + Math.ceil(otHours)).padStart(2,'0')}:00`, regularHours: 0, overtimeHours: otHours, otType: pick(['regular','double','holiday']), otMultiplier: pick([1.5, 2, 2.5]), hourlyRate, otAmount: Math.round(otHours * hourlyRate * 1.5 * 100) / 100, reason: 'Extra coverage needed', status: pick(['pending','approved','approved']), propertyId: prop1.id }})
  }
  console.log('  ✅ Overtime entries')

  // ─── 28. Performance Reviews ──────────────────────────────
  for (let i = 0; i < 8; i++) {
    const emp = pick(allEmployees)
    const att = randFloat(60, 100), task = randFloat(60, 100), guest = randFloat(60, 100), punct = randFloat(60, 100)
    await db.performanceReview.create({ data: { employeeId: emp.id, employeeName: `${emp.firstName} ${emp.lastName}`, department: emp.department, position: emp.position, reviewPeriod: '2025-Q4', reviewDate: daysFromNow(-rand(1, 30)), reviewerName: pick(['Rajesh Sharma','Sita Thapa','Bijay Shrestha']), attendanceScore: att, taskScore: task, guestSatScore: guest, punctualityScore: punct, overallScore: Math.round((att + task + guest + punct) / 4 * 100) / 100, strengths: 'Good team player, consistent performance', improvements: 'Needs improvement in guest interaction', goals: 'Complete cross-training program', status: pick(['Draft','Submitted','Approved']), propertyId: prop1.id }})
  }
  console.log('  ✅ Performance reviews')

  // ─── 29. Training Sessions & Enrollments ──────────────────
  const trainings = await Promise.all([
    db.trainingSession.create({ data: { courseName: 'Guest Service Excellence', instructor: 'Sarita Nepal', date: daysFromNow(7), endDate: daysFromNow(8), duration: '2 days', maxCapacity: 15, status: 'Upcoming', category: 'service', department: 'Front Office', location: 'Training Room A', propertyId: prop1.id }}),
    db.trainingSession.create({ data: { courseName: 'Fire Safety & Emergency', instructor: 'Nabin Poudel', date: daysFromNow(-3), endDate: daysFromNow(-3), duration: '4 hours', maxCapacity: 20, status: 'Completed', category: 'safety', department: null, location: 'Conference Hall', propertyId: prop1.id }}),
    db.trainingSession.create({ data: { courseName: 'POS System Training', instructor: 'Manoj Basnet', date: daysFromNow(14), endDate: daysFromNow(14), duration: '3 hours', maxCapacity: 10, status: 'Upcoming', category: 'technical', department: 'F&B', location: 'IT Lab', propertyId: prop1.id }}),
  ])
  for (const training of trainings) {
    for (const emp of allEmployees.slice(0, rand(3, 6))) {
      await db.trainingEnrollment.create({ data: { sessionId: training.id, employeeId: emp.id, employeeName: `${emp.firstName} ${emp.lastName}`, department: emp.department, status: training.status === 'Completed' ? pick(['Completed','Absent']) : 'Enrolled', score: training.status === 'Completed' ? rand(70, 100) : null, propertyId: prop1.id }})
    }
  }
  console.log('  ✅ Training sessions & enrollments')

  // ─── 30. Inventory ────────────────────────────────────────
  const invData = [
    { name: 'Bath Towels', category: 'Housekeeping', unit: 'piece', currentStock: 250, reorderPoint: 100, minStock: 50, maxStock: 500, unitCost: 350 },
    { name: 'Bed Sheets (King)', category: 'Housekeeping', unit: 'piece', currentStock: 180, reorderPoint: 80, minStock: 40, maxStock: 300, unitCost: 800 },
    { name: 'Pillow Covers', category: 'Housekeeping', unit: 'piece', currentStock: 300, reorderPoint: 100, minStock: 50, maxStock: 500, unitCost: 150 },
    { name: 'Toilet Paper', category: 'Housekeeping', unit: 'pack', currentStock: 500, reorderPoint: 200, minStock: 100, maxStock: 1000, unitCost: 45 },
    { name: 'Shampoo Bottles', category: 'Amenities', unit: 'piece', currentStock: 200, reorderPoint: 80, minStock: 40, maxStock: 400, unitCost: 120 },
    { name: 'Soap Bars', category: 'Amenities', unit: 'piece', currentStock: 350, reorderPoint: 150, minStock: 75, maxStock: 600, unitCost: 80 },
    { name: 'Coffee Capsules', category: 'F&B', unit: 'pack', currentStock: 400, reorderPoint: 100, minStock: 50, maxStock: 800, unitCost: 500 },
    { name: 'Cooking Oil (5L)', category: 'F&B', unit: 'liter', currentStock: 15, reorderPoint: 5, minStock: 3, maxStock: 30, unitCost: 1200 },
    { name: 'Rice (25kg)', category: 'F&B', unit: 'kg', currentStock: 200, reorderPoint: 50, minStock: 25, maxStock: 500, unitCost: 80 },
    { name: 'Light Bulbs (LED)', category: 'Maintenance', unit: 'piece', currentStock: 50, reorderPoint: 20, minStock: 10, maxStock: 100, unitCost: 250 },
    { name: 'Printer Paper A4', category: 'Office', unit: 'pack', currentStock: 20, reorderPoint: 5, minStock: 3, maxStock: 50, unitCost: 450 },
    { name: 'Ink Cartridges', category: 'Office', unit: 'piece', currentStock: 8, reorderPoint: 3, minStock: 2, maxStock: 15, unitCost: 3500 },
    { name: 'Laundry Detergent', category: 'Housekeeping', unit: 'liter', currentStock: 12, reorderPoint: 5, minStock: 3, maxStock: 25, unitCost: 300 },
    { name: 'Wine Glasses', category: 'F&B', unit: 'piece', currentStock: 100, reorderPoint: 30, minStock: 15, maxStock: 200, unitCost: 200 },
    { name: 'Dinner Plates', category: 'F&B', unit: 'piece', currentStock: 150, reorderPoint: 50, minStock: 25, maxStock: 300, unitCost: 350 },
    { name: 'AC Filters', category: 'Maintenance', unit: 'piece', currentStock: 10, reorderPoint: 5, minStock: 3, maxStock: 20, unitCost: 2000 },
    { name: 'Fire Extinguishers', category: 'Safety', unit: 'piece', currentStock: 15, reorderPoint: 5, minStock: 3, maxStock: 30, unitCost: 3500 },
    { name: 'Table Cloths', category: 'F&B', unit: 'piece', currentStock: 40, reorderPoint: 15, minStock: 8, maxStock: 80, unitCost: 600 },
    { name: 'Paint (White 10L)', category: 'Maintenance', unit: 'liter', currentStock: 5, reorderPoint: 2, minStock: 1, maxStock: 10, unitCost: 1500 },
    { name: 'Sugar Packets', category: 'F&B', unit: 'pack', currentStock: 1000, reorderPoint: 300, minStock: 150, maxStock: 2000, unitCost: 10 },
  ]
  await db.inventoryItem.createMany({ data: invData.map(item => ({ ...item, supplier: pick(['Nepal Linen','Kathmandu Fresh','Himalayan Amenity','Valley Maint']), location: pick(['Main Store','Kitchen Store','HK Store','Bar Store']), propertyId: prop1.id }))})
  console.log('  ✅ Inventory')

  // ─── 31. Stock Movements ──────────────────────────────────
  const allInventory = await db.inventoryItem.findMany()
  for (let i = 0; i < 30; i++) {
    const item = pick(allInventory)
    const type = pick(['purchase','sale','adjustment','return'])
    const qty = type === 'sale' ? -rand(1, 20) : rand(1, 50)
    await db.stockMovement.create({ data: { inventoryItemId: item.id, type, quantity: qty, reference: type === 'purchase' ? `PO-${rand(1000,9999)}` : type === 'sale' ? `ORD-${rand(1000,9999)}` : null, notes: `${type} of ${item.name}`, createdAt: daysFromNow(-rand(0, 14)), propertyId: prop1.id }})
  }
  console.log('  ✅ Stock movements')

  // ─── 32. Recipes & Ingredients ────────────────────────────
  const recipes = await Promise.all([
    db.recipe.create({ data: { name: 'Dal Bhat Set', category: 'food', outletId: outlets[0].id, servings: 1, instructions: 'Cook dal and rice separately. Serve with vegetables and pickle.', isActive: true, propertyId: prop1.id }}),
    db.recipe.create({ data: { name: 'Chicken Momo', category: 'food', outletId: outlets[0].id, servings: 4, instructions: 'Prepare filling, wrap in dough, steam for 15 minutes.', isActive: true, propertyId: prop1.id }}),
    db.recipe.create({ data: { name: 'Mojito', category: 'beverage', outletId: outlets[1].id, servings: 1, instructions: 'Muddle mint and lime, add rum and soda.', isActive: true, propertyId: prop1.id }}),
    db.recipe.create({ data: { name: 'Swedish Massage Oil Blend', category: 'housekeeping', outletId: outlets[2].id, servings: 1, instructions: 'Mix essential oils with carrier oil.', isActive: true, propertyId: prop1.id }}),
  ])
  // Link ingredients to recipes
  const riceItem = allInventory.find(i => i.name.includes('Rice'))
  const oilItem = allInventory.find(i => i.name.includes('Cooking Oil'))
  const sugarItem = allInventory.find(i => i.name.includes('Sugar'))
  if (riceItem) await db.recipeIngredient.create({ data: { recipeId: recipes[0].id, inventoryItemId: riceItem.id, quantity: 0.2, unit: 'kg', propertyId: prop1.id }})
  if (oilItem) await db.recipeIngredient.create({ data: { recipeId: recipes[0].id, inventoryItemId: oilItem.id, quantity: 0.05, unit: 'liter', propertyId: prop1.id }})
  if (riceItem) await db.recipeIngredient.create({ data: { recipeId: recipes[1].id, inventoryItemId: riceItem.id, quantity: 0.1, unit: 'kg', propertyId: prop1.id }})
  if (oilItem) await db.recipeIngredient.create({ data: { recipeId: recipes[1].id, inventoryItemId: oilItem.id, quantity: 0.03, unit: 'liter', propertyId: prop1.id }})
  if (sugarItem) await db.recipeIngredient.create({ data: { recipeId: recipes[2].id, inventoryItemId: sugarItem.id, quantity: 2, unit: 'pack', propertyId: prop1.id }})
  console.log('  ✅ Recipes & ingredients')

  // ─── 33. Vendors ──────────────────────────────────────────
  await db.vendor.createMany({ data: [
    { name: 'Nepal Linen Supply', contact: 'Krishna Shrestha', email: 'krishna@nepallinen.com', phone: '+977-1-4234567', category: 'Housekeeping', rating: 4.5, propertyId: prop1.id },
    { name: 'Kathmandu Fresh Foods', contact: 'Bhim Gurung', email: 'bhim@kathmandufresh.com', phone: '+977-1-4345678', category: 'F&B', rating: 4.2, propertyId: prop1.id },
    { name: 'Himalayan Amenity Co.', contact: 'Anil Pandey', email: 'anil@himalayanamenity.com', phone: '+977-1-4456789', category: 'Amenities', rating: 4.8, propertyId: prop1.id },
    { name: 'Tech Solutions Nepal', contact: 'Rajan Shakya', email: 'rajan@technepal.com', phone: '+977-1-4567890', category: 'IT', rating: 4.0, propertyId: prop1.id },
    { name: 'Valley Maintenance', contact: 'Dipendra KC', email: 'dipendra@valleymaint.com', phone: '+977-1-4678901', category: 'Maintenance', rating: 4.3, propertyId: prop1.id },
    { name: 'Nepal Wine House', contact: 'Suman Basnet', email: 'suman@nepalwine.com', phone: '+977-1-4789012', category: 'Beverages', rating: 4.6, propertyId: prop1.id },
    { name: 'Office World Nepal', contact: 'Mina Maharjan', email: 'mina@officeworld.com', phone: '+977-1-4890123', category: 'Office', rating: 3.9, propertyId: prop1.id },
    { name: 'Royal Laundry Services', contact: 'Gopal Rai', email: 'gopal@royallaundry.com', phone: '+977-1-4901234', category: 'Laundry', rating: 4.1, propertyId: prop1.id },
    { name: 'Peak Safety Equipment', contact: 'Hari Lama', email: 'hari@peaksafety.com', phone: '+977-1-4012345', category: 'Safety', rating: 4.7, propertyId: prop1.id },
    { name: 'Green Clean Nepal', contact: 'Sita Devi', email: 'sita@greenclean.com', phone: '+977-1-4123456', category: 'Cleaning', rating: 4.4, propertyId: prop1.id },
  ]})
  console.log('  ✅ Vendors')

  const allVendors = await db.vendor.findMany()

  // ─── 34. Purchase Orders ───────────────────────────────────
  const purchaseOrders = []
  for (let i = 0; i < 8; i++) {
    const vendor = pick(allVendors)
    const item = pick(allInventory)
    const po = await db.purchaseOrder.create({ data: { poNumber: `PO-${String(1000 + i).padStart(5, '0')}`, vendor: vendor.name, vendorId: vendor.id, expectedDelivery: daysFromNowStr(rand(1, 14)), items: JSON.stringify([{ name: item.name, quantity: rand(10, 100), unitPrice: item.unitCost, unit: item.unit }]), totalAmount: item.unitCost * rand(10, 100), status: pick(['pending','approved','ordered','delivered','delivered']), notes: null, propertyId: prop1.id }})
    purchaseOrders.push(po)
  }
  console.log('  ✅ Purchase orders')

  // ─── 35. Goods Received Notes ─────────────────────────────
  const deliveredPOs = purchaseOrders.filter(po => po.status === 'delivered')
  for (const po of deliveredPOs.slice(0, 3)) {
    const poItems = JSON.parse(po.items) as { name: string; quantity: number; unitPrice: number }[]
    const invItem = pick(allInventory)
    const receivedQty = poItems[0]?.quantity || rand(10, 50)
    const grn = await db.goodsReceivedNote.create({ data: { grnNumber: `GRN-${String(1000 + rand(1,99)).padStart(5, '0')}`, purchaseOrderId: po.id, receivedDate: daysFromNow(-rand(1, 7)), receivedBy: pick(['Gita Devkota','Ramesh Karki']), status: 'approved', propertyId: prop1.id }})
    await db.goodsReceivedNoteLine.create({ data: { grnId: grn.id, inventoryItemId: invItem.id, orderedQty: receivedQty, receivedQty, acceptedQty: receivedQty - rand(0, 2), rejectedQty: rand(0, 2), unitPrice: invItem.unitCost, propertyId: prop1.id }})
  }
  console.log('  ✅ Goods received notes')

  // ─── 36. Requisitions ──────────────────────────────────────
  for (let i = 0; i < 6; i++) {
    const emp = pick(allEmployees)
    const item = pick(allInventory)
    await db.requisition.create({ data: { department: pick(['Housekeeping','F&B','Maintenance','Front Desk']), requestor: `${emp.firstName} ${emp.lastName}`, items: JSON.stringify([{ name: item.name, quantity: rand(5, 50), unit: item.unit }]), status: pick(['pending','approved','received']), priority: pick(['low','normal','high']), totalItems: rand(1, 5), propertyId: prop1.id }})
  }
  console.log('  ✅ Requisitions')

  // ─── 37. Assets ───────────────────────────────────────────
  await db.asset.createMany({ data: [
    { name: 'Central AC Unit', category: 'HVAC', location: 'Main Building', purchaseDate: daysFromNow(-730), purchaseCost: 500000, currentValue: 350000, status: 'operational', propertyId: prop1.id },
    { name: 'Elevator #1', category: 'Infrastructure', location: 'Main Lobby', purchaseDate: daysFromNow(-1095), purchaseCost: 2000000, currentValue: 1200000, status: 'operational', propertyId: prop1.id },
    { name: 'Commercial Kitchen Range', category: 'F&B', location: 'Kitchen', purchaseDate: daysFromNow(-365), purchaseCost: 350000, currentValue: 300000, status: 'operational', propertyId: prop1.id },
    { name: 'Laundry Machine (Industrial)', category: 'Housekeeping', location: 'Laundry Room', purchaseDate: daysFromNow(-540), purchaseCost: 200000, currentValue: 140000, status: 'operational', propertyId: prop1.id },
    { name: 'Standby Generator 500KVA', category: 'Infrastructure', location: 'Generator Room', purchaseDate: daysFromNow(-900), purchaseCost: 1500000, currentValue: 900000, status: 'operational', propertyId: prop1.id },
    { name: 'Water Heater System', category: 'Plumbing', location: 'Boiler Room', purchaseDate: daysFromNow(-600), purchaseCost: 300000, currentValue: 200000, status: 'needs_repair', propertyId: prop1.id },
    { name: 'Fire Alarm System', category: 'Safety', location: 'All Floors', purchaseDate: daysFromNow(-400), purchaseCost: 250000, currentValue: 190000, status: 'operational', propertyId: prop1.id },
    { name: 'POS System', category: 'IT', location: 'Restaurant', purchaseDate: daysFromNow(-200), purchaseCost: 150000, currentValue: 120000, status: 'operational', propertyId: prop1.id },
    { name: 'Conference Room Projector', category: 'AV', location: 'Conference Room', purchaseDate: daysFromNow(-300), purchaseCost: 80000, currentValue: 55000, status: 'operational', propertyId: prop1.id },
    { name: 'Gym Equipment Set', category: 'Recreation', location: 'Gym', purchaseDate: daysFromNow(-450), purchaseCost: 200000, currentValue: 120000, status: 'operational', propertyId: prop1.id },
  ]})
  console.log('  ✅ Assets')

  // ─── 38. Fixed Assets & Depreciation ──────────────────────
  const fixedAssets = await Promise.all([
    db.fixedAsset.create({ data: { name: 'Hotel Building', category: 'building', location: 'Thamel', purchaseDate: daysAgoStr(3650), purchaseCost: 50000000, salvageValue: 5000000, usefulLifeYears: 30, accumulatedDepreciation: 15000000, netBookValue: 35000000, bookValue: 35000000, status: 'active', notes: 'Main building', propertyId: prop1.id }}),
    db.fixedAsset.create({ data: { name: 'Lobby Furniture Set', category: 'furniture', location: 'Lobby', purchaseDate: daysAgoStr(1095), purchaseCost: 2000000, salvageValue: 200000, usefulLifeYears: 10, accumulatedDepreciation: 600000, netBookValue: 1400000, bookValue: 1400000, status: 'active', propertyId: prop1.id }}),
    db.fixedAsset.create({ data: { name: 'Kitchen Equipment', category: 'equipment', location: 'Kitchen', purchaseDate: daysAgoStr(730), purchaseCost: 3500000, salvageValue: 350000, usefulLifeYears: 7, accumulatedDepreciation: 1000000, netBookValue: 2500000, bookValue: 2500000, status: 'active', propertyId: prop1.id }}),
    db.fixedAsset.create({ data: { name: 'Hotel Van - Toyota HiAce', category: 'vehicles', location: 'Parking', purchaseDate: daysAgoStr(1460), purchaseCost: 4000000, salvageValue: 400000, usefulLifeYears: 8, accumulatedDepreciation: 2700000, netBookValue: 1300000, bookValue: 1300000, status: 'active', propertyId: prop1.id }}),
    db.fixedAsset.create({ data: { name: 'Generator 500KVA', category: 'equipment', location: 'Generator Room', purchaseDate: daysAgoStr(900), purchaseCost: 1500000, salvageValue: 150000, usefulLifeYears: 10, accumulatedDepreciation: 400000, netBookValue: 1100000, bookValue: 1100000, status: 'active', propertyId: prop1.id }}),
    db.fixedAsset.create({ data: { name: 'Old Printer - HP LaserJet', category: 'it_equipment', location: 'Back Office', purchaseDate: daysAgoStr(1800), purchaseCost: 80000, salvageValue: 5000, usefulLifeYears: 5, accumulatedDepreciation: 75000, netBookValue: 5000, bookValue: 5000, status: 'disposed', disposedAt: daysFromNow(-30), disposalValue: 3000, notes: 'Replaced with new model', propertyId: prop1.id }}),
  ])
  // Depreciation entries for past 6 months
  for (const fa of fixedAssets) {
    if (fa.status !== 'active') continue
    const monthlyDep = Math.round((fa.purchaseCost - fa.salvageValue) / fa.usefulLifeYears / 12)
    for (let m = 5; m >= 0; m--) {
      const period = `2026-${String(3 - m + 1).padStart(2, '0')}`
      const before = fa.netBookValue + monthlyDep * (5 - m)
      const after = before - monthlyDep
      try {
        await db.depreciationEntry.create({ data: { assetId: fa.id, period, amount: monthlyDep, method: 'straight_line', bookValueBefore: before, bookValueAfter: after, propertyId: prop1.id }})
      } catch { /* skip duplicate period */ }
    }
  }
  // Asset disposal for the disposed printer
  const disposedAsset = fixedAssets.find(fa => fa.status === 'disposed')
  if (disposedAsset) {
    await db.assetDisposal.create({ data: { assetId: disposedAsset.id, disposalDate: daysAgoStr(30), disposalValue: 3000, bookValueAtDisposal: 5000, gainLoss: -2000, reason: 'Replaced with new model', propertyId: prop1.id }})
  }
  console.log('  ✅ Fixed assets, depreciation & disposals')

  // ─── 39. Ledger Accounts (Chart of Accounts) ──────────────
  const ledgerAccounts = await Promise.all([
    // Assets (1000-1999)
    db.ledgerAccount.create({ data: { code: '1000', name: 'Current Assets', type: 'asset', subtype: 'current', description: 'Current Assets', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '1100', name: 'Cash in Hand', type: 'asset', subtype: 'cash', description: 'Cash at front desk and petty cash', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '1200', name: 'Bank Accounts', type: 'asset', subtype: 'bank', description: 'All bank balances', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '1210', name: 'Nabil Bank - Current', type: 'asset', subtype: 'bank', description: 'Nabil Bank current account', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '1220', name: 'Global IME - Savings', type: 'asset', subtype: 'bank', description: 'Global IME savings account', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '1300', name: 'Accounts Receivable', type: 'asset', subtype: 'receivable', description: 'City ledger and receivables', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '1400', name: 'Inventory', type: 'asset', subtype: 'current', description: 'Hotel inventory', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '1500', name: 'Prepaid Expenses', type: 'asset', subtype: 'current', description: 'Prepaid expenses', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '1600', name: 'Fixed Assets', type: 'asset', subtype: 'non_current', description: 'Fixed assets at cost', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '1700', name: 'Accumulated Depreciation', type: 'asset', subtype: 'non_current', description: 'Accumulated depreciation contra asset', propertyId: prop1.id }}),
    // Liabilities (2000-2999)
    db.ledgerAccount.create({ data: { code: '2000', name: 'Current Liabilities', type: 'liability', subtype: 'current', description: 'Current liabilities', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '2100', name: 'Accounts Payable', type: 'liability', subtype: 'payable', description: 'Vendor payables', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '2200', name: 'Accrued Expenses', type: 'liability', subtype: 'current', description: 'Accrued expenses', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '2300', name: 'Guest Deposits', type: 'liability', subtype: 'current', description: 'Advance deposits from guests', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '2400', name: 'VAT Payable', type: 'liability', subtype: 'current', description: 'VAT payable to government', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '2500', name: 'TDS Payable', type: 'liability', subtype: 'current', description: 'TDS payable to government', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '2600', name: 'Salary Payable', type: 'liability', subtype: 'current', description: 'Salary payable', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '2700', name: 'PF Payable', type: 'liability', subtype: 'current', description: 'Provident Fund payable', propertyId: prop1.id }}),
    // Equity (3000-3999)
    db.ledgerAccount.create({ data: { code: '3000', name: 'Owners Equity', type: 'equity', subtype: 'equity_account', description: 'Owners equity', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '3100', name: 'Retained Earnings', type: 'equity', subtype: 'equity_account', description: 'Retained earnings', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '3200', name: 'Current Year Earnings', type: 'equity', subtype: 'equity_account', description: 'Profit or loss for the current year', propertyId: prop1.id }}),
    // Revenue (4000-4999)
    db.ledgerAccount.create({ data: { code: '4000', name: 'Room Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Revenue from room sales', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '4100', name: 'F&B Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Food and beverage revenue', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '4200', name: 'Spa Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Spa and wellness revenue', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '4300', name: 'Event Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Event and banquet revenue', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '4400', name: 'Laundry Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Laundry service revenue', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '4500', name: 'Other Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Miscellaneous revenue', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '4600', name: 'Service Charge Revenue', type: 'revenue', subtype: 'revenue_account', description: 'Service charge collected', propertyId: prop1.id }}),
    // Expenses (5000-5999)
    db.ledgerAccount.create({ data: { code: '5000', name: 'Payroll Expenses', type: 'expense', subtype: 'expense_account', description: 'Salaries, wages, and benefits', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '5100', name: 'F&B Cost of Sales', type: 'expense', subtype: 'expense_account', description: 'Food and beverage cost', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '5200', name: 'Utilities', type: 'expense', subtype: 'expense_account', description: 'Electricity, water, gas', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '5300', name: 'Maintenance & Repairs', type: 'expense', subtype: 'expense_account', description: 'Building and equipment maintenance', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '5400', name: 'Housekeeping Supplies', type: 'expense', subtype: 'expense_account', description: 'Cleaning and amenity supplies', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '5500', name: 'Marketing Expenses', type: 'expense', subtype: 'expense_account', description: 'Advertising and marketing', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '5600', name: 'Depreciation Expense', type: 'expense', subtype: 'expense_account', description: 'Depreciation of fixed assets', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '5700', name: 'Insurance Expense', type: 'expense', subtype: 'expense_account', description: 'Insurance premiums', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '5800', name: 'OTA Commission', type: 'expense', subtype: 'expense_account', description: 'OTA and agent commissions', propertyId: prop1.id }}),
    db.ledgerAccount.create({ data: { code: '5900', name: 'Administrative Expenses', type: 'expense', subtype: 'expense_account', description: 'General administrative expenses', propertyId: prop1.id }}),
  ])
  console.log('  ✅ Ledger accounts (chart of accounts)')

  // ─── 40. Journal Entries ──────────────────────────────────
  const cashAccount = ledgerAccounts.find(a => a.code === '1100')!
  const roomRevenueAccount = ledgerAccounts.find(a => a.code === '4000')!
  const fnbRevenueAccount = ledgerAccounts.find(a => a.code === '4100')!
  const payrollAccount = ledgerAccounts.find(a => a.code === '5000')!
  const salaryPayableAccount = ledgerAccounts.find(a => a.code === '2600')!
  const bankAccount_ = ledgerAccounts.find(a => a.code === '1210')!
  const vatPayableAccount = ledgerAccounts.find(a => a.code === '2400')!

  // Journal entry 1: Room charges posting
  const je1 = await db.journalEntry.create({ data: { date: daysFromNow(-1), description: 'Daily room revenue posting', reference: 'NA-' + daysAgoStr(1), fiscalYear: '2025/26', voucherType: 'Journal', voucherNo: 'JV-001', status: 'posted', sourceModule: 'night_audit', createdBy: adminId, postedBy: adminId, postedAt: daysFromNow(-1), propertyId: prop1.id }})
  const roomRev = randFloat(80000, 150000)
  await db.journalEntryLine.createMany({ data: [
    { entryId: je1.id, accountId: cashAccount.id, debit: roomRev, credit: 0, propertyId: prop1.id },
    { entryId: je1.id, accountId: roomRevenueAccount.id, debit: 0, credit: roomRev, propertyId: prop1.id },
  ]})

  // Journal entry 2: F&B revenue
  const je2 = await db.journalEntry.create({ data: { date: daysFromNow(-1), description: 'F&B revenue posting', reference: 'POS-DAILY', fiscalYear: '2025/26', voucherType: 'Journal', voucherNo: 'JV-002', status: 'posted', sourceModule: 'pos', createdBy: adminId, postedBy: adminId, postedAt: daysFromNow(-1), propertyId: prop1.id }})
  const fnbRev = randFloat(20000, 50000)
  await db.journalEntryLine.createMany({ data: [
    { entryId: je2.id, accountId: cashAccount.id, debit: fnbRev, credit: 0, propertyId: prop1.id },
    { entryId: je2.id, accountId: fnbRevenueAccount.id, debit: 0, credit: fnbRev, propertyId: prop1.id },
  ]})

  // Journal entry 3: Payroll
  const je3 = await db.journalEntry.create({ data: { date: daysFromNow(-5), description: 'Monthly payroll posting', reference: 'PAY-2026-03', fiscalYear: '2025/26', voucherType: 'Payment', voucherNo: 'PV-001', status: 'posted', sourceModule: 'payroll', createdBy: adminId, postedBy: adminId, postedAt: daysFromNow(-5), propertyId: prop1.id }})
  const payrollAmt = randFloat(500000, 800000)
  await db.journalEntryLine.createMany({ data: [
    { entryId: je3.id, accountId: payrollAccount.id, debit: payrollAmt, credit: 0, propertyId: prop1.id },
    { entryId: je3.id, accountId: bankAccount_.id, debit: 0, credit: payrollAmt * 0.7, propertyId: prop1.id },
    { entryId: je3.id, accountId: salaryPayableAccount.id, debit: 0, credit: payrollAmt * 0.3, propertyId: prop1.id },
  ]})
  console.log('  ✅ Journal entries & lines')

  // ─── 41. Accounting Periods ───────────────────────────────
  const currentYear = new Date().getFullYear()
  const currentMonth = new Date().getMonth()
  for (let m = 0; m < 12; m++) {
    const periodStr = `${currentYear}-${String(m + 1).padStart(2, '0')}`
    const startDate = new Date(currentYear, m, 1)
    const endDate = new Date(currentYear, m + 1, 0)
    const isPast = m < currentMonth
    try {
      await db.accountingPeriod.create({ data: { period: periodStr, periodType: 'month', startDate, endDate, status: isPast ? 'closed' : 'open', closedBy: isPast ? adminId : null, closedAt: isPast ? endDate : null, propertyId: prop1.id }})
    } catch { /* skip duplicate */ }
  }
  // Fiscal year
  try {
    await db.accountingPeriod.create({ data: { period: `${currentYear}`, periodType: 'year', startDate: new Date(currentYear, 0, 1), endDate: new Date(currentYear, 11, 31), status: 'open', propertyId: prop1.id }})
  } catch { /* skip */ }
  console.log('  ✅ Accounting periods')

  // ─── 42. Budgets ──────────────────────────────────────────
  const budgetAccounts = [
    { name: 'Room Revenue Budget', code: '4000', dept: null, amount: 5000000 },
    { name: 'F&B Revenue Budget', code: '4100', dept: null, amount: 2000000 },
    { name: 'Payroll Budget', code: '5000', dept: null, amount: 6000000 },
    { name: 'Utilities Budget', code: '5200', dept: null, amount: 500000 },
    { name: 'Marketing Budget', code: '5500', dept: 'Sales & Marketing', amount: 300000 },
    { name: 'Maintenance Budget', code: '5300', dept: 'Maintenance', amount: 200000 },
  ]
  for (const ba of budgetAccounts) {
    const monthlyAmount = Math.round(ba.amount / 12)
    for (let m = 0; m < 3; m++) {
      const periodStr = `${currentYear}-${String(currentMonth - m + 1).padStart(2, '0')}`
      await db.budget.create({ data: { name: ba.name, fiscalYear: String(currentYear), period: periodStr, accountCode: ba.code, accountName: ba.name, department: ba.dept, budgetedAmount: monthlyAmount, actualAmount: Math.round(monthlyAmount * randFloat(0.7, 1.3)), propertyId: prop1.id }})
    }
  }
  console.log('  ✅ Budgets')

  // ─── 43. Cost Centers ─────────────────────────────────────
  const costCenters = await Promise.all([
    db.costCenter.create({ data: { code: 'CC-FO', name: 'Front Office', type: 'department', department: 'Front Office', budgetAllocated: 500000, budgetUsed: randFloat(200000, 400000), propertyId: prop1.id }}),
    db.costCenter.create({ data: { code: 'CC-FNB', name: 'Food & Beverage', type: 'department', department: 'Food & Beverage', budgetAllocated: 800000, budgetUsed: randFloat(400000, 700000), propertyId: prop1.id }}),
    db.costCenter.create({ data: { code: 'CC-HK', name: 'Housekeeping', type: 'department', department: 'Housekeeping', budgetAllocated: 300000, budgetUsed: randFloat(150000, 280000), propertyId: prop1.id }}),
    db.costCenter.create({ data: { code: 'CC-MNT', name: 'Maintenance', type: 'department', department: 'Maintenance', budgetAllocated: 200000, budgetUsed: randFloat(80000, 180000), propertyId: prop1.id }}),
    db.costCenter.create({ data: { code: 'CC-ADM', name: 'Administration', type: 'department', department: 'Admin', budgetAllocated: 150000, budgetUsed: randFloat(50000, 120000), propertyId: prop1.id }}),
  ])
  console.log('  ✅ Cost centers')

  // ─── 44. Bank Accounts ────────────────────────────────────
  const bankAccounts = await Promise.all([
    db.bankAccount.create({ data: { bankName: 'Nabil Bank', accountNumber: 'NB-001-234567', accountType: 'checking', currency: 'NPR', currentBalance: 8500000, availableBalance: 8200000, openingBalance: 5000000, branch: 'Thamel Branch', ifscSwiftCode: 'NABILNPWXXX', status: 'active', propertyId: prop1.id }}),
    db.bankAccount.create({ data: { bankName: 'Global IME', accountNumber: 'GIME-002-345678', accountType: 'savings', currency: 'NPR', currentBalance: 3200000, availableBalance: 3000000, openingBalance: 2000000, branch: 'Kamaladi Branch', ifscSwiftCode: 'GLBENPKAXXX', status: 'active', propertyId: prop1.id }}),
    db.bankAccount.create({ data: { bankName: 'NIC Asia Bank', accountNumber: 'NIC-003-456789', accountType: 'checking', currency: 'NPR', currentBalance: 1500000, availableBalance: 1400000, openingBalance: 1000000, branch: 'Durbarmarg Branch', ifscSwiftCode: 'NICAENPKAXXX', status: 'active', propertyId: prop1.id }}),
  ])
  console.log('  ✅ Bank accounts')

  // ─── 45. Bank Transactions ────────────────────────────────
  for (const bankAcct of bankAccounts) {
    let runningBalance = bankAcct.openingBalance
    for (let d = -30; d <= 0; d++) {
      if (Math.random() > 0.6) continue // skip some days
      const isCredit = Math.random() > 0.4
      const amount = randFloat(50000, 500000)
      if (isCredit) { runningBalance += amount } else { runningBalance -= amount }
      await db.bankTransaction.create({ data: { bankAccountId: bankAcct.id, date: daysAgoStr(-d), description: isCredit ? pick(['Guest payment received','OTA settlement','Corporate payment','Event advance']) : pick(['Vendor payment','Salary disbursement','Utility payment','Tax payment']), reference: `TXN-${randomBytes(3).toString('hex').toUpperCase()}`, debit: isCredit ? 0 : amount, credit: isCredit ? amount : 0, balance: runningBalance, type: isCredit ? 'deposit' : 'withdrawal', status: d < -1 ? 'posted' : pick(['posted','pending']), propertyId: prop1.id }})
    }
  }
  console.log('  ✅ Bank transactions')

  // ─── 46. Reconciliations ──────────────────────────────────
  for (const bankAcct of bankAccounts) {
    await db.reconciliation.create({ data: { accountId: bankAcct.id, accountName: bankAcct.bankName, accountCode: bankAcct.accountNumber, bankName: bankAcct.bankName, statementDate: daysFromNow(-5), statementBalance: bankAcct.currentBalance - randFloat(0, 50000), bookBalance: bankAcct.currentBalance, difference: randFloat(-50000, 50000), status: pick(['pending','reconciled','discrepancy']), reconciledBy: pick(['admin-001','staff-012']), propertyId: prop1.id }})
  }
  console.log('  ✅ Reconciliations')

  // ─── 47. Invoices ─────────────────────────────────────────
  const vendorInvoices = [
    { vendorName: 'Nepal Linen Supply', items: [{ desc: 'Bath Towels x100', qty: 100, price: 350 }, { desc: 'Bed Sheets x50', qty: 50, price: 800 }] },
    { vendorName: 'Kathmandu Fresh Foods', items: [{ desc: 'Rice 25kg x10', qty: 10, price: 2000 }, { desc: 'Cooking Oil 5L x5', qty: 5, price: 1200 }] },
    { vendorName: 'Himalayan Amenity Co.', items: [{ desc: 'Shampoo x200', qty: 200, price: 120 }, { desc: 'Soap x300', qty: 300, price: 80 }] },
  ]
  for (let i = 0; i < vendorInvoices.length; i++) {
    const inv = vendorInvoices[i]
    let subtotal = 0
    const invoice = await db.invoice.create({ data: { invoiceNumber: `INV-${String(1000 + i).padStart(5, '0')}`, type: 'purchase', vendorName: inv.vendorName, date: daysFromNow(-rand(1, 14)), dueDate: daysFromNow(rand(7, 30)), status: pick(['Draft','Sent','Paid','Overdue']), subtotal: 0, taxAmount: 0, totalAmount: 0, createdBy: adminId, propertyId: prop1.id }})
    for (const item of inv.items) {
      const lineTotal = item.qty * item.price
      const tax = lineTotal * 0.13
      subtotal += lineTotal
      await db.invoiceLineItem.create({ data: { invoiceId: invoice.id, description: item.desc, quantity: item.qty, unitPrice: item.price, taxRate: 13, totalAmount: lineTotal + tax, propertyId: prop1.id }})
    }
    const taxAmt = subtotal * 0.13
    await db.invoice.update({ where: { id: invoice.id }, data: { subtotal, taxAmount: taxAmt, totalAmount: subtotal + taxAmt, paidAmount: invoice.status === 'Paid' ? subtotal + taxAmt : 0 }})
  }
  console.log('  ✅ Invoices')

  // ─── 48. Tax Returns ──────────────────────────────────────
  for (let m = 2; m >= 0; m--) {
    const periodStr = `${currentYear}-${String(currentMonth - m + 1).padStart(2, '0')}`
    const totalSales = randFloat(3000000, 8000000)
    const totalPurchases = randFloat(1000000, 3000000)
    const vatOutput = totalSales * 0.13
    const vatInput = totalPurchases * 0.13
    try {
      await db.taxReturn.create({ data: { period: periodStr, periodType: 'monthly', totalSales, totalPurchases, vatOutput, vatInput, vatPayable: vatOutput - vatInput, tdsWithheld: randFloat(50000, 200000), tdsDeposited: randFloat(50000, 200000), status: m === 0 ? 'draft' : pick(['filed','paid']), filedBy: m === 0 ? null : 'staff-012', propertyId: prop1.id }})
    } catch { /* skip duplicate */ }
  }
  console.log('  ✅ Tax returns')

  // ─── 49. Tax Deductions (TDS) ─────────────────────────────
  await db.taxDeduction.createMany({ data: [
    { transactionDate: daysAgoStr(5), transactionRef: 'INV-001000', deducteeName: 'Nepal Linen Supply', deducteePAN: '301234567', tdsSection: '194C', amount: 115000, tdsRate: 2, tdsAmount: 2300, deposited: true, depositedDate: daysAgoStr(3), challanRef: 'CHN-2026-001', period: `2026-${String(currentMonth + 1).padStart(2, '0')}`, propertyId: prop1.id },
    { transactionDate: daysAgoStr(10), transactionRef: 'INV-001001', deducteeName: 'Kathmandu Fresh Foods', deducteePAN: '302345678', tdsSection: '194C', amount: 26000, tdsRate: 2, tdsAmount: 520, deposited: false, period: `2026-${String(currentMonth + 1).padStart(2, '0')}`, propertyId: prop1.id },
    { transactionDate: daysAgoStr(15), transactionRef: 'INV-001002', deducteeName: 'Tech Solutions Nepal', deducteePAN: '303456789', tdsSection: '194J', amount: 150000, tdsRate: 10, tdsAmount: 15000, deposited: true, depositedDate: daysAgoStr(10), challanRef: 'CHN-2026-002', period: `2026-${String(currentMonth).padStart(2, '0')}`, propertyId: prop1.id },
  ]})
  console.log('  ✅ Tax deductions')

  // ─── 50. Profit Centers ───────────────────────────────────
  await db.profitCenter.createMany({ data: [
    { name: 'Rooms', code: 'PC-ROOM', revenue: 5000000, directCosts: 0, laborCosts: 2000000, materialCosts: 500000, overheadCosts: 1000000, grossProfit: 1500000, marginPct: 30, period: `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`, propertyId: prop1.id },
    { name: 'Food & Beverage', code: 'PC-FNB', revenue: 2000000, directCosts: 800000, laborCosts: 500000, materialCosts: 200000, overheadCosts: 100000, grossProfit: 400000, marginPct: 20, period: `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`, propertyId: prop1.id },
    { name: 'Spa & Wellness', code: 'PC-SPA', revenue: 500000, directCosts: 100000, laborCosts: 200000, materialCosts: 50000, overheadCosts: 50000, grossProfit: 100000, marginPct: 20, period: `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`, propertyId: prop1.id },
  ]})
  console.log('  ✅ Profit centers')

  // ─── 51. Channels ─────────────────────────────────────────
  await db.channel.createMany({ data: [
    { name: 'Booking.com', type: 'OTA', commissionRate: 15, status: 'connected', propertyId: prop1.id },
    { name: 'Agoda', type: 'OTA', commissionRate: 12, status: 'connected', propertyId: prop1.id },
    { name: 'Expedia', type: 'OTA', commissionRate: 14, status: 'connected', propertyId: prop1.id },
    { name: 'Direct Website', type: 'Direct', commissionRate: 0, status: 'connected', propertyId: prop1.id },
    { name: 'Corporate Accounts', type: 'Corporate', commissionRate: 0, status: 'connected', propertyId: prop1.id },
    { name: 'Travel Agents', type: 'Wholesale', commissionRate: 10, status: 'connected', propertyId: prop1.id },
  ]})
  console.log('  ✅ Channels')

  // ─── 52. Competitor Rates ─────────────────────────────────
  const competitors = ['Hyatt Regency Kathmandu', 'Radisson Hotel Kathmandu', 'Hotel Annapurna', 'Soaltee Crowne Plaza']
  const compRoomTypes = ['standard', 'deluxe', 'suite']
  for (const comp of competitors) {
    for (const rt of compRoomTypes) {
      for (let d = -3; d <= 10; d++) {
        const rate = rt === 'standard' ? randFloat(4000, 7000) : rt === 'deluxe' ? randFloat(7000, 12000) : randFloat(15000, 30000)
        try {
          await db.competitorRate.create({ data: { competitorName: comp, roomType: rt, date: daysAgoStr(-d), rate, currency: 'NPR', source: pick(['manual','ota']), occupancyPct: randFloat(40, 95), propertyId: prop1.id }})
        } catch { /* skip duplicate */ }
      }
    }
  }
  console.log('  ✅ Competitor rates')

  // ─── 53. Events ───────────────────────────────────────────
  await db.event.createMany({ data: [
    { name: 'Sharma-Poudel Wedding', organizerName: 'Raj Sharma', organizerPhone: '+977-98510-11111', eventType: 'wedding', venue: 'Grand Ballroom', startDate: daysFromNow(7), endDate: daysFromNow(7), expectedPax: 200, totalRevenue: 500000, depositAmount: 500000, depositPaid: 250000, status: 'confirmed', propertyId: prop1.id },
    { name: 'TechCorp Annual Conference', organizerName: 'Bikash Neupane', organizerPhone: '+977-98510-22222', eventType: 'conference', venue: 'Conference Hall A', startDate: daysFromNow(14), endDate: daysFromNow(15), expectedPax: 150, totalRevenue: 300000, depositAmount: 300000, depositPaid: 300000, status: 'confirmed', propertyId: prop1.id },
    { name: 'Board Meeting - ABC Ltd', organizerName: 'Sita Basnet', organizerPhone: '+977-98510-33333', eventType: 'meeting', venue: 'Board Room', startDate: daysFromNow(3), endDate: daysFromNow(3), expectedPax: 20, totalRevenue: 25000, depositAmount: 25000, depositPaid: 25000, status: 'confirmed', propertyId: prop1.id },
  ]})
  console.log('  ✅ Events')

  // ─── 54. Activity Logs ────────────────────────────────────
  const logActions = [
    { action: 'check_in', module: 'Front Desk', details: 'Guest checked in to Room 201' },
    { action: 'check_out', module: 'Front Desk', details: 'Guest checked out from Room 305' },
    { action: 'reservation_created', module: 'Reservations', details: 'New reservation created' },
    { action: 'payment_received', module: 'Accounting', details: 'Payment of NPR 25,000 received' },
    { action: 'room_status_change', module: 'Rooms', details: 'Room 112 status changed to dirty' },
    { action: 'hk_completed', module: 'Housekeeping', details: 'Room 208 cleaning completed' },
    { action: 'pos_order', module: 'POS', details: 'Order placed at Restaurant' },
    { action: 'night_audit', module: 'Operations', details: 'Night audit completed' },
    { action: 'rate_update', module: 'Revenue', details: 'BAR rate updated' },
    { action: 'guest_update', module: 'CRM', details: 'Guest profile updated' },
  ]
  const authUsers = [adminId, gmId, staffId]
  for (let i = 0; i < 20; i++) {
    const a = pick(logActions)
    const uid = pick(authUsers)
    const user = await db.authUser.findUnique({ where: { id: uid } })
    await db.activityLog.create({ data: { userId: uid, userName: user ? `${user.firstName} ${user.lastName}` : 'Unknown', action: a.action, module: a.module, details: a.details, ipAddress: `192.168.1.${rand(1, 254)}`, createdAt: daysFromNow(-rand(0, 7)), propertyId: prop1.id }})
  }
  console.log('  ✅ Activity logs')

  // ─── 55. Night Audit Records ──────────────────────────────
  for (let d = -7; d <= -1; d++) {
    const businessDate = daysFromNow(d)
    const occupied = rand(25, 55)
    const roomRev = occupied * randFloat(4000, 8000)
    const fnbRev = randFloat(15000, 45000)
    const otherRev = randFloat(2000, 10000)
    const totalRev = roomRev + fnbRev + otherRev
    await db.nightAudit.create({ data: { businessDate, status: 'completed', startedBy: pick([staffId, 'staff-005']), completedBy: pick([staffId, 'staff-005']), startedAt: new Date(businessDate.getTime() + 3600000), completedAt: new Date(businessDate.getTime() + 7200000), roomRevenue: roomRev, fAndBRevenue: fnbRev, otherRevenue: otherRev, totalRevenue: totalRev, totalTax: totalRev * 0.13, occupancy: Math.round(occupied / 81 * 100), totalRooms: 81, occupiedRooms: occupied, arrivals: rand(3, 10), departures: rand(2, 8), adr: Math.round(roomRev / occupied), revpar: Math.round(totalRev / 81), notes: null, propertyId: prop1.id }})
  }
  console.log('  ✅ Night audit records')

  // ─── 56. Room Rate Postings ───────────────────────────────
  const allFolios = await db.folio.findMany()
  for (const folio of allFolios.slice(0, 10)) {
    const res = allReservations.find(r => r.id === folio.reservationId)
    if (!res || !res.roomId) continue
    const nights = Math.max(1, Math.ceil((res.checkOut.getTime() - res.checkIn.getTime()) / 86400000))
    for (let d = 0; d < Math.min(nights, 3); d++) {
      const postingDate = new Date(res.checkIn.getTime() + d * 86400000)
      const rate = res.roomRate || 5500
      const tax = rate * 0.13
      const service = rate * 0.10
      await db.roomRatePosting.create({ data: { reservationId: res.id, folioId: folio.id, roomId: res.roomId, postingDate, roomRate: rate, taxAmount: tax, serviceCharge: service, totalAmount: rate + tax + service, postedBy: adminId, propertyId: prop1.id }})
    }
  }
  console.log('  ✅ Room rate postings')

  // ─── 57. Cashier Shifts ───────────────────────────────────
  let sessionCounter = 0
  for (let d = -9; d <= 0; d++) {
    const emp = pick(allEmployees)
    const isClosed = d < 0
    const payments = randFloat(20000, 80000)
    const refunds = randFloat(0, 3000)
    const closing = isClosed ? randFloat(45000, 55000) : null
    const variance = closing !== null ? closing - 50000 - payments + refunds : null
    const txnCount = Math.floor(rand(8, 45))
    sessionCounter++
    await db.cashierShift.create({
      data: {
        sessionNo: sessionCounter,
        cashierName: `${emp.firstName} ${emp.lastName}`,
        cashierId: emp.id,
        shiftType: d < 0 ? (d % 2 === 0 ? 'morning' : 'evening') : 'evening',
        startDate: daysFromNow(d),
        endDate: isClosed ? daysFromNow(d) : null,
        openingFloat: 50000,
        closingFloat: closing,
        totalPayments: payments,
        totalRefunds: refunds,
        variance,
        transactionCount: txnCount,
        status: isClosed ? 'closed' : 'open',
        propertyId: prop1.id,
      },
    })
  }
  console.log('  ✅ Cashier shifts')

  // ─── 57b. Shift-aligned payments ──────────────────────────
  const shifts = await db.cashierShift.findMany({ orderBy: { sessionNo: 'asc' } })
  const banks = ['NIC Asia Bank', 'Nabil Bank', 'Global IME Bank', 'Nepal Investment Bank', 'Prabhu Bank']
  const wallets = ['eSewa', 'Khalti', 'IME Pay', 'ConnectIPS']
  const cardTypes = ['visa', 'mastercard', 'amex']

  for (const shift of shifts) {
    if (shift.status === 'open') continue
    const shiftStart = new Date(shift.startDate)
    const shiftEnd = shift.endDate ? new Date(shift.endDate) : new Date(shiftStart.getTime() + 8 * 3600000)
    const numPayments = rand(5, 15)

    for (let p = 0; p < numPayments; p++) {
      const payTime = new Date(shiftStart.getTime() + Math.random() * (shiftEnd.getTime() - shiftStart.getTime()))
      const methodRoll = Math.random()
      let payMethod: string, ref: string | null = null, card: string | null = null

      if (methodRoll < 0.3) {
        payMethod = 'cash'
      } else if (methodRoll < 0.5) {
        payMethod = 'card'
        card = pick(cardTypes)
      } else if (methodRoll < 0.65) {
        payMethod = 'bank_transfer'
        ref = pick(banks)
      } else if (methodRoll < 0.78) {
        payMethod = 'cheque'
        ref = pick(banks)
      } else if (methodRoll < 0.9) {
        payMethod = 'voucher'
        ref = pick(wallets)
      } else {
        payMethod = 'city_ledger'
        ref = 'Corporate Account'
      }

      await db.folioPayment.create({
        data: {
          folioId: pick(allFolios).id,
          paymentMethod: payMethod,
          amount: randFloat(1000, 25000),
          reference: ref,
          cardType: card,
          status: 'completed',
          createdAt: payTime,
          propertyId: prop1.id,
        },
      })
    }
  }
  console.log('  ✅ Shift-aligned payments')

  // ─── 58. Support Tickets ──────────────────────────────────
  for (let i = 0; i < 5; i++) {
    const emp = pick(allEmployees)
    await db.supportTicket.create({ data: { ticketNo: `TKT-${String(1000 + i).padStart(5, '0')}`, subject: pick(['WiFi not working in Room 305','Request for extra pillows','Billing discrepancy','Training for POS system','AC noise in Room 410']), description: 'Guest reported issue requiring attention', category: pick(['general','technical','billing','training','bug']), priority: pick(['low','normal','high','urgent']), status: pick(['open','in_progress','resolved']), createdBy: emp.id, createdByName: `${emp.firstName} ${emp.lastName}`, department: emp.department, propertyId: prop1.id }})
  }
  console.log('  ✅ Support tickets')

  // ─── 59. Work Orders ──────────────────────────────────────
  for (let i = 0; i < 8; i++) {
    await db.workOrder.create({ data: { roomId: pick(allRooms).id, title: pick(['AC Repair','Plumbing Fix','TV Replacement','Wi-Fi Fix','Furniture Repair','Light Fix','Door Lock Repair','Paint Touch-up']), description: 'Maintenance request from housekeeping', priority: pick(['low','normal','high','emergency']), status: pick(['open','assigned','in_progress','completed']), category: pick(['electrical','plumbing','hvac','furniture','painting','general']), assignedTo: pick(allEmployees).id, reportedBy: pick(authUsers), propertyId: prop1.id }})
  }
  console.log('  ✅ Work orders')

  // ─── 60. Security Events, Waitlist, WakeUpCalls ──────────
  await db.securityEvent.createMany({ data: [
    { type: 'auth_success', level: 'info', userId: adminId, path: '/api/auth/profile', method: 'GET' },
    { type: 'auth_failure', level: 'warning', email: 'unknown@test.com', path: '/api/auth/profile', method: 'GET' },
  ]})
  await db.waitlistEntry.createMany({ data: [
    { guestName: 'Corporate Client', contactPhone: '+977-98510-99999', roomPreference: 'Deluxe Suite', roomTypeId: roomTypes[4].id, checkInDate: daysFromNowStr(5), checkOutDate: daysFromNowStr(8), adults: 2, priority: 'High', notes: 'VIP corporate', propertyId: prop1.id },
    { guestName: 'Walk-in Guest', contactPhone: '+977-98510-88888', roomTypeId: roomTypes[0].id, checkInDate: daysFromNowStr(7), checkOutDate: daysFromNowStr(10), adults: 1, priority: 'Normal', propertyId: prop1.id },
  ]})
  await db.wakeUpCall.createMany({ data: [
    { roomNumber: '201', guestName: 'John Smith', scheduledTime: '06:00', date: daysFromNowStr(1), status: 'Pending', propertyId: prop1.id },
    { roomNumber: '305', guestName: 'Priya Sharma', scheduledTime: '05:30', date: daysFromNowStr(1), status: 'Pending', propertyId: prop1.id },
  ]})
  console.log('  ✅ Security, waitlist, wake-up calls')

  // ─── 61. Room Restrictions ────────────────────────────────
  await db.roomRestriction.createMany({ data: [
    { roomTypeId: roomTypes[0].id, date: daysFromNow(10), restrictionType: 'stop_sell', reason: 'Floor maintenance', propertyId: prop1.id },
    { roomTypeId: roomTypes[2].id, date: daysFromNow(5), restrictionType: 'min_los', value: 3, reason: 'Festival season', propertyId: prop1.id },
  ]})
  console.log('  ✅ Room restrictions')

  // ─── 62. Booking Contacts ─────────────────────────────────
  for (const res of allReservations.slice(0, 10)) {
    const guest = res.guest
    try {
      await db.bookingContact.create({ data: { reservationId: res.id, contactType: pick(['person','company','travel_agent']), salutation: Math.random() > 0.5 ? 'Mr' : 'Ms', firstName: guest?.firstName, lastName: guest?.lastName, email: guest?.email, phone: guest?.phone, companyName: Math.random() > 0.7 ? pick(['TechCorp Inc.','Global Solutions','Adventure Nepal']) : null, city: guest?.city, country: guest?.country, propertyId: prop1.id }})
    } catch { /* skip if duplicate */ }
  }
  console.log('  ✅ Booking contacts')

  // ─── 63. Guest Documents ──────────────────────────────────
  for (const res of allReservations.filter(r => r.status === 'checked_in').slice(0, 8)) {
    const guest = res.guest
    const isNepali = guest?.nationality === 'Nepali'
    await db.guestDocument.create({ data: { reservationId: res.id, guestId: res.guestId, docType: isNepali ? 'national_id' : 'passport', docNumber: isNepali ? `${rand(10,99)}-${rand(100000,999999)}` : `${pick(['P','A','N'])}${rand(10000000,99999999)}`, issueCountry: guest?.country || 'Nepal', notes: 'Verified at check-in', propertyId: prop1.id }})
  }
  console.log('  ✅ Guest documents')

  // ─── 64. Loyalty Transactions ─────────────────────────────
  for (const guest of allGuests.slice(0, 10)) {
    // Earn points
    await db.loyaltyTransaction.create({ data: { guestId: guest.id, type: 'earn', points: rand(100, 2000), description: 'Points earned from stay', reference: pick(allReservations).id, createdBy: 'system', propertyId: prop1.id }})
    // Some redeem
    if (Math.random() > 0.6 && guest.loyaltyPoints > 500) {
      await db.loyaltyTransaction.create({ data: { guestId: guest.id, type: 'redeem', points: -rand(100, 500), description: 'Points redeemed for upgrade', createdBy: adminId, propertyId: prop1.id }})
    }
  }
  console.log('  ✅ Loyalty transactions')

  // ─── 65. Campaigns ────────────────────────────────────────
  await db.campaign.createMany({ data: [
    { name: 'Dashain Festival Offer', type: 'email', status: 'active', segment: 'all_guests', subject: 'Special Dashain Festival Rates at Meridian Hotel!', content: 'Enjoy up to 25% off during the festival season.', startDate: daysAgoStr(-7), endDate: daysAgoStr(-30), sentCount: 1250, openCount: 340, clickCount: 85, conversionCount: 22, budget: 50000, cost: 15000, createdBy: 'staff-019', propertyId: prop1.id },
    { name: 'Loyalty Member Upgrade', type: 'email', status: 'draft', segment: 'vip', subject: 'Exclusive Upgrade Offer for Our Valued Members', content: 'Complimentary room upgrade on your next stay.', budget: 20000, createdBy: 'staff-020', propertyId: prop1.id },
    { name: 'Winter Promo 2026', type: 'promo', status: 'draft', segment: 'repeat', subject: 'Winter Special - Stay 3 Pay 2', content: 'Book 3 nights and pay for only 2 this winter season.', budget: 100000, createdBy: 'staff-019', propertyId: prop1.id },
  ]})
  console.log('  ✅ Campaigns')

  // ─── 66. Room Move Logs ───────────────────────────────────
  const checkedInRes = allReservations.filter(r => r.status === 'checked_in' && r.roomId)
  for (let i = 0; i < Math.min(3, checkedInRes.length); i++) {
    const res = checkedInRes[i]
    const fromRoom = allRooms.find(r => r.id === res.roomId)
    const toRoom = pick(allRooms.filter(r => r.status === 'vacant_clean'))
    if (fromRoom && toRoom) {
      await db.roomMoveLog.create({ data: { reservationId: res.id, confirmationNo: res.confirmationNo, fromRoomId: fromRoom.id, fromRoomNumber: fromRoom.number, toRoomId: toRoom.id, toRoomNumber: toRoom.number, fromCheckIn: res.checkIn, toCheckIn: res.checkIn, fromCheckOut: res.checkOut, toCheckOut: res.checkOut, moveType: 'room_change', reason: pick(['Guest request - upgrade','Maintenance required','Noise complaint']), changedBy: adminId, changedByName: 'Rajesh Sharma', propertyId: prop1.id }})
    }
  }
  console.log('  ✅ Room move logs')

  // ─── 67. Job Postings & Applications ──────────────────────
  const jobPostings = await Promise.all([
    db.jobPosting.create({ data: { position: 'Front Desk Agent', department: 'Front Office', employmentType: 'Full-time', description: 'Handle guest check-in/check-out, reservations, and inquiries', requirements: 'Bachelor degree, fluent in English and Nepali, 1+ year experience', salaryMin: 18000, salaryMax: 25000, status: 'Open', postedBy: adminId, postedAt: daysFromNow(-10), deadline: daysFromNow(20), appliedCount: 8, propertyId: prop1.id }}),
    db.jobPosting.create({ data: { position: 'Sous Chef', department: 'Food & Beverage', employmentType: 'Full-time', description: 'Assist Head Chef in kitchen operations and menu planning', requirements: 'Culinary diploma, 3+ years experience in hotel kitchen', salaryMin: 35000, salaryMax: 50000, status: 'Open', postedBy: adminId, postedAt: daysFromNow(-7), deadline: daysFromNow(14), appliedCount: 5, propertyId: prop1.id }}),
    db.jobPosting.create({ data: { position: 'HK Supervisor', department: 'Housekeeping', employmentType: 'Full-time', description: 'Supervise housekeeping staff and ensure room quality standards', requirements: '2+ years supervisory experience in hotel housekeeping', salaryMin: 25000, salaryMax: 32000, status: 'Open', postedBy: adminId, postedAt: daysFromNow(-5), deadline: daysFromNow(25), appliedCount: 3, propertyId: prop1.id }}),
  ])
  const applicantNames = [
    { name: 'Bikash Thapa', email: 'bikash.t@email.com', phone: '+977-98510-11111' },
    { name: 'Sunita Karki', email: 'sunita.k@email.com', phone: '+977-98510-22222' },
    { name: 'Raj Maharjan', email: 'raj.m@email.com', phone: '+977-98510-33333' },
    { name: 'Priya Shrestha', email: 'priya.s@email.com', phone: '+977-98510-44444' },
    { name: 'Anil Gurung', email: 'anil.g@email.com', phone: '+977-98510-55555' },
  ]
  for (const jp of jobPostings) {
    for (let i = 0; i < rand(2, 4); i++) {
      const applicant = applicantNames[i % applicantNames.length]
      await db.jobApplication.create({ data: { postingId: jp.id, applicantName: applicant.name, applicantEmail: applicant.email, applicantPhone: applicant.phone, status: pick(['Applied','Screening','Interview','Rejected']), appliedAt: daysFromNow(-rand(1, 10)), notes: null, propertyId: prop1.id }})
    }
  }
  console.log('  ✅ Job postings & applications')

  // ─── 68. Grievances & Disciplinary Actions ────────────────
  const grievance = await db.grievance.create({ data: { grievanceNumber: 'GRV-2026-001', type: 'complaint', priority: 'high', category: 'workplace', title: 'Unsafe working conditions in kitchen', description: 'Kitchen ventilation is not working properly causing health issues for staff', raisedById: allEmployees[4]?.id || 'emp-1', raisedByName: `${allEmployees[4]?.firstName || 'Deepak'} ${allEmployees[4]?.lastName || 'Maharjan'}`, raisedByDept: 'F&B', raisedDate: daysAgoStr(10), assignedToId: allEmployees.find(e => e.position === 'HR Manager')?.id, assignedToName: 'Sarita Nepal', status: 'investigating', propertyId: prop1.id }})
  await db.grievance.create({ data: { grievanceNumber: 'GRV-2026-002', type: 'suggestion', priority: 'low', category: 'facilities', title: 'Request for staff cafeteria improvement', description: 'Staff cafeteria needs better seating and menu options', raisedById: allEmployees[0]?.id || 'emp-2', raisedByName: `${allEmployees[0]?.firstName || 'Ramesh'} ${allEmployees[0]?.lastName || 'Shrestha'}`, raisedByDept: 'Front Desk', raisedDate: daysAgoStr(5), status: 'open', propertyId: prop1.id }})
  // Disciplinary action linked to grievance
  if (allEmployees.length > 5) {
    await db.disciplinaryAction.create({ data: { grievanceId: grievance.id, employeeId: allEmployees[5]?.id, employeeName: `${allEmployees[5]?.firstName} ${allEmployees[5]?.lastName}`, employeeDept: allEmployees[5]?.department || 'F&B', actionType: 'written_warning', reason: 'Repeated tardiness and absenteeism', incidentDate: daysAgoStr(15), actionDate: daysAgoStr(5), issuedById: adminId, issuedByName: 'Rajesh Sharma', effectiveFrom: daysAgoStr(5), status: 'issued', notes: 'Final warning before further action', propertyId: prop1.id }})
  }
  console.log('  ✅ Grievances & disciplinary actions')

  // ─── 69. Employee Documents ───────────────────────────────
  for (const emp of allEmployees.slice(0, 8)) {
    await db.employeeDocument.create({ data: { employeeId: emp.id, employeeName: `${emp.firstName} ${emp.lastName}`, documentType: 'contract', title: 'Employment Contract', documentNumber: `EC-${randomBytes(3).toString('hex').toUpperCase()}`, issueDate: daysAgoStr(rand(30, 365)), expiryDate: daysAgoStr(-rand(30, 365)), verified: true, verifiedBy: adminId, propertyId: prop1.id }})
    await db.employeeDocument.create({ data: { employeeId: emp.id, employeeName: `${emp.firstName} ${emp.lastName}`, documentType: 'id_proof', title: 'Citizenship Certificate', documentNumber: `${rand(10,99)}-${rand(100000,999999)}`, verified: true, verifiedBy: adminId, propertyId: prop1.id }})
  }
  console.log('  ✅ Employee documents')

  // ─── 70. Staff Announcements ──────────────────────────────
  await db.staffAnnouncement.createMany({ data: [
    { title: 'Dashain Holiday Schedule', message: 'All staff are requested to submit their leave preferences for Dashain by end of this week.', category: 'general', department: null, pinned: true, active: true, createdBy: adminId, propertyId: prop1.id },
    { title: 'Fire Drill - Mandatory', message: 'Mandatory fire drill on Saturday at 10:00 AM. All staff must participate.', category: 'urgent', department: null, pinned: true, active: true, expiresAt: daysFromNow(7), createdBy: 'staff-016', propertyId: prop1.id },
    { title: 'New Shift Rotation', message: 'New shift rotation effective from next month. Please check the schedule board.', category: 'shift_update', department: 'Front Desk', pinned: false, active: true, createdBy: 'staff-004', propertyId: prop1.id },
    { title: 'Uniform Policy Update', message: 'Updated uniform policy effective immediately. Please collect new uniforms from HR.', category: 'policy', department: null, pinned: false, active: true, createdBy: allEmployees.find(e => e.position === 'HR Manager')?.id || adminId, propertyId: prop1.id },
  ]})
  console.log('  ✅ Staff announcements')

  // ─── 71. Staff Documents ──────────────────────────────────
  for (const emp of allEmployees.slice(0, 6)) {
    await db.staffDocument.create({ data: { employeeId: emp.id, name: 'Employment Contract', category: 'contract', fileUrl: '/docs/contracts/default.pdf', fileType: 'application/pdf', fileSize: 102400, uploadedBy: adminId, propertyId: prop1.id }})
    await db.staffDocument.create({ data: { employeeId: emp.id, name: 'Citizenship Copy', category: 'id', fileUrl: '/docs/ids/default.jpg', fileType: 'image/jpeg', fileSize: 51200, expiryDate: daysFromNow(365 * 10), uploadedBy: adminId, propertyId: prop1.id }})
  }
  console.log('  ✅ Staff documents')

  // ─── 72. Staff Shifts ─────────────────────────────────────
  await db.staffShift.createMany({ data: [
    { name: 'Morning Shift', startTime: '06:00', endTime: '14:00', color: '#0ea5e9', department: 'Front Office', breakMinutes: 30, isTemplate: true, propertyId: prop1.id },
    { name: 'Evening Shift', startTime: '14:00', endTime: '22:00', color: '#f97316', department: 'Front Office', breakMinutes: 30, isTemplate: true, propertyId: prop1.id },
    { name: 'Night Shift', startTime: '22:00', endTime: '06:00', color: '#6366f1', department: 'Front Office', breakMinutes: 30, isTemplate: true, propertyId: prop1.id },
    { name: 'Kitchen Morning', startTime: '07:00', endTime: '15:00', color: '#0ea5e9', department: 'F&B', breakMinutes: 45, isTemplate: true, propertyId: prop1.id },
    { name: 'Kitchen Evening', startTime: '15:00', endTime: '23:00', color: '#f97316', department: 'F&B', breakMinutes: 45, isTemplate: true, propertyId: prop1.id },
    { name: 'HK Morning', startTime: '07:00', endTime: '15:00', color: '#0ea5e9', department: 'Housekeeping', breakMinutes: 30, isTemplate: true, propertyId: prop1.id },
    { name: 'Security Day', startTime: '06:00', endTime: '18:00', color: '#eab308', department: 'Security', breakMinutes: 60, isTemplate: true, propertyId: prop1.id },
    { name: 'Security Night', startTime: '18:00', endTime: '06:00', color: '#6366f1', department: 'Security', breakMinutes: 60, isTemplate: true, propertyId: prop1.id },
  ]})
  console.log('  ✅ Staff shifts')

  // ─── 73. Staff Performance ────────────────────────────────
  const perfPeriod = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`
  for (const emp of allEmployees.slice(0, 12)) {
    try {
      await db.staffPerformance.create({ data: { employeeId: emp.id, period: perfPeriod, attendanceRate: randFloat(80, 100), taskCompletion: randFloat(70, 100), guestRating: randFloat(3.5, 5.0), overallScore: randFloat(70, 95), notes: 'Regular performance tracking', reviewedBy: pick(['admin-001','gm-001']), propertyId: prop1.id }})
    } catch { /* skip duplicate */ }
  }
  console.log('  ✅ Staff performance')

  // ─── 74. Feature Flags ────────────────────────────────────
  await db.featureFlag.createMany({ data: [
    { key: 'new_pos_system', name: 'New POS System', description: 'Enable the new point-of-sale system interface', enabled: true, category: 'pos', defaultValue: false, propertyId: prop1.id },
    { key: 'mobile_checkin', name: 'Mobile Check-In', description: 'Allow guests to check in via mobile app', enabled: false, category: 'front_desk', defaultValue: false, propertyId: prop1.id },
    { key: 'auto_night_audit', name: 'Auto Night Audit', description: 'Automatically run night audit at 2:00 AM', enabled: true, category: 'operations', defaultValue: true, propertyId: prop1.id },
    { key: 'ai_pricing', name: 'AI Dynamic Pricing', description: 'Use AI model for dynamic room pricing', enabled: false, category: 'revenue', defaultValue: false, propertyId: prop1.id },
    { key: 'guest_messaging', name: 'Guest Messaging', description: 'In-app guest messaging system', enabled: true, category: 'crm', defaultValue: false, propertyId: prop1.id },
    { key: 'digital_key', name: 'Digital Room Key', description: 'Mobile digital room key integration', enabled: false, category: 'front_desk', defaultValue: false, propertyId: prop1.id },
    { key: 'housekeeping_qr', name: 'QR Code HK Tracking', description: 'QR code-based housekeeping task tracking', enabled: true, category: 'housekeeping', defaultValue: true, propertyId: prop1.id },
  ]})
  console.log('  ✅ Feature flags')

  // ─── 75. Shift Exchange ───────────────────────────────────
  for (let i = 0; i < 3; i++) {
    const emp1 = pick(allEmployees)
    let emp2 = pick(allEmployees)
    while (emp2.id === emp1.id) emp2 = pick(allEmployees)
    await db.shiftExchange.create({ data: { requesterId: emp1.id, requesterName: `${emp1.firstName} ${emp1.lastName}`, requesterDept: emp1.department, fromShift: 'Morning (07:00-15:00)', toShift: 'Evening (15:00-23:00)', targetId: emp2.id, targetName: `${emp2.firstName} ${emp2.lastName}`, exchangeDate: daysFromNow(rand(1, 7)), reason: 'Personal emergency', status: pick(['Pending','Approved','Rejected']), approvedBy: pick(['admin-001','gm-001']), propertyId: prop1.id }})
  }
  console.log('  ✅ Shift exchanges')

  // ─── 76. Bank Transfers ───────────────────────────────────
  if (bankAccounts.length >= 2) {
    await db.bankTransfer.createMany({ data: [
      { fromAccountId: bankAccounts[0].id, toAccountId: bankAccounts[1].id, amount: 500000, date: daysAgoStr(3), reference: 'TRF-001', notes: 'Transfer to savings for FD', status: 'completed', propertyId: prop1.id },
      { fromAccountId: bankAccounts[2].id, toAccountId: bankAccounts[0].id, amount: 200000, date: daysAgoStr(7), reference: 'TRF-002', notes: 'Fund transfer for operations', status: 'completed', propertyId: prop1.id },
    ]})
  }
  console.log('  ✅ Bank transfers')

  // ─── 77. Cost Allocations ────────────────────────────────
  const allJournalLines = await db.journalEntryLine.findMany()
  for (const cc of costCenters) {
    for (let i = 0; i < 2; i++) {
      const line = pick(allJournalLines)
      await db.costAllocation.create({ data: { costCenterId: cc.id, journalLineId: line.id, accountId: line.accountId, amount: randFloat(5000, 50000), allocationDate: daysAgoStr(rand(0, 7)), description: `Allocation to ${cc.name}`, sourceType: 'manual', propertyId: prop1.id }})
    }
  }
  console.log('  ✅ Cost allocations')

  // ─── 78. API Keys ────────────────────────────────────────
  await db.apiKey.createMany({ data: [
    { name: 'Booking.com Channel Manager', keyPrefix: 'bkcm_001', keyHash: randomBytes(32).toString('hex'), permissions: JSON.stringify(['reservations:read','reservations:write','rates:read']), rateLimit: 60, active: true, createdBy: adminId },
    { name: 'Internal Dashboard', keyPrefix: 'intd_shrd', keyHash: randomBytes(32).toString('hex'), permissions: JSON.stringify(['dashboard:read','reports:read']), rateLimit: 200, active: true, createdBy: adminId },
    { name: 'Mobile App API', keyPrefix: 'mapi_x01', keyHash: randomBytes(32).toString('hex'), permissions: JSON.stringify(['guest:read','reservations:read','rooms:read']), rateLimit: 100, active: true, createdBy: adminId },
  ]})
  console.log('  ✅ API keys')

  // ═══════════════════════════════════════════════════════════
  // CRITICAL: Recalculate ALL folio balances
  // ═══════════════════════════════════════════════════════════
  const allFoliosFinal = await db.folio.findMany({ include: { transactions: true, payments: true } })
  for (const folio of allFoliosFinal) {
    const totalCharges = folio.transactions.reduce((sum, t) => sum + t.totalAmount, 0)
    const totalPayments = folio.payments.reduce((sum, p) => sum + p.amount, 0)
    await db.folio.update({ where: { id: folio.id }, data: { balance: Math.round((totalCharges - totalPayments) * 100) / 100 } })
  }
  console.log(`  ✅ Recalculated folio balances (${allFoliosFinal.length} folios)`)

  console.log('\n🎉 Seed completed!')
}

main().then(() => process.exit(0)).catch(e => { console.error('Seed failed:', e); process.exit(1) })
