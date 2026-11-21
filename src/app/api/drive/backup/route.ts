/**
 * Google Drive Backup API — Database Backup to Google Drive.
 *
 * POST /api/drive/backup
 *   - Requires admin auth
 *   - Exports key database tables as JSON
 *   - Creates backup folder: Meridian-ERP/Backups/YYYY-MM-DD/
 *   - Uploads as backup-YYYY-MM-DD-HHmmss.json
 *   - Returns the Google Drive file ID and URL
 *
 * GET /api/drive/backup
 *   - Requires admin auth
 *   - Lists recent backups from Google Drive
 */

import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { healAndRetry } from '@/lib/schema-heal'
import { requireAuth } from '@/lib/security/auth-helpers'
import {
  getDriveClient,
  isGoogleDriveConfigured,
  findOrCreateFolder,
  uploadFile,
  listFiles,
  ensureMeridianFolderStructure,
} from '@/lib/google-drive'
import { withModuleResilience } from '@/lib/resilience/guard'

/** Maximum serverless function duration (seconds) */
export const maxDuration = 60

/**
 * Export all key database tables as a JSON object.
 * Each table is a key with its rows as value.
 */
async function exportDatabase(): Promise<Record<string, unknown>> {
  const [
    users,
    properties,
    rooms,
    roomTypes,
    reservations,
    guests,
    folios,
    folioTransactions,
    ratePlans,
    dailyRates,
    outlets,
    menuItems,
    hkTasks,
    employees,
    vendors,
    purchaseOrders,
    invoices,
    inventoryItems,
    activityLogs,
    securityEvents,
    guestDocuments,
    roomRestrictions,
    nightAudits,
    cashierShifts,
    channels,
    departments,
  ] = await Promise.all([
    db.authUser.findMany({ take: 500 }),
    db.property.findMany(),
    db.room.findMany({ take: 500 }),
    db.roomType.findMany(),
    db.reservation.findMany({ take: 500 }),
    healAndRetry(() => db.guest.findMany({ take: 500 }), ['Guest']),
    db.folio.findMany({ take: 500 }),
    db.folioTransaction.findMany({ take: 500 }),
    db.ratePlan.findMany(),
    db.dailyRate.findMany({ take: 500 }),
    db.outlet.findMany(),
    db.menuItem.findMany({ take: 500 }),
    db.hkTask.findMany({ take: 500 }),
    db.employee.findMany({ take: 500 }),
    db.vendor.findMany(),
    db.purchaseOrder.findMany({ take: 500 }),
    db.invoice.findMany({ take: 500 }),
    db.inventoryItem.findMany({ take: 500 }),
    db.activityLog.findMany({ take: 500 }),
    db.securityEvent.findMany({ take: 500 }),
    db.guestDocument.findMany({ take: 500 }),
    db.roomRestriction.findMany({ take: 500 }),
    db.nightAudit.findMany({ take: 500 }),
    db.cashierShift.findMany({ take: 500 }),
    db.channel.findMany(),
    db.department.findMany(),
  ])

  return {
    _meta: {
      exportedAt: new Date().toISOString(),
      version: '1.0',
      tables: {
        users: users.length,
        properties: properties.length,
        rooms: rooms.length,
        roomTypes: roomTypes.length,
        reservations: reservations.length,
        guests: guests.length,
        folios: folios.length,
        folioTransactions: folioTransactions.length,
        ratePlans: ratePlans.length,
        dailyRates: dailyRates.length,
        outlets: outlets.length,
        menuItems: menuItems.length,
        hkTasks: hkTasks.length,
        employees: employees.length,
        vendors: vendors.length,
        purchaseOrders: purchaseOrders.length,
        invoices: invoices.length,
        inventoryItems: inventoryItems.length,
        activityLogs: activityLogs.length,
        securityEvents: securityEvents.length,
        guestDocuments: guestDocuments.length,
        roomRestrictions: roomRestrictions.length,
        nightAudits: nightAudits.length,
        cashierShifts: cashierShifts.length,
        channels: channels.length,
        departments: departments.length,
      },
    },
    users,
    properties,
    rooms,
    roomTypes,
    reservations,
    guests,
    folios,
    folioTransactions,
    ratePlans,
    dailyRates,
    outlets,
    menuItems,
    hkTasks,
    employees,
    vendors,
    purchaseOrders,
    invoices,
    inventoryItems,
    activityLogs,
    securityEvents,
    guestDocuments,
    roomRestrictions,
    nightAudits,
    cashierShifts,
    channels,
    departments,
  }
}

/**
 * POST /api/drive/backup — Create a database backup on Google Drive.
 */
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  // Auth check — admin only
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  // Check Google Drive configuration
  if (!isGoogleDriveConfigured()) {
    return NextResponse.json(
      {
        error: 'Google Drive is not configured',
        detail: 'Set GOOGLE_DRIVE_KEY_JSON (paste entire service account JSON key file) to enable Google Drive.',
      },
      { status: 503 },
    )
  }

  const drive = getDriveClient()
  if (!drive) {
    return NextResponse.json(
      { error: 'Failed to initialize Google Drive client' },
      { status: 500 },
    )
  }

  try {
    // Export database
    const backupData = await exportDatabase()
    const jsonContent = JSON.stringify(backupData, null, 2)

    // Build folder structure: Meridian-ERP/Backups/YYYY-MM-DD/
    const now = new Date()
    const dateStr = now.toISOString().slice(0, 10) // YYYY-MM-DD
    const timeStr = now.toISOString().replace(/[:.]/g, '-').slice(0, 19) // YYYY-MM-DDTHH-MM-SS

    const { backupsId } = await ensureMeridianFolderStructure(drive)
    if (!backupsId) {
      return NextResponse.json(
        { error: 'Failed to create Meridian-ERP/Backups folder in Google Drive' },
        { status: 500 },
      )
    }

    // Create date subfolder
    const dateFolderId = await findOrCreateFolder(drive, dateStr, backupsId)
    if (!dateFolderId) {
      return NextResponse.json(
        { error: `Failed to create date folder "${dateStr}" in Google Drive` },
        { status: 500 },
      )
    }

    // Upload backup file
    const fileName = `backup-${timeStr}.json`
    const result = await uploadFile(drive, {
      name: fileName,
      content: jsonContent,
      mimeType: 'application/json',
      parentId: dateFolderId,
    })

    if (!result) {
      return NextResponse.json(
        { error: 'Failed to upload backup file to Google Drive' },
        { status: 500 },
      )
    }

    return NextResponse.json({
      success: true,
      fileId: result.id,
      webViewLink: result.webViewLink,
      fileName,
      folder: `Meridian-ERP/Backups/${dateStr}/`,
      size: Buffer.byteLength(jsonContent, 'utf-8'),
      tables: (backupData._meta as Record<string, unknown>).tables,
      exportedAt: (backupData._meta as Record<string, unknown>).exportedAt,
    }, { status: 201 })
  } catch (error) {
    console.error('[drive/backup] POST error:', error)
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json(
      { error: 'Backup failed', detail: message },
      { status: 500 },
    )
  }
}

/**
 * GET /api/drive/backup — List recent backups from Google Drive.
 */
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  // Auth check — admin only
  const auth = await requireAuth(request, ['admin'])
  if (auth instanceof NextResponse) return auth

  // Check Google Drive configuration
  if (!isGoogleDriveConfigured()) {
    return NextResponse.json(
      {
        configured: false,
        message: 'Google Drive is not configured. Set GOOGLE_DRIVE_KEY_JSON to enable.',
      },
      { status: 200 },
    )
  }

  const drive = getDriveClient()
  if (!drive) {
    return NextResponse.json(
      { error: 'Failed to initialize Google Drive client' },
      { status: 500 },
    )
  }

  try {
    const { searchParams } = new URL(request.url)
    const limit = Math.min(parseInt(searchParams.get('limit') ?? '20', 10), 100)

    // Ensure the folder structure exists
    const { backupsId } = await ensureMeridianFolderStructure(drive)
    if (!backupsId) {
      return NextResponse.json(
        { configured: true, backups: [], message: 'Backups folder not found' },
        { status: 200 },
      )
    }

    // List all date folders
    const dateFolders = await listFiles(drive, {
      parentId: backupsId,
      query: "mimeType = 'application/vnd.google-apps.folder'",
      pageSize: limit,
    })

    // Get backup files from each date folder (most recent first)
    const backups: Array<{
      id: string
      name: string
      createdTime?: string
      size?: string
      webViewLink?: string
      dateFolder: string
    }> = []

    for (const folder of dateFolders.slice(0, 10)) {
      const files = await listFiles(drive, {
        parentId: folder.id,
        query: "mimeType = 'application/json'",
        pageSize: 20,
      })
      for (const file of files) {
        backups.push({
          id: file.id,
          name: file.name,
          createdTime: file.createdTime,
          size: file.size,
          webViewLink: file.webViewLink,
          dateFolder: folder.name,
        })
      }
      if (backups.length >= limit) break
    }

    return NextResponse.json({
      configured: true,
      backups: backups.slice(0, limit),
      totalFolders: dateFolders.length,
    })
  } catch (error) {
    console.error('[drive/backup] GET error:', error)
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json(
      { error: 'Failed to list backups', detail: message },
      { status: 500 },
    )
  }
}
