/* One-off seed: stock movements + requisitions + recipes for the Inventory
 * module (the base /api/seed covers items/vendors/POs only). Idempotent. */
const { PrismaClient } = require('@prisma/client')

// Pooler-safe DATABASE_URL (SQLSTATE 26000/22P03 defense — scripts/lib/db-url.js).
// Bare clients bind Floats as binary float8; a drifted live column type
// (e.g. legacy NUMERIC vs schema Float) turns every such INSERT into
// 22P03 "incorrect binary data format in bind parameter N". This seeder
// writes stock movements + recipe quantities — exactly the exposed class.
require('../scripts/lib/db-url.js').normalizeProcessEnvDatabaseUrl()

const db = new PrismaClient()

const daysAgo = (n, h = 10) => {
  const d = new Date()
  d.setDate(d.getDate() - n)
  d.setHours(h, 15, 0, 0)
  return d
}

async function main() {
  const property = await db.property.findFirst({ where: { code: 'MH' } })
  if (!property) throw new Error('Property MH missing')
  const pid = property.id

  const items = await db.inventoryItem.findMany({ where: { propertyId: pid } })
  if (items.length === 0) throw new Error('Inventory items missing (run /api/seed first)')
  const byName = (n) => items.find((i) => i.name.toLowerCase().includes(n.toLowerCase()))

  // ── Extra food items (for recipes) ──────────────────────────
  const foodItems = [
    { name: 'Milk (1L)', category: 'F&B', unit: 'ltr', currentStock: 45, reorderPoint: 20, minStock: 10, maxStock: 80, unitCost: 105, supplier: 'Nepal Fresh Produce', location: 'Main Store', barcode: '9781000000017' },
    { name: 'Tea Leaves (Assam)', category: 'F&B', unit: 'kg', currentStock: 12, reorderPoint: 5, minStock: 3, maxStock: 20, unitCost: 950, supplier: 'Nepal Fresh Produce', location: 'Kitchen Store', barcode: '9781000000024' },
    { name: 'Sugar', category: 'F&B', unit: 'kg', currentStock: 30, reorderPoint: 15, minStock: 8, maxStock: 60, unitCost: 130, supplier: 'Nepal Fresh Produce', location: 'Kitchen Store', barcode: '9781000000031' },
    { name: 'Wheat Flour', category: 'F&B', unit: 'kg', currentStock: 25, reorderPoint: 10, minStock: 5, maxStock: 50, unitCost: 110, supplier: 'Nepal Fresh Produce', location: 'Kitchen Store', barcode: '9781000000048' },
    { name: 'Chicken (Fresh)', category: 'F&B', unit: 'kg', currentStock: 8, reorderPoint: 10, minStock: 4, maxStock: 30, unitCost: 480, supplier: 'Nepal Fresh Produce', location: 'Cold Room', barcode: '9781000000055' },
    { name: 'Coffee Beans (Arabica)', category: 'F&B', unit: 'kg', currentStock: 6, reorderPoint: 8, minStock: 3, maxStock: 25, unitCost: 1450, supplier: 'Royal Spirits & Wines', location: 'Kitchen Store', barcode: '9781000000062' },
  ]
  for (const f of foodItems) {
    if (!byName(f.name)) items.push(await db.inventoryItem.create({ data: { ...f, propertyId: pid, active: true } }))
  }

  // ── Stock movements (30-day history) ────────────────────────
  const existing = await db.stockMovement.count({ where: { propertyId: pid } })
  if (existing === 0) {
    const plan = []
    const push = (name, type, qty, d, notes, reference) => {
      const it = byName(name)
      if (it) plan.push({ inventoryItemId: it.id, type, quantity: qty, createdAt: d, notes, reference })
    }
    // purchases (GRN-style)
    push('Bed Sheets (King)', 'purchase', 100, daysAgo(28), 'Received via GRN GRN-2026-003 (PO PO-2026-005)', 'GRN-2026-003')
    push('Bath Towels (White)', 'purchase', 150, daysAgo(28), 'Received via GRN GRN-2026-003 (PO PO-2026-005)', 'GRN-2026-003')
    push('Toilet Paper Rolls', 'purchase', 300, daysAgo(21), 'Received via GRN GRN-2026-004 (PO PO-2026-004)', 'GRN-2026-004')
    push('Milk (1L)', 'purchase', 60, daysAgo(14), 'Received via GRN GRN-2026-005 (PO PO-2026-003)', 'GRN-2026-005')
    push('Tea Leaves (Assam)', 'purchase', 10, daysAgo(14), 'Received via GRN GRN-2026-005 (PO PO-2026-003)', 'GRN-2026-005')
    // sales (POS consumption)
    push('Milk (1L)', 'sale', -38, daysAgo(12), 'POS consumption', 'pos-order-01')
    push('Tea Leaves (Assam)', 'sale', -4.5, daysAgo(12), 'POS consumption', 'pos-order-01')
    push('Coffee Beans (Arabica)', 'sale', -5.2, daysAgo(9), 'POS consumption', 'pos-order-02')
    push('Chicken (Fresh)', 'sale', -18, daysAgo(8), 'Kitchen consumption', 'pos-order-03')
    push('Wheat Flour', 'sale', -22, daysAgo(8), 'Kitchen consumption', 'pos-order-03')
    push('Soap Bars (Guest)', 'sale', -95, daysAgo(6), 'Housekeeping issue', 'hk-01')
    push('Shampoo Bottles (60ml)', 'sale', -80, daysAgo(5), 'Housekeeping issue', 'hk-02')
    // adjustments family (the new Stock Adjustments taxonomy)
    push('Bath Towels (White)', 'write-off', -12, daysAgo(10), 'Stained beyond rewash — housekeeping write-off', null)
    push('Laundry Detergent (5L)', 'issue', -4, daysAgo(9), 'Issued to laundry department', null)
    push('Glass Cleaner (1L)', 'receive', 24, daysAgo(7), 'Direct receive — no PO (complimentary restock)', null)
    push('Hand Towels', 'correction', -6, daysAgo(6), 'Stock corrected after physical count (56 → 50)', null)
    push('Bathrobes (White)', 'transfer', 0, daysAgo(5), 'Monthly linen rotation — moved from Linen Store to Floor 2 Store (10 piece)', null)
    push('LED Light Bulbs', 'issue', -15, daysAgo(4), 'Issued to engineering for corridor refit', null)
    push('Tissue Boxes', 'receive', 60, daysAgo(3), 'Direct receive — sample batch from vendor', null)
    push('Milk (1L)', 'write-off', -3, daysAgo(2), 'Expired cartons discarded', null)
    push('Chicken (Fresh)', 'receive', 10, daysAgo(1), 'Urgent top-up — direct purchase', null)
    push('Pillow Cases', 'correction', 4, daysAgo(0), 'Stock corrected after housekeeping count (246 → 250)', null)
    // returns
    push('Slippers (Pair)', 'return', 20, daysAgo(11), 'Guest room return — unused stock back to store', null)
    await db.stockMovement.createMany({
      data: plan.map((m) => ({ ...m, propertyId: pid })),
    })
    console.log('movements seeded:', plan.length)
  } else {
    console.log('movements exist:', existing)
  }

  // ── Requisitions (full lifecycle spread) ─────────────────────
  const reqCount = await db.requisition.count({ where: { propertyId: pid } })
  if (reqCount === 0) {
    const reqs = [
      {
        department: 'Housekeeping', requestor: 'Sunita Sharma', status: 'pending', priority: 'high',
        items: [{ name: 'Toilet Paper Rolls', quantity: '150', unit: 'pack' }, { name: 'Tissue Boxes', quantity: '80', unit: 'piece' }],
        notes: 'Weekend occupancy spike expected — stock up guest supplies', requestDate: daysAgo(1),
      },
      {
        department: 'Kitchen', requestor: 'Chef Raj', status: 'pending', priority: 'normal',
        items: [{ name: 'Wheat Flour', quantity: '25', unit: 'kg' }, { name: 'Sugar', quantity: '15', unit: 'kg' }],
        notes: 'Weekly baking stock', requestDate: daysAgo(2),
      },
      {
        department: 'F&B', requestor: 'Maya Gurung', status: 'approved', priority: 'urgent',
        items: [{ name: 'Coffee Beans (Arabica)', quantity: '10', unit: 'kg' }, { name: 'Milk (1L)', quantity: '40', unit: 'ltr' }],
        notes: 'Coffee shop demand up 30% — urgent replenishment', requestDate: daysAgo(3, 9),
      },
      {
        department: 'Engineering', requestor: 'Bikash Tamang', status: 'approved', priority: 'normal',
        items: [{ name: 'LED Light Bulbs', quantity: '40', unit: 'piece' }],
        notes: 'Corridor lighting replacement phase 2', requestDate: daysAgo(4, 14),
      },
      {
        department: 'Front Desk', requestor: 'Anisha Karki', status: 'received', priority: 'normal',
        items: [{ name: 'Slippers (Pair)', quantity: '60', unit: 'pair' }, { name: 'Soap Bars (Guest)', quantity: '100', unit: 'piece' }],
        notes: 'Arrival amenities batch', requestDate: daysAgo(8, 11),
      },
      {
        department: 'Housekeeping', requestor: 'Ram Bahadur', status: 'ordered', priority: 'normal',
        items: [{ name: 'Bath Towels (White)', quantity: '100', unit: 'piece' }],
        notes: 'Linen replacement cycle — ordered from Kathmandu Linen Supply', requestDate: daysAgo(10, 13),
      },
    ]
    for (const r of reqs) {
      await db.requisition.create({
        data: {
          propertyId: pid,
          department: r.department,
          requestor: r.requestor,
          status: r.status,
          priority: r.priority,
          items: JSON.stringify(r.items),
          totalItems: r.items.length,
          notes: r.notes,
          requestDate: r.requestDate,
          ...(r.status === 'approved' ? { approvedBy: 'Rajesh Sharma', approvedAt: daysAgo(2, 12) } : {}),
        },
      })
    }
    console.log('requisitions seeded:', reqs.length)
  } else {
    console.log('requisitions exist:', reqCount)
  }

  // ── Recipes / BOM ───────────────────────────────────────────
  const recipeCount = await db.recipe.count({ where: { propertyId: pid } })
  if (recipeCount === 0) {
    const milk = byName('Milk (1L)'), tea = byName('Tea Leaves (Assam)'), sugar = byName('Sugar')
    const flour = byName('Wheat Flour'), chicken = byName('Chicken (Fresh)'), coffee = byName('Coffee Beans (Arabica)')
    const mk = async (name, category, servings, instructions, ings) => {
      const rec = await db.recipe.create({
        data: {
          propertyId: pid, name, category, servings, instructions,
          isActive: true,
        },
      })
      for (const ing of ings) {
        if (!ing.item) continue
        await db.recipeIngredient.create({
          data: {
            propertyId: pid, recipeId: rec.id, inventoryItemId: ing.item.id,
            quantity: ing.quantity, unit: ing.unit, notes: ing.notes ?? null,
          },
        })
      }
      return rec
    }
    if (milk && tea && sugar) {
      await mk('Masala Chiya (Milk Tea)', 'food', 10,
        'Boil water with spices. Add tea leaves, simmer 3 min. Add milk and sugar, bring to a boil, strain and serve hot.',
        [
          { item: milk, quantity: 2.5, unit: 'ltr', notes: 'Full fat preferred' },
          { item: tea, quantity: 0.15, unit: 'kg' },
          { item: sugar, quantity: 0.4, unit: 'kg', notes: 'Adjust to taste' },
        ])
    }
    if (flour && chicken) {
      await mk('Chicken Momo (Buffet Batch)', 'food', 40,
        'Knead dough from flour, rest 20 minutes. Mix minced chicken with spices. Shape momos, steam 12 minutes. Serve with achar.',
        [
          { item: flour, quantity: 5, unit: 'kg' },
          { item: chicken, quantity: 8, unit: 'kg', notes: 'Boneless, minced' },
        ])
    }
    if (coffee && milk) {
      await mk('Flat White', 'beverage', 2,
        'Double shot espresso into a 200ml cup. Texture milk to micro-foam, pour over. Serve immediately.',
        [
          { item: coffee, quantity: 0.036, unit: 'kg', notes: '18g double shot' },
          { item: milk, quantity: 0.35, unit: 'ltr' },
        ])
    }
    console.log('recipes seeded: 3')
  } else {
    console.log('recipes exist:', recipeCount)
  }

  console.log('DONE')
}

main().catch((e) => { console.error(e); process.exit(1) }).finally(() => db.$disconnect())
