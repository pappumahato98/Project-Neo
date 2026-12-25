#!/usr/bin/env node
/**
 * seed-pos-admin.mjs — idempotent backfill for the POS admin console.
 *
 * Seeds (only when missing — safe to re-run on any environment):
 *   1. Floors + positioned tables per outlet (visual floor plan)
 *   2. Inventory items + recipes + ingredient links (food costing)
 *   3. Menus (food / liquor / special) with category + subcategory trees
 *   4. Menu-item enrichment: SKU, code, description, spice, dietary,
 *      kitchen station, prep minutes, recipe links, stock tracking
 *   5. Modifier groups + options (sizes, add-ons, spice — mandatory/optional)
 *   6. Price overrides (outlet-wise + service-type-wise pricing)
 *   7. A combo/set-menu item with its components
 *
 * Usage: node prisma/seed-pos-admin.mjs
 */

import { PrismaClient } from '@prisma/client'
import { normalizeProcessEnvDatabaseUrl } from '../scripts/lib/db-url.js'

// Pooler-safe DATABASE_URL (SQLSTATE 26000/22P03 defense — scripts/lib/db-url.js)
normalizeProcessEnvDatabaseUrl()

const db = new PrismaClient()
// Resolved in main() from the DB (env override wins). Never hardcode —
// a prop-1/prop-001 mismatch caused the prod FK 23503 on RecipeIngredient.
let PROP = 'prop-001'

function log(step) {
  console.log(`  ✅ ${step}`)
}

async function main() {
  const resolved =
    process.env.SEED_PROPERTY_ID ||
    (await db.property.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } }))?.id
  if (resolved) PROP = resolved
  console.log('Seeding POS admin console data (floors, menus, modifiers, pricing)…')

  const outlets = await db.outlet.findMany({
    where: { propertyId: PROP },
    orderBy: { createdAt: 'asc' },
  })
  if (outlets.length === 0) {
    console.log('No outlets found — run the base seed first (node prisma/seed.js)')
    return
  }
  const [restaurant, bar, spa, roomService] = outlets

  // ── 1. Floors + positioned tables (only for outlets without tables) ──
  for (const outlet of outlets) {
    const tableCount = await db.posTable.count({ where: { outletId: outlet.id } })
    if (tableCount > 0) continue

    const floorDefs =
      outlet.type === 'restaurant'
        ? [{ name: 'Main Hall', sortOrder: 0 }, { name: 'Terrace', sortOrder: 1 }]
        : outlet.type === 'bar'
          ? [{ name: 'Lounge', sortOrder: 0 }, { name: 'Rooftop', sortOrder: 1 }]
          : [{ name: 'Ground Floor', sortOrder: 0 }]
    const floors = []
    for (const f of floorDefs) {
      floors.push(await db.posFloor.create({
        data: { outletId: outlet.id, name: f.name, sortOrder: f.sortOrder, propertyId: PROP },
      }))
    }

    const defs = []
    if (outlet.type === 'restaurant') {
      for (let n = 1; n <= 12; n++)
        defs.push({ n, seats: 4, zone: n <= 8 ? 'Main Hall' : 'Terrace', shape: n % 3 === 0 ? 'round' : 'square', w: 90, h: 90, floor: n <= 8 ? 0 : 1 })
    } else if (outlet.type === 'bar') {
      for (let n = 1; n <= 8; n++) defs.push({ n, seats: 4, zone: 'Lounge', shape: 'round', w: 90, h: 90, floor: n <= 5 ? 0 : 1 })
    } else if (outlet.type === 'spa') {
      for (let n = 1; n <= 5; n++) defs.push({ n, seats: 1, zone: 'Treatment Room', shape: 'square', w: 70, h: 70, floor: 0 })
    } else if (outlet.type === 'business_center') {
      for (let n = 1; n <= 4; n++) defs.push({ n, seats: 2, zone: 'Meeting', shape: 'rect', w: 120, h: 80, floor: 0 })
    } else {
      for (let n = 1; n <= 6; n++) defs.push({ n, seats: 4, zone: null, shape: 'square', w: 90, h: 90, floor: 0 })
    }
    await db.posTable.createMany({
      data: defs.map((r, i) => ({
        outletId: outlet.id,
        propertyId: PROP,
        number: r.n,
        seats: r.seats,
        zone: r.zone,
        shape: r.shape,
        x: 40 + (i % 6) * 130,
        y: 60 + Math.floor(i / 6) * 130,
        width: r.w,
        height: r.h,
        rotation: 0,
        floorId: floors[r.floor]?.id ?? null,
      })),
    })
  }
  log('Floors & positioned tables')

  // ── 2. Inventory + recipes (food costing) ──
  const invCount = await db.inventoryItem.count({ where: { propertyId: PROP } })
  if (invCount === 0) {
    const inv = [
      { name: 'Chicken Boneless', category: 'Meat', unit: 'kg', currentStock: 24, reorderPoint: 10, unitCost: 480, minStock: 8, maxStock: 40 },
      { name: 'Flour (Maida)', category: 'Grocery', unit: 'kg', currentStock: 32, reorderPoint: 12, unitCost: 65, minStock: 10, maxStock: 50 },
      { name: 'Rice (Jeera Masino)', category: 'Grocery', unit: 'kg', currentStock: 60, reorderPoint: 25, unitCost: 130, minStock: 20, maxStock: 90 },
      { name: 'Lentils (Musuro Dal)', category: 'Grocery', unit: 'kg', currentStock: 28, reorderPoint: 10, unitCost: 190, minStock: 8, maxStock: 45 },
      { name: 'Paneer', category: 'Dairy', unit: 'kg', currentStock: 9, reorderPoint: 5, unitCost: 620, minStock: 4, maxStock: 20 },
      { name: 'Cooking Oil', category: 'Grocery', unit: 'liter', currentStock: 40, reorderPoint: 15, unitCost: 240, minStock: 10, maxStock: 60 },
      { name: 'Dark Chocolate', category: 'Bakery', unit: 'kg', currentStock: 6, reorderPoint: 2, unitCost: 1150, minStock: 2, maxStock: 12 },
      { name: 'White Rum (Bacardi)', category: 'Liquor', unit: 'liter', currentStock: 12, reorderPoint: 4, unitCost: 2200, minStock: 3, maxStock: 20 },
      { name: 'Fresh Mint', category: 'Produce', unit: 'kg', currentStock: 3, reorderPoint: 1, unitCost: 300, minStock: 1, maxStock: 6 },
      { name: 'Coffee Beans (Arabica)', category: 'Beverage', unit: 'kg', currentStock: 8, reorderPoint: 3, unitCost: 1450, minStock: 2, maxStock: 15 },
    ]
    for (const i of inv) {
      await db.inventoryItem.create({ data: { ...i, propertyId: PROP } })
    }
  }
  const itemsByName = Object.fromEntries(
    (await db.menuItem.findMany({ where: { propertyId: PROP } })).map((m) => [m.name, m]),
  )

  const recipeCount = await db.recipe.count({ where: { propertyId: PROP } })
  if (recipeCount === 0) {
    const inv = await db.inventoryItem.findMany({ where: { propertyId: PROP } })
    const invByName = Object.fromEntries(inv.map((i) => [i.name, i]))

    const recipeDefs = [
      {
        name: 'Chicken Momo (plate)', category: 'food', outletId: restaurant?.id ?? null, servings: 4,
        instructions: 'Mix, fold, steam 12 min. Serve with achar.',
        ingredients: [
          { item: 'Chicken Boneless', quantity: 0.5, unit: 'kg' },
          { item: 'Flour (Maida)', quantity: 0.4, unit: 'kg' },
        ],
        menuItem: 'Chicken Momo',
      },
      {
        name: 'Dal Bhat Set', category: 'food', outletId: restaurant?.id ?? null, servings: 2,
        instructions: 'Pressure-cook dal; season with jeera tadka. Steam rice.',
        ingredients: [
          { item: 'Rice (Jeera Masino)', quantity: 0.4, unit: 'kg' },
          { item: 'Lentils (Musuro Dal)', quantity: 0.25, unit: 'kg' },
          { item: 'Cooking Oil', quantity: 0.05, unit: 'liter' },
        ],
        menuItem: 'Dal Bhat Set',
      },
      {
        name: 'Mojito Classic', category: 'beverage', outletId: bar?.id ?? null, servings: 2,
        instructions: 'Muddle mint + lime + sugar. Rum, soda, ice.',
        ingredients: [
          { item: 'White Rum (Bacardi)', quantity: 0.12, unit: 'liter' },
          { item: 'Fresh Mint', quantity: 0.02, unit: 'kg' },
        ],
        menuItem: 'Mojito',
      },
      {
        name: 'Paneer Tikka', category: 'food', outletId: restaurant?.id ?? null, servings: 3,
        instructions: 'Marinate 30 min in hung curd + spices; grill on skewers.',
        ingredients: [
          { item: 'Paneer', quantity: 0.45, unit: 'kg' },
          { item: 'Cooking Oil', quantity: 0.04, unit: 'liter' },
        ],
        menuItem: 'Paneer Tikka',
      },
    ]
    for (const r of recipeDefs) {
      const recipe = await db.recipe.create({
        data: {
          name: r.name, category: r.category, outletId: r.outletId, servings: r.servings,
          instructions: r.instructions, propertyId: PROP,
        },
      })
      for (const ing of r.ingredients) {
        const stock = invByName[ing.item]
        if (!stock) continue
        await db.recipeIngredient.create({
          data: {
            recipeId: recipe.id, propertyId: PROP, inventoryItemId: stock.id,
            quantity: ing.quantity, unit: ing.unit,
          },
        })
      }
      if (r.menuItem && itemsByName[r.menuItem]) {
        await db.menuItem.update({
          where: { id: itemsByName[r.menuItem].id },
          data: { recipeId: recipe.id, stockTracked: true },
        })
      }
    }
  }
  log('Inventory, recipes & ingredient links')

  // ── 3. Menus + category trees ──
  if ((await db.menu.count({ where: { propertyId: PROP } })) === 0) {
    const alacarte = await db.menu.create({
      data: {
        name: 'A La Carte — Terrace', type: 'food', outletId: restaurant?.id ?? null,
        description: 'Everyday à la carte dining menu — Nepali, Continental and grill favourites.',
        version: 2, isActive: true, publishedAt: new Date(), qrSlug: 'terrace-alacarte', sortOrder: 0, propertyId: PROP,
      },
    })
    const barMenu = await db.menu.create({
      data: {
        name: 'Sky Lounge — Bar Menu', type: 'liquor', outletId: bar?.id ?? null,
        description: 'Cocktails, draughts and wines by the glass.',
        version: 1, isActive: true, publishedAt: new Date(), qrSlug: 'skylounge-bar', sortOrder: 1, propertyId: PROP,
      },
    })
    const breakfast = await db.menu.create({
      data: {
        name: 'Sunrise Breakfast', type: 'special', outletId: restaurant?.id ?? null,
        description: 'Breakfast service — buffet and à la carte, 06:30–10:30 daily.',
        version: 1, isActive: true, publishedAt: new Date(),
        schedule: JSON.stringify([{ days: [1, 2, 3, 4, 5, 6, 7], from: '06:30', to: '10:30' }]),
        qrSlug: 'meridian-breakfast', sortOrder: 2, propertyId: PROP,
      },
    })

    async function cat(menuId, name, nameNp, iconKey, sortOrder, parentId) {
      return db.menuCategory.create({
        data: { menuId, name, nameNp, iconKey, sortOrder, parentId: parentId ?? null, propertyId: PROP },
      })
    }
    const starters = await cat(alacarte.id, 'Starters', 'स्टार्टर', 'utensils', 0)
    await cat(alacarte.id, 'Soups', 'सूप', 'soup', 0, starters.id)
    await cat(alacarte.id, 'Momo & Bao', 'मोमो', 'circle', 1, starters.id)
    const mains = await cat(alacarte.id, 'Main Course', 'मुख्य भोजन', 'utensils', 1)
    await cat(alacarte.id, 'Grill & Tandoor', 'ग्रिल', 'flame', 0, mains.id)
    const desserts = await cat(alacarte.id, 'Desserts', 'मिठाई', 'ice-cream', 2)
    await cat(alacarte.id, 'Salads', 'सलाद', 'salad', 3)

    const cocktails = await cat(barMenu.id, 'Cocktails', 'ककटेल', 'martini', 0)
    await cat(barMenu.id, 'Beer', 'बियर', 'beer', 1)
    await cat(barMenu.id, 'Wine', 'वाइन', 'wine', 2)

    const bfastCats = await cat(breakfast.id, 'Continental', '', 'croissant', 0)
    await cat(breakfast.id, 'Nepali Set', 'नेपाली सेट', 'utensils', 1)

    // ── 4. Enrich existing items ──
    const enrich = [
      { name: 'Dal Bhat Set', sku: 'FD-DBS-001', code: 'DBS', description: 'The classic Nepali thali — steamed rice, seasoned lentil soup, seasonal vegetables, pickle and papad.', spiceLevel: 1, dietary: JSON.stringify(['vegetarian']), station: 'hot_kitchen', prepMinutes: 15, menu: alacarte.id, category: mains.id, np: 'दाल भात सेट', nutrition: JSON.stringify({ calories: 780, protein: 24, carbs: 112, fat: 18 }) },
      { name: 'Chicken Momo', sku: 'FD-MOM-002', code: 'CMO', description: 'Hand-folded chicken dumplings steamed to order; served with house achar.', spiceLevel: 2, dietary: JSON.stringify([]), station: 'hot_kitchen', prepMinutes: 12, menu: alacarte.id, category: starters.id, np: 'चिकन मोमो', nutrition: JSON.stringify({ calories: 420, protein: 28, carbs: 46, fat: 12 }) },
      { name: 'Thukpa', sku: 'FD-THK-003', code: 'THK', description: 'Himalayan noodle soup with chicken, greens and aromatic broth.', spiceLevel: 2, dietary: JSON.stringify([]), station: 'hot_kitchen', prepMinutes: 14, menu: alacarte.id, category: starters.id, np: 'थुक्पा' },
      { name: 'Grilled Chicken', sku: 'FD-GRC-004', code: 'GRC', description: 'Half chicken marinated overnight in herbs, flame-grilled with seasonal vegetables.', spiceLevel: 1, dietary: JSON.stringify(['gluten_free']), station: 'grill', prepMinutes: 22, menu: alacarte.id, category: mains.id, np: 'ग्रिल्ड चिकन' },
      { name: 'Paneer Tikka', sku: 'FD-PNT-005', code: 'PNT', description: 'Tandoor-charred paneer with peppers and mint chutney.', spiceLevel: 2, dietary: JSON.stringify(['vegetarian', 'gluten_free']), station: 'grill', prepMinutes: 18, menu: alacarte.id, category: mains.id, np: 'पनिर टिक्का' },
      { name: 'Fish Curry', sku: 'FD-FSC-006', code: 'FSC', description: 'Himalayan river fish simmered in tomato-ginger gravy.', spiceLevel: 2, dietary: JSON.stringify(['gluten_free']), station: 'hot_kitchen', prepMinutes: 20, menu: alacarte.id, category: mains.id, np: 'माछा करी' },
      { name: 'Garden Salad', sku: 'FD-GSD-007', code: 'GSD', description: 'Crisp greens, cherry tomato, cucumber, balsamic dressing.', spiceLevel: 0, dietary: JSON.stringify(['vegetarian', 'vegan', 'gluten_free']), station: 'cold_kitchen', prepMinutes: 6, menu: alacarte.id, category: desserts.menuId === alacarte.id ? desserts.id : null, np: 'सलाद' },
      { name: 'Chocolate Cake', sku: 'FD-CHC-008', code: 'CHC', description: 'Belgian dark-chocolate sponge with ganache.', spiceLevel: 0, dietary: JSON.stringify(['vegetarian']), station: 'bakery', prepMinutes: 5, menu: alacarte.id, category: desserts.id, np: 'चकलेट केक' },
      { name: 'Mojito', sku: 'BV-MOJ-101', code: 'MOJ', description: 'White rum, muddled mint, lime and soda over crushed ice.', spiceLevel: 0, dietary: JSON.stringify(['vegan']), station: 'bar', prepMinutes: 5, menu: barMenu.id, category: cocktails.id, np: 'मोहितो' },
      { name: 'Draft Beer', sku: 'BV-BER-102', code: 'DBR', description: 'Local craft lager on tap — 500 ml.', spiceLevel: 0, dietary: JSON.stringify(['vegan']), station: 'bar', prepMinutes: 2, menu: barMenu.id, np: 'ड्राफ्ट बियर' },
      { name: 'Whiskey Sour', sku: 'BV-WHS-103', code: 'WSC', description: 'Bourbon, lemon, sugar, egg-white foam.', spiceLevel: 0, dietary: JSON.stringify([]), station: 'bar', prepMinutes: 6, menu: barMenu.id, category: cocktails.id, np: 'व्हिस्की साउर' },
      { name: 'Red Wine (Glass)', sku: 'BV-WIN-104', code: 'RDW', description: 'Nepali Shiraz — 150 ml pour.', spiceLevel: 0, dietary: JSON.stringify(['vegan']), station: 'bar', prepMinutes: 2, menu: barMenu.id, np: 'रेड वाइन' },
      { name: 'Swedish Massage', sku: 'SP-SWM-201', code: 'SWM', description: '60-minute full-body Swedish massage with herbal oil.', spiceLevel: 0, dietary: null, station: null, prepMinutes: 60, np: 'स्विडिस मसाज' },
      { name: 'Facial Treatment', sku: 'SP-FAC-202', code: 'FAC', description: 'Deep-cleansing facial with Himalayan clay.', spiceLevel: 0, dietary: null, station: null, prepMinutes: 45, np: 'फेसियल' },
      { name: 'Club Sandwich', sku: 'RS-CLB-301', code: 'CLB', description: 'Triple-decker chicken club with fries and slaw.', spiceLevel: 0, dietary: null, station: 'hot_kitchen', prepMinutes: 12, np: 'क्लब स्यान्डविच' },
      { name: 'Coffee', sku: 'RS-COF-302', code: 'COF', description: 'Espresso-based coffee — latte, cappuccino or americano.', spiceLevel: 0, dietary: JSON.stringify(['vegetarian']), station: 'bar', prepMinutes: 4, menu: breakfast.id, category: bfastCats.id, np: 'कफी' },
      { name: 'Fresh Juice', sku: 'RS-JUC-303', code: 'JUC', description: 'Seasonal cold-pressed juice — orange, pomegranate or mixed.', spiceLevel: 0, dietary: JSON.stringify(['vegan', 'gluten_free']), station: 'cold_kitchen', prepMinutes: 5, menu: breakfast.id, category: bfastCats.id, np: 'ताजा जुस' },
    ]
    for (const e of enrich) {
      const item = itemsByName[e.name]
      if (!item) continue
      await db.menuItem.update({
        where: { id: item.id },
        data: {
          sku: e.sku, code: e.code, description: e.description, nameNp: e.np,
          spiceLevel: e.spiceLevel, dietary: e.dietary,
          ...(e.nutrition ? { nutrition: e.nutrition } : {}),
          station: e.station, prepMinutes: e.prepMinutes,
          ...(e.menu ? { menuId: e.menu } : {}),
          ...(e.category ? { categoryId: e.category } : {}),
        },
      })
    }

    // ── 5. Modifier groups + options ──
    async function modGroup(menuItemId, name, minSelection, maxSelection, isRequired, options) {
      const g = await db.modifierGroup.create({
        data: { menuItemId, name, minSelection, maxSelection, isRequired, propertyId: PROP },
      })
      for (const [i, o] of options.entries()) {
        await db.modifierOption.create({
          data: { groupId: g.id, name: o[0], priceDelta: o[1], isDefault: i === 0 && o[2] === true, sortOrder: i, propertyId: PROP },
        })
      }
      return g
    }
    const momo = itemsByName['Chicken Momo']
    const dal = itemsByName['Dal Bhat Set']
    const coffee = itemsByName['Coffee']
    const mojito = itemsByName['Mojito']
    if (momo) {
      await modGroup(momo.id, 'Dipping Sauce', 1, 1, true, [['Tomato achar', 0, true], ['Sesame achar', 0, false], ['Szechuan fire', 30, false]])
      await modGroup(momo.id, 'Add-ons', 0, 4, false, [['Cheese filling', 60, false], ['Extra chicken (5 pcs)', 120, false], ['Steam to pan-fry (kothey)', 40, false]])
    }
    if (dal) {
      await modGroup(dal.id, 'Rice Portion', 1, 1, true, [['Regular', 0, true], ['Extra', 50, false]])
      await modGroup(dal.id, 'Curry Choice', 1, 1, true, [['Chicken curry', 0, true], ['Paneer curry', 30, false], ['Seasonal veg (veg set)', -20, false]])
    }
    if (coffee) {
      await modGroup(coffee.id, 'Size', 1, 1, true, [['Regular', 0, true], ['Tall', 50, false], ['Grande', 90, false]])
      await modGroup(coffee.id, 'Milk', 1, 1, false, [['Full cream', 0, true], ['Soy', 30, false], ['Oat', 40, false]])
    }
    if (mojito) {
      await modGroup(mojito.id, 'Extras', 0, 3, false, [['Double shot (+45 ml)', 250, false], ['Fresh fruit skewer', 120, false]])
    }

    // ── 6. Price overrides ──
    async function override(menuItem, outletId, serviceType, price) {
      await db.itemPriceOverride.create({
        data: { menuItemId: menuItem.id, outletId, serviceType, price, propertyId: PROP },
      })
    }
    if (itemsByName['Club Sandwich'] && roomService) {
      await override(itemsByName['Club Sandwich'], roomService.id, 'room_service', 880)
    }
    if (dal && restaurant) {
      await override(dal, restaurant.id, 'take_away', 620)
      await override(dal, restaurant.id, 'delivery', 680)
    }
    if (coffee && roomService) {
      await override(coffee, roomService.id, 'room_service', 300)
    }

    // ── 7. Combo item ──
    if (momo && dal && mojito && restaurant && (await db.menuItem.count({ where: { propertyId: PROP, isCombo: true } })) === 0) {
      const combo = await db.menuItem.create({
        data: {
          outletId: restaurant.id, propertyId: PROP,
          name: 'Family Feast (Combo for 4)', category: 'Combo & Set Menus',
          price: 2600, taxRate: 0.13, available: true,
          description: '2× Dal Bhat + 2 plates Chicken Momo + 2 Mojitos + dessert of the day. Save Rs 560.',
          sku: 'FD-CMB-900', code: 'FEAST', isCombo: true,
          comboItems: JSON.stringify([
            { menuItemId: dal.id, qty: 2 },
            { menuItemId: momo.id, qty: 2 },
            { menuItemId: mojito.id, qty: 2 },
          ]),
          menuId: alacarte.id, sortOrder: 999, station: 'hot_kitchen', prepMinutes: 25,
        },
      })
      await modGroup(combo.id, 'Momo Sauce', 1, 1, true, [['Tomato achar', 0, true], ['Szechuan fire', 30, false]])
    }
  }
  log('Menus, categories, modifiers, pricing, combos')

  const counts = {
    floors: await db.posFloor.count({ where: { propertyId: PROP } }),
    tables: await db.posTable.count({ where: { propertyId: PROP } }),
    menus: await db.menu.count({ where: { propertyId: PROP } }),
    categories: await db.menuCategory.count({ where: { propertyId: PROP } }),
    modifierGroups: await db.modifierGroup.count({ where: { propertyId: PROP } }),
    modifierOptions: await db.modifierOption.count({ where: { propertyId: PROP } }),
    priceOverrides: await db.itemPriceOverride.count({ where: { propertyId: PROP } }),
    recipes: await db.recipe.count({ where: { propertyId: PROP } }),
  }
  console.log('\n   POS admin seed complete:', JSON.stringify(counts))
}

main()
  .catch((e) => {
    console.error(e)
    process.exit(1)
  })
  .finally(() => db.$disconnect())
