import { NextRequest, NextResponse } from 'next/server'
import QRCode from 'qrcode'
import { db, resolvePropertyId, awaitSchemaSync } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'
import { broadcast } from '@/lib/realtime-broadcast'
import { afterMutation } from '@/lib/cache'
import {
  buildDigitalMenuResponse,
  generateQrSlug,
  logMenuActivity,
  postedByFromAuth,
} from '@/lib/pos-menu-mappers'

/**
 * Menu Manager — QR digital menu.
 *
 * PUBLIC  GET /api/pos/menu/qr?slug=<qrSlug>   → DigitalMenuResponse
 *         (no auth — guests scan this from their phones; the property is
 *          resolved from the menu row itself)
 * MANAGER GET /api/pos/menu/qr?menuId=<id>     → { url, qrSvg, menu }
 *         url = <origin>/?menu=<qrSlug>, qrSvg rendered via the qrcode pkg.
 */

const NO_STORE = { 'Cache-Control': 'no-store' } as const

function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE })
}

export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const slug = searchParams.get('slug')
  const menuId = searchParams.get('menuId')

  await awaitSchemaSync()

  // ── Public mode: guest scans the QR on their phone — NO auth context. ──
  if (slug) {
    try {
      const menu = await db.menu.findFirst({ where: { qrSlug: slug }, select: { id: true } })
      if (!menu) return bad('Menu not found', 404)
      const digital = await buildDigitalMenuResponse(menu.id)
      if (!digital) return bad('Menu not found', 404)
      return NextResponse.json(digital, { headers: NO_STORE })
    } catch (err) {
      console.error('[pos/menu/qr:slug]', err)
      return bad('Could not load digital menu', 500)
    }
  }

  if (!menuId) {
    return bad('slug or menuId query parameter is required')
  }

  // ── Manager mode: authenticated console preview + downloadable QR svg. ──
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(request)
    let menu = await db.menu.findFirst({ where: { id: menuId, propertyId } })
    if (!menu) return bad('Menu not found', 404)

    // Menus created before the QR flow (or via older tools) may lack a slug —
    // lazily mint one so the console can always render a QR.
    if (!menu.qrSlug) {
      const qrSlug = await generateQrSlug(menu.name)
      menu = await db.menu.update({ where: { id: menu.id }, data: { qrSlug } })
      const postedBy = postedByFromAuth(auth.user)
      await logMenuActivity(
        propertyId,
        'menu_qr_slug_generated',
        `QR slug "${qrSlug}" generated for menu "${menu.name}"`,
        postedBy,
      )
      void broadcast('pos:changed', { propertyId, action: 'menu_updated' })
      afterMutation('pos')
    }

    const url = `${request.nextUrl.origin}/?menu=${menu.qrSlug}`
    const qrSvg = await QRCode.toString(url, { type: 'svg', margin: 1, width: 240 })
    const digital = await buildDigitalMenuResponse(menu.id)
    if (!digital) return bad('Menu not found', 404)

    return NextResponse.json({ url, qrSvg, menu: digital }, { headers: NO_STORE })
  } catch (err) {
    console.error('[pos/menu/qr:menuId]', err)
    return bad('Could not generate QR menu', 500)
  }
}
