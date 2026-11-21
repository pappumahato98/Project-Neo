/**
 * Google Drive Status API — Connection Status and Configuration Check.
 *
 * GET /api/drive/status
 *   - Checks if Google Drive is configured (env vars present)
 *   - Tests the connection by listing files or about info
 *   - Returns status, folder structure info
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/security/auth-helpers'
import {
  getDriveClient,
  isGoogleDriveConfigured,
  getServiceAccountEmail,
  findOrCreateFolder,
  listFiles,
  ensureMeridianFolderStructure,
} from '@/lib/google-drive'
import { withModuleResilience } from '@/lib/resilience/guard'

/** Maximum serverless function duration (seconds) */
export const maxDuration = 30

/**
 * GET /api/drive/status — Check Google Drive connection status.
 *
 * Returns:
 *   - configured: boolean — whether env vars are set
 *   - connected: boolean — whether the API can reach Google Drive
 *   - folders: object — folder structure info (if connected)
 *   - error: string — error message (if connection failed)
 */
export const GET = withModuleResilience(GETHandler)

async function GETHandler(request: NextRequest) {
  // Auth check — admin/gm only for status check
  const auth = await requireAuth(request, ['admin', 'gm'])
  if (auth instanceof NextResponse) return auth

  // Check configuration
  const configured = isGoogleDriveConfigured()

  if (!configured) {
    return NextResponse.json({
      configured: false,
      connected: false,
      message: 'Google Drive is not configured.',
      detail: 'Set GOOGLE_DRIVE_KEY_JSON (paste entire JSON key file) to enable Google Drive.',
      setupEndpoint: '/api/drive/setup',
      requiredVars: [
        'GOOGLE_DRIVE_KEY_JSON — Paste the entire service account JSON key file (easiest!)',
      ],
      alternativeVars: [
        'GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY — Two separate env vars',
      ],
    })
  }

  // Test connection
  const drive = getDriveClient()
  if (!drive) {
    return NextResponse.json({
      configured: true,
      connected: false,
      message: 'Failed to initialize Google Drive client. Check your service account credentials.',
    })
  }

  try {
    // Test the connection by calling the About API
    const aboutResult = await drive.about.get({
      fields: 'user(emailAddress, displayName), storageQuota(limit, usage, remaining)',
    })

    const userEmail = aboutResult.data.user?.emailAddress ?? 'unknown'
    const displayName = aboutResult.data.user?.displayName ?? 'unknown'
    const storageQuota = aboutResult.data.storageQuota

    // Check/ensure the Meridian-ERP folder structure
    let folderStructure: {
      rootId: string | null
      backupsId: string | null
      documentsId: string | null
      reportsId: string | null
    } | null = null

    try {
      folderStructure = await ensureMeridianFolderStructure(drive)
    } catch (folderError) {
      console.warn('[drive/status] Could not ensure folder structure:', folderError)
    }

    // Count files in each section
    let backupCount = 0
    let documentFolders = 0
    let reportTypes = 0

    try {
      if (folderStructure?.backupsId) {
        const backupFolders = await listFiles(drive, {
          parentId: folderStructure.backupsId,
          query: "mimeType = 'application/vnd.google-apps.folder'",
          pageSize: 1,
        })
        backupCount = backupFolders.length
      }
    } catch { /* non-critical */ }

    try {
      if (folderStructure?.documentsId) {
        const docFolders = await listFiles(drive, {
          parentId: folderStructure.documentsId,
          query: "mimeType = 'application/vnd.google-apps.folder'",
          pageSize: 100,
        })
        documentFolders = docFolders.length
      }
    } catch { /* non-critical */ }

    try {
      if (folderStructure?.reportsId) {
        const reportFolders = await listFiles(drive, {
          parentId: folderStructure.reportsId,
          query: "mimeType = 'application/vnd.google-apps.folder'",
          pageSize: 100,
        })
        reportTypes = reportFolders.length
      }
    } catch { /* non-critical */ }

    return NextResponse.json({
      configured: true,
      connected: true,
      serviceAccount: {
        email: (getServiceAccountEmail() || process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL) ?? '',
        user: userEmail,
        displayName,
      },
      storage: {
        limit: storageQuota?.limit ? Number(storageQuota.limit) : null,
        usage: storageQuota?.usage ? Number(storageQuota.usage) : null,
        remaining: storageQuota?.remaining ? Number(storageQuota.remaining) : null,
        usageFormatted: storageQuota?.usage
          ? formatBytes(Number(storageQuota.usage))
          : null,
        limitFormatted: storageQuota?.limit
          ? formatBytes(Number(storageQuota.limit))
          : null,
      },
      folders: {
        root: folderStructure?.rootId ? { id: folderStructure.rootId, name: 'Meridian-ERP' } : null,
        backups: folderStructure?.backupsId ? { id: folderStructure.backupsId, name: 'Backups', dateFolders: backupCount } : null,
        documents: folderStructure?.documentsId ? { id: folderStructure.documentsId, name: 'Documents', guestFolders: documentFolders } : null,
        reports: folderStructure?.reportsId ? { id: folderStructure.reportsId, name: 'Reports', reportTypes } : null,
      },
      sharedDriveId: process.env.GOOGLE_SHARED_DRIVE_ID ?? null,
    })
  } catch (error) {
    console.error('[drive/status] Connection test failed:', error)
    const message = error instanceof Error ? error.message : 'Unknown error'

    return NextResponse.json({
      configured: true,
      connected: false,
      message: 'Failed to connect to Google Drive API.',
      detail: message,
      hint: 'Ensure the service account has the Google Drive API enabled and appropriate permissions.',
    })
  }
}

/**
 * Format bytes into a human-readable string.
 */
function formatBytes(bytes: number, decimals = 2): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(decimals))} ${sizes[i]}`
}
