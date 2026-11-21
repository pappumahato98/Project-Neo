/**
 * Google Drive Reports API — Report Export to Google Drive.
 *
 * POST /api/drive/reports
 *   - Exports a report (PDF/Excel/JSON) to Google Drive
 *   - Supported reports: daily-arrival, daily-departure, room-status, revenue, occupancy
 *   - Stores in Meridian-ERP/Reports/{reportType}/ folder
 *
 * GET /api/drive/reports
 *   - Lists exported reports from Google Drive
 *   - Supports filtering by reportType
 */

import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
import { requireAuth } from '@/lib/security/auth-helpers'
import { logSecurityEvent } from '@/lib/security/audit'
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

/** Supported report types */
const VALID_REPORT_TYPES = new Set([
  'daily-arrival',
  'daily-departure',
  'room-status',
  'revenue',
  'occupancy',
  'night-audit',
  'folio',
  'guest-list',
  'housekeeping',
  'custom',
])

/** Default MIME types for report formats */
const FORMAT_MIME_TYPES: Record<string, string> = {
  json: 'application/json',
  csv: 'text/csv',
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  html: 'text/html',
}

// ─── Report Data Generators ────────────────────────────────────────

/**
 * Generate report data based on type.
 * Each generator returns a JSON-serializable object.
 */
async function generateReportData(
  reportType: string,
  propertyId: string,
  date?: string,
): Promise<Record<string, unknown>> {
  const reportDate = date ?? new Date().toISOString().slice(0, 10)
  const dateStart = new Date(reportDate)
  const dateEnd = new Date(reportDate)
  dateEnd.setHours(23, 59, 59, 999)

  switch (reportType) {
    case 'daily-arrival': {
      const arrivals = await db.reservation.findMany({
        where: {
          propertyId,
          checkIn: { gte: dateStart, lte: dateEnd },
          status: { in: ['confirmed', 'checked_in'] },
        },
        include: {
          guest: { select: { id: true, firstName: true, lastName: true, phone: true, email: true } },
          room: { select: { id: true, number: true } },
        },
        orderBy: { checkIn: 'asc' },
      })
      return { reportType, reportDate, totalArrivals: arrivals.length, arrivals }
    }

    case 'daily-departure': {
      const departures = await db.reservation.findMany({
        where: {
          propertyId,
          checkOut: { gte: dateStart, lte: dateEnd },
          status: { in: ['checked_in', 'checked_out'] },
        },
        include: {
          guest: { select: { id: true, firstName: true, lastName: true, phone: true, email: true } },
          room: { select: { id: true, number: true } },
        },
        orderBy: { checkOut: 'asc' },
      })
      return { reportType, reportDate, totalDepartures: departures.length, departures }
    }

    case 'room-status': {
      const rooms = await db.room.findMany({
        where: { propertyId },
        include: {
          roomType: { select: { id: true, name: true, code: true } },
          reservations: {
            where: { status: 'checked_in' },
            take: 1,
            include: {
              guest: { select: { id: true, firstName: true, lastName: true } },
            },
          },
        },
        orderBy: { number: 'asc' },
      })
      const statusCounts: Record<string, number> = {}
      for (const room of rooms) {
        statusCounts[room.status] = (statusCounts[room.status] ?? 0) + 1
      }
      return { reportType, reportDate, totalRooms: rooms.length, statusCounts, rooms }
    }

    case 'revenue': {
      const transactions = await db.folioTransaction.findMany({
        where: {
          propertyId,
          createdAt: { gte: dateStart, lte: dateEnd },
        },
        include: {
          folio: {
            select: {
              id: true,
              folioType: true,
              reservation: {
                select: {
                  id: true,
                  guest: { select: { firstName: true, lastName: true } },
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      })
      const totalRevenue = transactions
        .filter(t => t.amount > 0)
        .reduce((sum, t) => sum + t.amount, 0)
      const totalCharges = transactions
        .filter(t => t.amount > 0)
        .reduce((sum, t) => sum + t.amount, 0)
      const totalPayments = transactions
        .filter(t => t.amount < 0)
        .reduce((sum, t) => sum + Math.abs(t.amount), 0)
      return {
        reportType,
        reportDate,
        totalRevenue,
        totalCharges,
        totalPayments,
        transactionCount: transactions.length,
        transactions,
      }
    }

    case 'occupancy': {
      const totalRooms = await db.room.count({ where: { propertyId } })
      const occupiedRooms = await db.room.count({
        where: { propertyId, status: 'occupied' },
      })
      const occupancyRate = totalRooms > 0 ? (occupiedRooms / totalRooms) * 100 : 0
      const availableRooms = totalRooms - occupiedRooms
      const roomsByStatus = await db.room.groupBy({
        by: ['status'],
        where: { propertyId },
        _count: true,
      })
      return {
        reportType,
        reportDate,
        totalRooms,
        occupiedRooms,
        availableRooms,
        occupancyRate: Math.round(occupancyRate * 100) / 100,
        roomsByStatus,
      }
    }

    default: {
      // Custom or unknown report type — return basic property info
      const property = await db.property.findUnique({
        where: { id: propertyId },
      })
      return {
        reportType,
        reportDate,
        property,
        message: 'Custom report — provide data via content field',
      }
    }
  }
}

/**
 * POST /api/drive/reports — Export a report to Google Drive.
 *
 * Request body:
 *   - reportType: string (required — e.g. 'daily-arrival', 'revenue')
 *   - format: string (optional — 'json', 'csv', default 'json')
 *   - date: string (optional — ISO date YYYY-MM-DD, default today)
 *   - content: string (optional — base64-encoded custom content, overrides generated data)
 *   - fileName: string (optional — custom file name)
 *   - mimeType: string (optional — custom MIME type)
 */
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  // Auth check — manager and above
  const auth = await requireAuth(request, ['admin', 'gm', 'manager'])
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
    const propertyId = await resolvePropertyId(request)
    const body = await request.json()
    const {
      reportType,
      format = 'json',
      date,
      content: customContent,
      fileName: customFileName,
      mimeType: customMimeType,
    } = body as {
      reportType?: string
      format?: string
      date?: string
      content?: string
      fileName?: string
      mimeType?: string
    }

    // Validate report type
    if (!reportType) {
      return NextResponse.json({ error: 'reportType is required' }, { status: 400 })
    }

    // Audit log for data export
    logSecurityEvent({
      type: 'data_export', level: 'info',
      userId: auth.user.id, email: auth.user.email,
      details: `Report export: ${reportType}`,
    })
    if (!VALID_REPORT_TYPES.has(reportType)) {
      return NextResponse.json(
        { error: `Invalid reportType. Must be one of: ${Array.from(VALID_REPORT_TYPES).join(', ')}` },
        { status: 400 },
      )
    }

    // Build folder structure: Meridian-ERP/Reports/{reportType}/
    const { reportsId } = await ensureMeridianFolderStructure(drive)
    if (!reportsId) {
      return NextResponse.json(
        { error: 'Failed to create Meridian-ERP/Reports folder in Google Drive' },
        { status: 500 },
      )
    }

    const reportTypeFolderId = await findOrCreateFolder(drive, reportType, reportsId)
    if (!reportTypeFolderId) {
      return NextResponse.json(
        { error: `Failed to create report type folder "${reportType}" in Google Drive` },
        { status: 500 },
      )
    }

    // Determine file content, name, and MIME type
    let fileContent: string | Buffer
    let fileName: string
    let fileMimeType: string

    if (customContent) {
      // Use custom base64-encoded content
      fileContent = Buffer.from(customContent, 'base64')
      const now = new Date()
      const timestamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19)
      fileName = customFileName ?? `${reportType}-report-${timestamp}.${format}`
      fileMimeType = customMimeType ?? FORMAT_MIME_TYPES[format] ?? 'application/octet-stream'
    } else {
      // Generate report data
      const reportData = await generateReportData(reportType, propertyId, date)
      const now = new Date()
      const timestamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19)

      if (format === 'csv') {
        // Simple CSV conversion for flat data
        fileContent = jsonToCsv(reportData)
        fileName = customFileName ?? `${reportType}-report-${timestamp}.csv`
        fileMimeType = 'text/csv'
      } else {
        // Default to JSON
        fileContent = JSON.stringify(reportData, null, 2)
        fileName = customFileName ?? `${reportType}-report-${timestamp}.json`
        fileMimeType = 'application/json'
      }
    }

    // Upload to Google Drive
    const result = await uploadFile(drive, {
      name: fileName,
      content: fileContent,
      mimeType: fileMimeType,
      parentId: reportTypeFolderId,
    })

    if (!result) {
      return NextResponse.json(
        { error: 'Failed to upload report to Google Drive' },
        { status: 500 },
      )
    }

    return NextResponse.json({
      success: true,
      fileId: result.id,
      webViewLink: result.webViewLink,
      fileName,
      reportType,
      format,
      folder: `Meridian-ERP/Reports/${reportType}/`,
      size: typeof fileContent === 'string'
        ? Buffer.byteLength(fileContent, 'utf-8')
        : fileContent.length,
    }, { status: 201 })
  } catch (error) {
    console.error('[drive/reports] POST error:', error)
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json(
      { error: 'Report export failed', detail: message },
      { status: 500 },
    )
  }
}

/**
 * GET /api/drive/reports — List exported reports from Google Drive.
 *
 * Query params:
 *   - reportType: string (optional — filter by report type folder)
 *   - limit: number (optional — max results, default 50)
 */
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  // Auth check
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  // Check Google Drive configuration
  if (!isGoogleDriveConfigured()) {
    return NextResponse.json(
      {
        configured: false,
        message: 'Google Drive is not configured.',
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
    const reportType = searchParams.get('reportType')
    const limit = Math.min(parseInt(searchParams.get('limit') ?? '50', 10), 200)

    // Ensure the folder structure exists
    const { reportsId } = await ensureMeridianFolderStructure(drive)
    if (!reportsId) {
      return NextResponse.json({
        configured: true,
        reports: [],
        message: 'Reports folder not found in Google Drive',
      })
    }

    // If specific report type, list files in that subfolder
    if (reportType) {
      const typeFolders = await listFiles(drive, {
        parentId: reportsId,
        query: `name = '${reportType.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder'`,
        pageSize: 1,
      })

      if (typeFolders.length === 0) {
        return NextResponse.json({
          configured: true,
          reportType,
          reports: [],
        })
      }

      const files = await listFiles(drive, {
        parentId: typeFolders[0].id,
        pageSize: limit,
      })

      return NextResponse.json({
        configured: true,
        reportType,
        reports: files,
      })
    }

    // List all report type folders
    const typeFolders = await listFiles(drive, {
      parentId: reportsId,
      query: "mimeType = 'application/vnd.google-apps.folder'",
      pageSize: 20,
    })

    // Get files from each type folder
    const reportGroups: Array<{
      reportType: string
      files: Array<{
        id: string
        name: string
        createdTime?: string
        size?: string
        webViewLink?: string
      }>
    }> = []

    for (const folder of typeFolders) {
      const files = await listFiles(drive, {
        parentId: folder.id,
        pageSize: limit,
      })
      reportGroups.push({
        reportType: folder.name,
        files,
      })
    }

    return NextResponse.json({
      configured: true,
      reportGroups,
      totalTypes: typeFolders.length,
    })
  } catch (error) {
    console.error('[drive/reports] GET error:', error)
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json(
      { error: 'Failed to list reports', detail: message },
      { status: 500 },
    )
  }
}

// ─── Helpers ───────────────────────────────────────────────────────

/**
 * Convert a JSON object to a simple CSV string.
 * Flattens the top-level keys and handles arrays of objects.
 */
function jsonToCsv(data: Record<string, unknown>): string {
  // Find the first array of objects in the data
  const entries = Object.entries(data)
  let arrayKey: string | null = null
  let arrayData: unknown[] = []

  for (const [key, value] of entries) {
    if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'object' && value[0] !== null) {
      arrayKey = key
      arrayData = value
      break
    }
  }

  if (!arrayKey || arrayData.length === 0) {
    // No array found — return the full JSON as-is
    return JSON.stringify(data, null, 2)
  }

  // Get headers from first item
  const headers = Object.keys(arrayData[0] as Record<string, unknown>)
  const csvRows: string[] = [headers.join(',')]

  for (const item of arrayData) {
    const row = headers.map(h => {
      const val = (item as Record<string, unknown>)[h]
      if (val === null || val === undefined) return ''
      const str = typeof val === 'object' ? JSON.stringify(val) : String(val)
      // Escape CSV values that contain commas or quotes
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`
      }
      return str
    })
    csvRows.push(row.join(','))
  }

  return csvRows.join('\n')
}
