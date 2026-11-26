import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

type RouteContext = { params: Promise<{ id: string }> }

// GET /api/inventory/recipes/[id] — Get recipe with ingredients
export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest, context: RouteContext) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const { id } = await context.params

    const recipe = await db.recipe.findUnique({
      where: { id },
      include: {
        outlet: { select: { id: true, name: true, code: true } },
        ingredients: {
          include: {
            inventoryItem: { select: { id: true, name: true, unit: true, unitCost: true, category: true } },
          },
          orderBy: { inventoryItem: { name: 'asc' } },
        },
      },
    })

    if (!recipe) {
      return NextResponse.json({ error: 'Recipe not found' }, { status: 404 })
    }
    if (recipe.propertyId !== propertyId) {
      return NextResponse.json({ error: 'Recipe not found' }, { status: 404 })
    }

    const totalCost = recipe.ingredients.reduce((sum, ing) => {
      return sum + (ing.quantity * (ing.inventoryItem.unitCost ?? 0))
    }, 0)
    const costPerServing = recipe.servings > 0 ? totalCost / recipe.servings : 0

    return NextResponse.json({ ...recipe, totalCost, costPerServing })
  } catch (error) {
    console.error('[recipes/[id]] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch recipe' }, { status: 500 })
  }
}

// PATCH /api/inventory/recipes/[id] — Update recipe
export const PATCH = withModuleResilience(PATCHHandler)

async function PATCHHandler(req: NextRequest, context: RouteContext) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const { id } = await context.params
    const body = await req.json()
    const { name, category, outletId, servings, instructions, isActive, ingredients } = body

    // Check recipe exists and belongs to property
    const existing = await db.recipe.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return NextResponse.json({ error: 'Recipe not found' }, { status: 404 })
    }

    // If ingredients are provided, replace them
    if (ingredients !== undefined) {
      // Delete existing ingredients
      await db.recipeIngredient.deleteMany({ where: { recipeId: id } })

      // Create new ingredients
      await db.recipeIngredient.createMany({
        data: ingredients.map((ing: { inventoryItemId: string; quantity: number; unit?: string; notes?: string }) => ({
          propertyId,
          recipeId: id,
          inventoryItemId: ing.inventoryItemId,
          quantity: ing.quantity,
          unit: ing.unit || null,
          notes: ing.notes || null,
        })),
      })
    }

    // Update recipe fields
    const updateData: Record<string, unknown> = {}
    if (name !== undefined) updateData.name = name
    if (category !== undefined) updateData.category = category || null
    if (outletId !== undefined) updateData.outletId = outletId || null
    if (servings !== undefined) updateData.servings = servings
    if (instructions !== undefined) updateData.instructions = instructions || null
    if (isActive !== undefined) updateData.isActive = isActive

    if (Object.keys(updateData).length > 0) {
      await db.recipe.update({ where: { id }, data: updateData })
    }

    // Fetch updated recipe
    const recipe = await db.recipe.findUnique({
      where: { id },
      include: {
        outlet: { select: { id: true, name: true, code: true } },
        ingredients: {
          include: {
            inventoryItem: { select: { id: true, name: true, unit: true, unitCost: true, category: true } },
          },
          orderBy: { inventoryItem: { name: 'asc' } },
        },
      },
    })

    const totalCost = recipe!.ingredients.reduce((sum, ing) => {
      return sum + (ing.quantity * (ing.inventoryItem.unitCost ?? 0))
    }, 0)
    const costPerServing = recipe!.servings > 0 ? totalCost / recipe!.servings : 0

    return NextResponse.json({ ...recipe, totalCost, costPerServing })
  } catch (error) {
    console.error('[recipes/[id]] PATCH error:', error)
    return NextResponse.json({ error: 'Failed to update recipe' }, { status: 500 })
  }
}

// DELETE /api/inventory/recipes/[id] — Delete recipe
export const DELETE = withModuleResilience(DELETEHandler)

async function DELETEHandler(req: NextRequest, context: RouteContext) {
  const auth = await requireAuth(req)
  if (auth instanceof NextResponse) return auth
  try {
    const propertyId = await resolvePropertyId(req)
    const { id } = await context.params

    const existing = await db.recipe.findUnique({ where: { id } })
    if (!existing || existing.propertyId !== propertyId) {
      return NextResponse.json({ error: 'Recipe not found' }, { status: 404 })
    }

    // Cascade will delete ingredients
    await db.recipe.delete({ where: { id } })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('[recipes/[id]] DELETE error:', error)
    return NextResponse.json({ error: 'Failed to delete recipe' }, { status: 500 })
  }
}
