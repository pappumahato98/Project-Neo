#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * prisma/seed.js — Production-ready JavaScript seeder for Meridian Hotel PMS.
 *
 * This is a standalone script that seeds the database with essential data.
 * It uses PrismaClient directly (no TypeScript, no src/lib/db import).
 *
 * It seeds: Auth Users, Property, Settings, Room Types, Rooms, Rate Plans,
 * Daily Rates, Guests, Reservations, Folios, POS Outlets, Menu Items,
 * Housekeeping Tasks, and Channels.
 *
 * Idempotent: Skips if AuthUser table already has records (unless SEED_FORCE=1).
 *
 * Usage: node prisma/seed.js
 */

const { PrismaClient } = require('@prisma/client')
const { hash } = require('bcryptjs')
const { randomBytes } = require('crypto')

// Pooler-safe DATABASE_URL (SQLSTATE 26000 defense — see scripts/lib/db-url.js).
// Idempotent: a no-op when the parent (e.g. scripts/auto-seed.js) already normalized.
require('../scripts/lib/db-url.js').normalizeProcessEnvDatabaseUrl()

const db = new PrismaClient()

// ── Helpers ────────────────────────────────────────────────────────
const today = new Date()
function daysFromNow(n) { const d = new Date(today); d.setDate(d.getDate() + n); d.setHours(12,0,0,0); return d }
function rand(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)] }
function randFloat(min, max) { return Math.round((Math.random() * (max - min) + min) * 100) / 100 }

async function main() {
  // Idempotent: Skip if data exists
  if (!process.env.SEED_FORCE) {
    const existingCount = await db.authUser.count()
    if (existingCount > 0) {
      console.log('⏭️  Database already has data — skipping seed (set SEED_FORCE=1 to force)')
      return
    }
  }

  console.log('🌱 Seeding Meridian Hotel PMS...')

  // ─── 1. Auth Users ────────────────────────────────────────
  const adminId = 'admin-001'
  const gmId = 'gm-001'
  const staffId = 'staff-001'

  const adminPasswordHash = await hash('admin123', 10)
  const gmPasswordHash = await hash('gm123', 10)
  const staffPasswordHash = await hash('staff123', 10)

  await db.authUser.createMany({ data: [
    { id: adminId, email: 'admin@meridian.com', passwordHash: adminPasswordHash, lastPasswordChangedAt: new Date(), firstName: 'Rajesh', lastName: 'Sharma', role: 'admin', department: 'Management', position: 'General Manager', active: true, lastLoginAt: new Date() },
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
  // id 'prop-001' matches the schema-wide `@default("prop-001")` on 90+
  // models — any other id silently breaks every createMany that relies on
  // that default (FK violation on Property).
  const prop1 = await db.property.create({ data: { id: 'prop-001', name: 'Meridian Hotel', code: 'MH', address: 'Thamel, Kathmandu', city: 'Kathmandu', country: 'Nepal', currency: 'NPR', taxRate: 13, serviceCharge: 10, starRating: 5, totalRooms: 81, phone: '+977-1-4567890', email: 'info@meridianhotel.com' }})
  console.log('  ✅ Property')

  // ─── 2b. Employees ─────────────────────────────────────────
  // Seed Employee records linked to the auth users for Staff Management module
  await db.employee.createMany({ data: [
    { id: 'emp-001', propertyId: prop1.id, firstName: 'Rajesh', lastName: 'Sharma', email: 'admin@meridian.com', department: 'Management', position: 'General Manager', role: 'admin', hireDate: daysFromNow(-365 * 3), salary: 85000, status: 'active' },
    { id: 'emp-002', propertyId: prop1.id, firstName: 'Sita', lastName: 'Thapa', email: 'gm@meridian.com', department: 'Management', position: 'Deputy GM', role: 'gm', hireDate: daysFromNow(-365 * 2), salary: 72000, status: 'active' },
    { id: 'emp-003', propertyId: prop1.id, firstName: 'Hari', lastName: 'Bahadur', email: 'staff@meridian.com', department: 'Front Desk', position: 'Receptionist', role: 'staff', hireDate: daysFromNow(-365), salary: 25000, status: 'active' },
    { id: 'emp-004', propertyId: prop1.id, firstName: 'Ram', lastName: 'Kumar', email: 'ram@meridian.com', department: 'Housekeeping', position: 'HK Supervisor', role: 'staff', hireDate: daysFromNow(-300), salary: 28000, status: 'active' },
    { id: 'emp-005', propertyId: prop1.id, firstName: 'Anita', lastName: 'Gurung', email: 'anita@meridian.com', department: 'F&B', position: 'F&B Manager', role: 'manager', hireDate: daysFromNow(-365 * 2), salary: 55000, status: 'active' },
    { id: 'emp-006', propertyId: prop1.id, firstName: 'Prakash', lastName: 'Rai', email: 'prakash@meridian.com', department: 'Front Desk', position: 'FD Supervisor', role: 'supervisor', hireDate: daysFromNow(-400), salary: 32000, status: 'active' },
    { id: 'emp-007', propertyId: prop1.id, firstName: 'Maya', lastName: 'Jha', email: 'maya@meridian.com', department: 'Front Desk', position: 'Night Auditor', role: 'staff', hireDate: daysFromNow(-200), salary: 26000, status: 'active' },
    { id: 'emp-008', propertyId: prop1.id, firstName: 'Dipak', lastName: 'Maharjan', email: 'dipak@meridian.com', department: 'Housekeeping', position: 'Room Attendant', role: 'staff', hireDate: daysFromNow(-150), salary: 20000, status: 'active' },
    { id: 'emp-009', propertyId: prop1.id, firstName: 'Sunita', lastName: 'Ranjit', email: 'sunita@meridian.com', department: 'Housekeeping', position: 'Laundry Attendant', role: 'staff', hireDate: daysFromNow(-180), salary: 19000, status: 'active' },
    { id: 'emp-010', propertyId: prop1.id, firstName: 'Bijay', lastName: 'Shrestha', email: 'bijay@meridian.com', department: 'Housekeeping', position: 'HK Manager', role: 'manager', hireDate: daysFromNow(-365 * 2), salary: 48000, status: 'active' },
    { id: 'emp-011', propertyId: prop1.id, firstName: 'Kriti', lastName: 'Basnet', email: 'kriti@meridian.com', department: 'F&B', position: 'Waitress', role: 'staff', hireDate: daysFromNow(-90), salary: 18000, status: 'active' },
    { id: 'emp-012', propertyId: prop1.id, firstName: 'Suresh', lastName: 'Tamang', email: 'suresh@meridian.com', department: 'F&B', position: 'Chef', role: 'staff', hireDate: daysFromNow(-365), salary: 35000, status: 'active' },
    { id: 'emp-013', propertyId: prop1.id, firstName: 'Nisha', lastName: 'Adhikari', email: 'nisha@meridian.com', department: 'F&B', position: 'F&B Supervisor', role: 'supervisor', hireDate: daysFromNow(-250), salary: 30000, status: 'active' },
    { id: 'emp-014', propertyId: prop1.id, firstName: 'Ramesh', lastName: 'Karki', email: 'ramesh@meridian.com', department: 'Accounting', position: 'Accountant', role: 'staff', hireDate: daysFromNow(-365), salary: 32000, status: 'active' },
    { id: 'emp-015', propertyId: prop1.id, firstName: 'Gita', lastName: 'Poudel', email: 'gita@meridian.com', department: 'Accounting', position: 'Cashier', role: 'staff', hireDate: daysFromNow(-200), salary: 22000, status: 'active' },
    { id: 'emp-016', propertyId: prop1.id, firstName: 'Arjun', lastName: 'Lama', email: 'arjun@meridian.com', department: 'Maintenance', position: 'Technician', role: 'staff', hireDate: daysFromNow(-160), salary: 24000, status: 'active' },
    { id: 'emp-017', propertyId: prop1.id, firstName: 'Kalpana', lastName: 'Dahal', email: 'kalpana@meridian.com', department: 'Front Desk', position: 'Bell Desk', role: 'staff', hireDate: daysFromNow(-120), salary: 18000, status: 'active' },
    { id: 'emp-018', propertyId: prop1.id, firstName: 'Manish', lastName: 'Newar', email: 'manish@meridian.com', department: 'Security', position: 'Security Guard', role: 'staff', hireDate: daysFromNow(-300), salary: 22000, status: 'active' },
    { id: 'emp-019', propertyId: prop1.id, firstName: 'Pema', lastName: 'Sherpa', email: 'pema@meridian.com', department: 'Front Desk', position: 'Concierge', role: 'supervisor', hireDate: daysFromNow(-350), salary: 30000, status: 'active' },
    { id: 'emp-020', propertyId: prop1.id, firstName: 'Sandhya', lastName: 'Khadka', email: 'sandhya@meridian.com', department: 'Spa & Wellness', position: 'Spa Therapist', role: 'staff', hireDate: daysFromNow(-100), salary: 25000, status: 'on_leave' },
    { id: 'emp-021', propertyId: prop1.id, firstName: 'Dilip', lastName: 'Malla', email: 'dilip@meridian.com', department: 'Sales & Marketing', position: 'Sales Executive', role: 'staff', hireDate: daysFromNow(-80), salary: 28000, status: 'active' },
    { id: 'emp-022', propertyId: prop1.id, firstName: 'Laxmi', lastName: 'Thapa', email: 'laxmi@meridian.com', department: 'Sales & Marketing', position: 'Sales Manager', role: 'manager', hireDate: daysFromNow(-365 * 2), salary: 52000, status: 'active' },
  ]})
  console.log('  ✅ Employees')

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
  const rooms = []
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
  const dailyRates = []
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
    { firstName: 'Lisa', lastName: 'Mueller', email: 'lisa.m@email.com', phone: '+49-170-1234567', nationality: 'German', vipLevel: 'none', city: 'Berlin', country: 'Germany' },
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

  // Property-scoped selection — unscoped sweeps once grabbed OTHER
  // properties' guests/rooms into this property's demo reservations
  // (cross-property FK pollution when the seed runs on a non-empty DB).
  const allGuests = await db.guest.findMany({ where: { propertyId: prop1.id } })
  const allRooms = await db.room.findMany({ where: { propertyId: prop1.id } })
  const occupiedRooms = allRooms.filter(r => r.status === 'occupied')

  // ─── 9. Reservations ──────────────────────────────────────
  const reservations = []
  const statuses = ['confirmed','confirmed','confirmed','checked_in','checked_in','checked_in','checked_out','checked_out','tentative','cancelled','no_show']
  const sources = ['direct','ota','corporate','walk_in','phone','email']

  for (let i = 0; i < 25; i++) {
    const guest = pick(allGuests)
    const rtIdx = rand(0, roomTypes.length - 1)
    const rt = roomTypes[rtIdx]
    const status = pick(statuses)
    const source = pick(sources)
    const nights = rand(1, 7)
    let checkIn, checkOut
    let roomId = null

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

  const allReservations = await db.reservation.findMany({ where: { propertyId: prop1.id }, include: { guest: true } })

  // ─── 10. Folios & Transactions ─────────────────────────────
  // Scope to THIS seed's property only — without the propertyId filter this
  // sweep once stamped prop-001 folios onto OTHER properties' reservations
  // (cross-property FK pollution when the seed runs on a non-empty DB).
  const folioEligible = allReservations.filter(r => r.propertyId === prop1.id && (r.status === 'checked_in' || r.status === 'confirmed'))
  for (let i = 0; i < folioEligible.length; i++) {
    const res = folioEligible[i]
    if (!res.guestId) continue
    const folio = await db.folio.create({ data: { reservationId: res.id, guestId: res.guestId, folioType: i % 4 === 0 ? 'master' : 'guest', status: res.status === 'checked_in' ? 'open' : (i < folioEligible.length * 0.7 ? 'open' : 'closed'), propertyId: prop1.id }})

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
  // Created SEQUENTIALLY with distinct timestamps — the POS terminal
  // orders outlets by createdAt and defaults to the first one, so the
  // restaurant must reliably come first (a Promise.all batch shares a
  // millisecond timestamp and the commit order is random).
  const outletDefs = [
    { name: 'The Terrace Restaurant', code: 'REST', type: 'restaurant', propertyId: prop1.id },
    { name: 'Sky Lounge Bar', code: 'BAR', type: 'bar', propertyId: prop1.id },
    { name: 'Himalayan Spa', code: 'SPA', type: 'spa', propertyId: prop1.id },
    { name: 'Room Service', code: 'RS', type: 'business_center', propertyId: prop1.id },
  ]
  const outlets = []
  for (const def of outletDefs) {
    outlets.push(await db.outlet.create({ data: def }))
    await new Promise(r => setTimeout(r, 5))
  }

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
    // 'closed' orders must look genuinely SETTLED — paymentStatus, settledAt,
    // settledBy and a bill number. A 'closed' + 'unpaid' order shows up in the
    // Settlement "Settled Bills" tab with an UNPAID badge (confusing zombie state).
    const status = pick(['closed','closed','closed','served','ready','in_progress','open','voided'])
    const isClosed = status === 'closed'
    const serverName = pick(['Ramesh','Sunita','Pramila'])
    const order = await db.posOrder.create({
      data: {
        outletId: outlet.id,
        status,
        paymentStatus: isClosed ? pick(['paid_cash','paid_cash','paid_card','paid_wallet']) : 'unpaid',
        settledAt: isClosed ? new Date(Date.now() - rand(0, 6) * 3600_000) : null,
        settledBy: isClosed ? serverName : null,
        tableNumber: Math.random() > 0.5 ? rand(1, 15) : null,
        serverName,
        guestCount: rand(1, 4),
        totalAmount: 0,
        propertyId: prop1.id,
      }
    })
    let total = 0
    for (let j = 0; j < rand(1, 4); j++) {
      const item = pick(outletItems)
      const qty = rand(1, 3)
      total += item.price * qty
      await db.orderItem.create({ data: { orderId: order.id, menuItemId: item.id, quantity: qty, unitPrice: item.price, totalPrice: item.price * qty, status: pick(['served','ready','in_progress']), propertyId: prop1.id }})
    }
    const taxAmount = Math.round(total * 0.13 * 100) / 100
    await db.posOrder.update({
      where: { id: order.id },
      data: { totalAmount: total + taxAmount, taxAmount, ...(isClosed ? { billNo: `INV-${String(1000 + i).slice(1)}` } : {}) },
    })
  }
  console.log('  ✅ POS orders')

  // ─── 15. Housekeeping Tasks ───────────────────────────────
  const hkStatuses = ['pending','assigned','in_progress','cleaned','inspected']
  const hkPriorities = ['low','normal','normal','high','high','rush']
  const dirtyRooms = allRooms.filter(r => r.status === 'vacant_dirty' || r.status === 'occupied')
  const hkTasks = []
  for (let i = 0; i < 25; i++) {
    const room = dirtyRooms.length > 0 ? pick(dirtyRooms) : pick(allRooms)
    const task = await db.hkTask.create({ data: { roomId: room.id, taskType: pick(['checkout','stayover','turndown','deep_clean','maintenance']), priority: pick(hkPriorities), status: pick(hkStatuses), assignedTo: pick([staffId, 'staff-002', null]), scheduledTime: daysFromNow(rand(-1, 2)), estimatedMinutes: rand(20, 60), notes: i % 5 === 0 ? 'VIP guest' : null, propertyId: prop1.id }})
    hkTasks.push(task)
  }
  console.log('  ✅ HK tasks')

  // ─── 16. Channels ─────────────────────────────────────────
  await db.channel.createMany({ data: [
    { name: 'Direct Booking', type: 'direct', commissionRate: 0, status: 'connected', propertyId: prop1.id },
    { name: 'Booking.com', type: 'ota', commissionRate: 15, status: 'connected', propertyId: prop1.id },
    { name: 'Expedia', type: 'ota', commissionRate: 18, status: 'connected', propertyId: prop1.id },
    { name: 'Agoda', type: 'ota', commissionRate: 12, status: 'connected', propertyId: prop1.id },
    { name: 'MakeMyTrip', type: 'ota', commissionRate: 15, status: 'connected', propertyId: prop1.id },
  ]})
  console.log('  ✅ Channels')

  // ─── 17. Activity Logs ────────────────────────────────────
  const activityTypes = ['check_in','check_out','reservation','room_change','payment','room_status_change']
  const activityModules = ['Front Desk','Front Desk','Front Desk','Housekeeping','Accounting','Rooms']
  const userNames = { [adminId]: 'Rajesh Sharma', [gmId]: 'Sita Thapa', [staffId]: 'Hari Bahadur' }
  for (let i = 0; i < 30; i++) {
    const uid = pick([adminId, gmId, staffId])
    const actIdx = Math.floor(Math.random() * activityTypes.length)
    await db.activityLog.create({ data: { userId: uid, userName: userNames[uid] || 'Staff', action: activityTypes[actIdx], module: activityModules[actIdx], details: `Automated log entry ${i + 1}`, propertyId: prop1.id }})
  }
  console.log('  ✅ Activity logs')

  // ─── Summary ──────────────────────────────────────────────
  const summary = {
    users: await db.authUser.count(),
    properties: await db.property.count(),
    employees: await db.employee.count(),
    rooms: await db.room.count(),
    roomTypes: await db.roomType.count(),
    guests: await db.guest.count(),
    reservations: await db.reservation.count(),
    ratePlans: await db.ratePlan.count(),
    outlets: await db.outlet.count(),
    menuItems: await db.menuItem.count(),
  }
  console.log('\n🎉 Seeding complete!')
  console.log('   Summary:', JSON.stringify(summary, null, 2))
  console.log('\n   Default login: admin@meridian.com / admin123')
}

main()
  .then(async () => { await db.$disconnect(); process.exit(0) })
  .catch(async (e) => {
    console.error('❌ Seed failed:', e)
    await db.$disconnect()
    process.exit(1)
  })
