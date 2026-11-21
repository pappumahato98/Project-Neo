/**
 * Google Drive Documents API — Guest Document Management.
 *
 * POST /api/drive/documents
 *   - Uploads a document for a guest (invoice, ID copy, contract, etc.)
 *   - Stores in Meridian-ERP/Documents/{guestName}/ folder
 *   - Records the file reference in the database (GuestDocument table)
 *   - Returns the Google Drive file ID, URL, and database record
 *
 * GET /api/drive/documents
 *   - Lists documents for a specific guest, or all documents
 *   - Supports filtering by guestId, reservationId, docType
 */

import { NextRequest, NextResponse } from 'next/server'
import { db, resolvePropertyId } from '@/lib/db'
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

/** Valid document types for upload */
const VALID_UPLOAD_DOC_TYPES = new Set([
  'invoice',
  'id_copy',
  'contract',
  'passport',
  'national_id',
  'drivers_license',
  'visa',
  'birth_certificate',
  'registration_card',
  'folio',
  'other',
])

/**
 * Sanitize a guest name for use as a Google Drive folder name.
 * Replaces characters that are invalid in Drive folder names.
 */
function sanitizeFolderName(name: string): string {
  return name
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100) // Google Drive name length limit
}

/**
 * POST /api/drive/documents — Upload a document for a guest.
 *
 * Request body:
 *   - guestId: string (required)
 *   - reservationId: string (required for GuestDocument record)
 *   - docType: string (required — e.g. 'invoice', 'id_copy', 'contract')
 *   - fileName: string (required)
 *   - content: string (required — base64-encoded file content)
 *   - mimeType: string (required — e.g. 'application/pdf', 'image/jpeg')
 *   - notes: string (optional)
 */
export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(request: NextRequest) {
  // Auth check
  const auth = await requireAuth(request, ['admin', 'gm', 'manager', 'supervisor'])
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
      guestId,
      reservationId,
      docType,
      fileName,
      content,
      mimeType,
      notes,
    } = body as {
      guestId?: string
      reservationId?: string
      docType?: string
      fileName?: string
      content?: string
      mimeType?: string
      notes?: string
    }

    // Validate required fields
    if (!guestId) {
      return NextResponse.json({ error: 'guestId is required' }, { status: 400 })
    }
    if (!docType) {
      return NextResponse.json({ error: 'docType is required' }, { status: 400 })
    }
    if (!VALID_UPLOAD_DOC_TYPES.has(docType)) {
      return NextResponse.json(
        { error: `Invalid docType. Must be one of: ${Array.from(VALID_UPLOAD_DOC_TYPES).join(', ')}` },
        { status: 400 },
      )
    }
    if (!fileName) {
      return NextResponse.json({ error: 'fileName is required' }, { status: 400 })
    }
    if (!content) {
      return NextResponse.json({ error: 'content (base64-encoded) is required' }, { status: 400 })
    }
    if (!mimeType) {
      return NextResponse.json({ error: 'mimeType is required' }, { status: 400 })
    }

    // Look up the guest to get name
    const guest = await db.guest.findUnique({
      where: { id: guestId },
      select: { id: true, firstName: true, lastName: true },
    })

    if (!guest) {
      return NextResponse.json({ error: 'Guest not found' }, { status: 404 })
    }

    // Verify reservation exists if provided
    if (reservationId) {
      const reservation = await db.reservation.findUnique({
        where: { id: reservationId },
        select: { id: true },
      })
      if (!reservation) {
        return NextResponse.json({ error: 'Reservation not found' }, { status: 404 })
      }
    }

    // Build folder structure: Meridian-ERP/Documents/{guestName}/
    const { documentsId } = await ensureMeridianFolderStructure(drive)
    if (!documentsId) {
      return NextResponse.json(
        { error: 'Failed to create Meridian-ERP/Documents folder in Google Drive' },
        { status: 500 },
      )
    }

    const guestFolderName = sanitizeFolderName(`${guest.firstName} ${guest.lastName}`)
    const guestFolderId = await findOrCreateFolder(drive, guestFolderName, documentsId)
    if (!guestFolderId) {
      return NextResponse.json(
        { error: `Failed to create guest folder "${guestFolderName}" in Google Drive` },
        { status: 500 },
      )
    }

    // Decode base64 content
    const fileBuffer = Buffer.from(content, 'base64')

    // Upload file to Google Drive
    const result = await uploadFile(drive, {
      name: fileName,
      content: fileBuffer,
      mimeType,
      parentId: guestFolderId,
    })

    if (!result) {
      return NextResponse.json(
        { error: 'Failed to upload document to Google Drive' },
        { status: 500 },
      )
    }

    // Record in GuestDocument table if reservationId is provided
    let dbRecord = null
    if (reservationId) {
      dbRecord = await db.guestDocument.create({
        data: {
          propertyId,
          reservationId,
          guestId,
          docType,
          fileName,
          fileSize: fileBuffer.length,
          filePath: result.webViewLink || `gdrive://${result.id}`,
          notes: notes || `Uploaded to Google Drive: ${fileName}`,
        },
      })
    }

    return NextResponse.json({
      success: true,
      fileId: result.id,
      webViewLink: result.webViewLink,
      fileName,
      folder: `Meridian-ERP/Documents/${guestFolderName}/`,
      size: fileBuffer.length,
      docType,
      guestId,
      dbRecord,
    }, { status: 201 })
  } catch (error) {
    console.error('[drive/documents] POST error:', error)
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json(
      { error: 'Document upload failed', detail: message },
      { status: 500 },
    )
  }
}

/**
 * GET /api/drive/documents — List documents for a guest or all documents.
 *
 * Query params:
 *   - guestId: string (optional — filter by guest)
 *   - reservationId: string (optional — filter by reservation)
 *   - docType: string (optional — filter by doc type)
 *   - limit: number (optional — max results, default 50)
 *   - source: 'db' | 'drive' (optional — where to list from, default 'db')
 */
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  // Auth check
  const auth = await requireAuth(request)
  if (auth instanceof NextResponse) return auth

  try {
    const propertyId = await resolvePropertyId(request)
    const { searchParams } = new URL(request.url)
    const guestId = searchParams.get('guestId')
    const reservationId = searchParams.get('reservationId')
    const docType = searchParams.get('docType')
    const limit = Math.min(parseInt(searchParams.get('limit') ?? '50', 10), 200)
    const source = searchParams.get('source') ?? 'db'

    // Source: database (default) — list GuestDocument records
    if (source === 'db') {
      const where: Record<string, unknown> = { propertyId }
      if (guestId) where.guestId = guestId
      if (reservationId) where.reservationId = reservationId
      if (docType) where.docType = docType

      const documents = await db.guestDocument.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
        include: {
          reservation: {
            select: {
              id: true,
              confirmationNo: true,
              guest: {
                select: { id: true, firstName: true, lastName: true },
              },
            },
          },
        },
      })

      return NextResponse.json({
        source: 'db',
        documents,
        total: documents.length,
      })
    }

    // Source: Google Drive — list files from Drive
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

    // Ensure the folder structure exists
    const { documentsId } = await ensureMeridianFolderStructure(drive)
    if (!documentsId) {
      return NextResponse.json({
        configured: true,
        documents: [],
        message: 'Documents folder not found in Google Drive',
      })
    }

    // If guestId provided, look up guest name and list from their folder
    if (guestId) {
      const guest = await db.guest.findUnique({
        where: { id: guestId },
        select: { firstName: true, lastName: true },
      })

      if (guest) {
        const guestFolderName = sanitizeFolderName(`${guest.firstName} ${guest.lastName}`)
        // Find the guest's folder
        const guestFolders = await listFiles(drive, {
          parentId: documentsId,
          query: `name = '${guestFolderName.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder'`,
          pageSize: 1,
        })

        if (guestFolders.length > 0) {
          const files = await listFiles(drive, {
            parentId: guestFolders[0].id,
            pageSize: limit,
          })
          return NextResponse.json({
            configured: true,
            source: 'drive',
            documents: files,
            guestFolder: guestFolderName,
          })
        }
      }

      return NextResponse.json({
        configured: true,
        source: 'drive',
        documents: [],
        guestFolder: null,
      })
    }

    // List all guest folders
    const guestFolders = await listFiles(drive, {
      parentId: documentsId,
      query: "mimeType = 'application/vnd.google-apps.folder'",
      pageSize: limit,
    })

    return NextResponse.json({
      configured: true,
      source: 'drive',
      folders: guestFolders,
      totalFolders: guestFolders.length,
    })
  } catch (error) {
    console.error('[drive/documents] GET error:', error)
    const message = error instanceof Error ? error.message : 'Unknown error'
    return NextResponse.json(
      { error: 'Failed to list documents', detail: message },
      { status: 500 },
    )
  }
}
