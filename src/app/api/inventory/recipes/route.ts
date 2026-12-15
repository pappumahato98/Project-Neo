import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// GET /api/inventory/recipes — List recipes with filters
export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const { searchParams } = req.nextUrl
    const category = searchParams.get('category')
    const outletId = searchParams.get('outletId')
    const search = searchParams.get('search')
    const isActive = searchParams.get('isActive')

    const where: Record<string, unknown> = { propertyId }
    if (category) where.category = category
    if (outletId) where.outletId = outletId
    if (isActive !== null && isActive !== undefined && isActive !== '') {
      where.isActive = isActive === 'true'
    }
    if (search) {
      where.name = { contains: search }
    }

    const recipes = await db.recipe.findMany({
      where,
      include: {
        outlet: { select: { id: true, name: true, code: true } },
        ingredients: {
          include: {
            inventoryItem: { select: { id: true, name: true, unit: true, unitCost: true, category: true, currentStock: true } },
          },
          orderBy: { inventoryItem: { name: 'asc' } },
        },
        menuItems: { select: { id: true, name: true, price: true, outlet: { select: { name: true } } } },
      },
      orderBy: { name: 'asc' },
    })

    // Get outlets for filter dropdown
    const outlets = await db.outlet.findMany({
      where: { propertyId, active: true },
      select: { id: true, name: true, code: true },
      orderBy: { name: 'asc' },
    })

    // Calculate cost per recipe
    const recipesWithCost = recipes.map(recipe => {
      const totalCost = recipe.ingredients.reduce((sum, ing) => {
        return sum + (ing.quantity * (ing.inventoryItem.unitCost ?? 0))
      }, 0)
      const costPerServing = recipe.servings > 0 ? totalCost / recipe.servings : 0
      return {
        ...recipe,
        totalCost,
        costPerServing,
      }
    })

    return NextResponse.json({ recipes: recipesWithCost, outlets })
  } catch (error) {
    console.error('[recipes] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch recipes' }, { status: 500 })
  }
}

// POST /api/inventory/recipes — Create recipe with ingredients
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const body = await req.json()
    const { name, category, outletId, servings, instructions, isActive, ingredients } = body

    if (!name) {
      return NextResponse.json({ error: 'Recipe name is required' }, { status: 400 })
    }

    // Validate outletId BEFORE inserting: a stale or cross-property outlet id
    // from the client would violate Recipe_outletId_fkey (prod 23503, 2026-12-15).
    if (outletId) {
      const outlet = await db.outlet.findFirst({ where: { id: outletId, propertyId }, select: { id: true } })
      if (!outlet) {
        return NextResponse.json({ error: 'Selected outlet is not valid for this property' }, { status: 400 })
      }
    }

    const ingredientInputs = (ingredients || []) as Array<{ inventoryItemId: string; quantity: number; unit?: string; notes?: string }>

    // Reject ingredients from another property before creating anything
    // (they would pass the InventoryItem FK but silently cross properties).
    if (ingredientInputs.length > 0) {
      const ids = [...new Set(ingredientInputs.map(ing => ing.inventoryItemId))]
      const found = await db.inventoryItem.count({ where: { propertyId, id: { in: ids } } })
      if (found !== ids.length) {
        return NextResponse.json({ error: 'One or more ingredients are not valid inventory items for this property' }, { status: 400 })
      }
    }

    const recipe = await db.recipe.create({
      data: {
        propertyId,
        name,
        category: category || null,
        outletId: outletId || null,
        servings: servings ?? 1,
        instructions: instructions || null,
        isActive: isActive ?? true,
        ingredients: {
          // propertyId MUST be stamped explicitly: RecipeIngredient carries a
          // client-side schema default ('prop-001') that is only valid for the
          // local dev seed — in production the active property id differs and
          // the omitted default violates RecipeIngredient_propertyId_fkey
          // (prod 23503, 2026-12-14).
          create: ingredientInputs.map(ing => ({
            propertyId,
            inventoryItemId: ing.inventoryItemId,
            quantity: ing.quantity,
            unit: ing.unit || null,
            notes: ing.notes || null,
          })),
        },
      },
      include: {
        outlet: { select: { id: true, name: true, code: true } },
        ingredients: {
          include: {
            inventoryItem: { select: { id: true, name: true, unit: true, unitCost: true, category: true } },
          },
        },
      },
    })

    const totalCost = recipe.ingredients.reduce((sum, ing) => {
      return sum + (ing.quantity * (ing.inventoryItem.unitCost ?? 0))
    }, 0)
    const costPerServing = recipe.servings > 0 ? totalCost / recipe.servings : 0

    return NextResponse.json({ ...recipe, totalCost, costPerServing }, { status: 201 })
  } catch (error) {
    console.error('[recipes] POST error:', error)
    return NextResponse.json({ error: 'Failed to create recipe' }, { status: 500 })
  }
}
