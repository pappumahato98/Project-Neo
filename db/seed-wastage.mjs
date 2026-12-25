/**
 * One-off seeder for WastageLog demo data (kitchen/bar wastage sheet).
 * Inserts ~45 realistic rows across the past 30 days referencing real
 * outlets in the DB. Safe to re-run — skips if rows already exist.
 */
import { PrismaClient } from '@prisma/client'
import { normalizeProcessEnvDatabaseUrl } from '../scripts/lib/db-url.js'

// Pooler-safe DATABASE_URL (SQLSTATE 26000/22P03 defense — scripts/lib/db-url.js)
normalizeProcessEnvDatabaseUrl()

const db = new PrismaClient()

const ITEMS = [
  { name: 'Tomato', category: 'produce', unit: 'kg', cost: 90 },
  { name: 'Onion', category: 'produce', unit: 'kg', cost: 70 },
  { name: 'Potato', category: 'produce', unit: 'kg', cost: 55 },
  { name: 'Chicken Breast', category: 'meat', unit: 'kg', cost: 420 },
  { name: 'Buff Mince', category: 'meat', unit: 'kg', cost: 480 },
  { name: 'Fresh Cream', category: 'dairy', unit: 'litre', cost: 320 },
  { name: 'Butter', category: 'dairy', unit: 'kg', cost: 780 },
  { name: 'Paneer', category: 'dairy', unit: 'kg', cost: 520 },
  { name: 'Croissant', category: 'bakery', unit: 'piece', cost: 85 },
  { name: 'Chocolate Cake Slice', category: 'bakery', unit: 'piece', cost: 140 },
  { name: 'Banana', category: 'produce', unit: 'kg', cost: 110 },
  { name: 'Spinach', category: 'produce', unit: 'kg', cost: 80 },
  { name: 'Milk', category: 'dairy', unit: 'litre', cost: 95 },
  { name: 'House Red Wine', category: 'beverage', unit: 'bottle', cost: 1450 },
  { name: 'Carlsberg Beer', category: 'beverage', unit: 'bottle', cost: 380 },
  { name: 'Orange Juice', category: 'beverage', unit: 'litre', cost: 180 },
  { name: 'Cooking Oil', category: 'food', unit: 'litre', cost: 240 },
  { name: 'Basmati Rice', category: 'food', unit: 'kg', cost: 130 },
  { name: 'Mo:Mo Wrappers', category: 'food', unit: 'pack', cost: 60 },
  { name: 'Salmon Fillet', category: 'meat', unit: 'kg', cost: 1250 },
]

const REASONS = ['spoilage', 'expired', 'over_production', 'preparation_error', 'guest_complaint', 'dropped', 'equipment_failure', 'portion_control']
const USERS = ['Aashish Gurung', 'Prakash Shrestha', 'Sunita Tamang', 'Ramesh Bhandari', 'Deepak Thapa']
const APPROVERS = ['Chef Bimal Rai', 'F&B Manager Kiran Sapkota', 'Executive Chef Santosh Lama']

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)] }
function rand(min, max) { return Math.round((min + Math.random() * (max - min)) * 10) / 10 }

async function main() {
  const existing = await db.wastageLog.count()
  if (existing > 0) {
    console.log(`WastageLog already has ${existing} rows — skipping`)
    return
  }
  const outlets = await db.outlet.findMany({ select: { id: true, name: true, type: true } })
  if (outlets.length === 0) {
    console.log('No outlets found — run the main seeder first')
    return
  }
  // prefer restaurant/bar outlets for wastage
  const kitchenOutlets = outlets.filter((o) => ['restaurant', 'bar'].includes(o.type))
  const pool = kitchenOutlets.length > 0 ? kitchenOutlets : outlets

  const rows = []
  const now = Date.now()
  const DAY = 24 * 60 * 60 * 1000
  for (let d = 0; d < 30; d++) {
    // 0–3 wastage events per day
    const count = Math.floor(Math.random() * 4)
    for (let i = 0; i < count; i++) {
      const item = pick(ITEMS)
      const qty = item.unit === 'piece' || item.unit === 'pack' ? rand(2, 12) : rand(0.3, 4.5)
      const value = Math.round(qty * item.cost * 100) / 100
      const when = new Date(now - d * DAY - Math.floor(Math.random() * 10) * 3600 * 1000 - Math.floor(Math.random() * 60) * 60000)
      rows.push({
        outletId: pick(pool).id,
        itemName: item.name,
        category: item.category,
        quantity: qty,
        unit: item.unit,
        unitCost: item.cost,
        value,
        reason: pick(REASONS),
        recordedBy: pick(USERS),
        approvedBy: pick(APPROVERS),
        notes: Math.random() > 0.6 ? 'Logged during evening shift stock check' : null,
        createdAt: when,
        propertyId: 'prop-001',
      })
    }
  }
  await db.wastageLog.createMany({ data: rows })
  console.log(`Inserted ${rows.length} wastage log rows across ${pool.length} outlets`)
}

main()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(() => db.$disconnect())
