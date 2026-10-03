/**
 * Google Drive Client Library — Service Account Authentication.
 *
 * Provides an authenticated Google Drive client and utility functions
 * for uploading, listing, creating, downloading, and deleting files
 * in Google Drive. Uses Service Account credentials from environment
 * variables (GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY).
 *
 * Features:
 *   - Missing credentials handled gracefully (returns null with warning)
 *   - Rate-limiting retry with exponential backoff
 *   - Proper TypeScript types throughout
 *   - JSDoc on all public functions
 */

import { google, drive_v3 } from 'googleapis'

// ─── Environment Configuration ─────────────────────────────────────

/** Service account email for Google Drive API */
const SERVICE_ACCOUNT_EMAIL = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? ''
/** Service account private key for Google Drive API */
const SERVICE_ACCOUNT_PRIVATE_KEY = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY ?? ''
/** Optional: shared Drive ID to scope all operations */
const SHARED_DRIVE_ID = process.env.GOOGLE_SHARED_DRIVE_ID ?? ''

/**
 * Check whether Google Drive credentials are configured.
 * Returns true only if both required env vars are present.
 */
export function isGoogleDriveConfigured(): boolean {
  return !!(SERVICE_ACCOUNT_EMAIL && SERVICE_ACCOUNT_PRIVATE_KEY)
}

// ─── Retry Helper ──────────────────────────────────────────────────

const MAX_RETRIES = 3
const BASE_DELAY_MS = 500

/**
 * Retry a function with exponential backoff for Google API rate limits.
 * Google APIs return HTTP 429 or 403 with rateLimitExceeded on throttle.
 *
 * @param fn - Async function to retry
 * @returns Result of the function
 * @throws Last error if all retries exhausted
 */
async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastError: unknown
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn()
    } catch (err: unknown) {
      lastError = err
      const isRateLimit =
        err instanceof Error && (
          err.message.includes('rate limit') ||
          err.message.includes('Rate limit') ||
          err.message.includes('429') ||
          err.message.includes('rateLimitExceeded') ||
          err.message.includes('user rate limit exceeded')
        )
      if (!isRateLimit || attempt >= MAX_RETRIES) {
        throw err
      }
      const delay = BASE_DELAY_MS * Math.pow(2, attempt)
      console.warn(`[google-drive] Rate limited, retrying in ${delay}ms (attempt ${attempt + 1}/${MAX_RETRIES})...`)
      await new Promise(r => setTimeout(r, delay))
    }
  }
  throw lastError
}

// ─── Client Initialization ─────────────────────────────────────────

/**
 * Get an authenticated Google Drive client using Service Account credentials.
 *
 * The service account must have access to the target folder/drive.
 * Set environment variables:
 *   - GOOGLE_SERVICE_ACCOUNT_EMAIL: the service account email
 *   - GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: the PEM private key (with \n escapes)
 *   - GOOGLE_SHARED_DRIVE_ID (optional): shared Drive ID to scope operations
 *
 * @returns Authenticated Drive client, or null if credentials are missing
 */
export function getDriveClient(): drive_v3.Drive | null {
  if (!isGoogleDriveConfigured()) {
    console.warn('[google-drive] Credentials not configured. Set GOOGLE_SERVICE_ACCOUNT_EMAIL and GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY env vars.')
    return null
  }

  try {
    const auth = new google.auth.JWT(
      SERVICE_ACCOUNT_EMAIL,
      undefined,
      SERVICE_ACCOUNT_PRIVATE_KEY.replace(/\\n/g, '\n'),
      ['https://www.googleapis.com/auth/drive'],
    )

    return google.drive({ version: 'v3', auth })
  } catch (err) {
    console.error('[google-drive] Failed to create Drive client:', err)
    return null
  }
}

// ─── Type Definitions ──────────────────────────────────────────────

/** Options for uploading a file to Google Drive */
export interface UploadFileOptions {
  /** File name in Google Drive */
  name: string
  /** File content as string or Buffer */
  content: string | Buffer
  /** MIME type (e.g. 'application/json', 'application/pdf') */
  mimeType: string
  /** Parent folder ID (optional — defaults to root or shared drive) */
  parentId?: string
}

/** Options for listing files in a folder */
export interface ListFilesOptions {
  /** Parent folder ID to list (optional) */
  parentId?: string
  /** Search query (Google Drive query syntax, optional) */
  query?: string
  /** Maximum number of results per page (default 100) */
  pageSize?: number
  /** Fields to include in the response */
  fields?: string
}

/** Result from listing files */
export interface DriveFile {
  id: string
  name: string
  mimeType: string
  parents?: string[]
  createdTime?: string
  modifiedTime?: string
  size?: string
  webViewLink?: string
  webContentLink?: string
}

// ─── File Operations ───────────────────────────────────────────────

/**
 * Upload a file to Google Drive.
 *
 * Creates a new file with the given content. If a file with the same
 * name already exists in the target folder, it creates a new version.
 *
 * @param drive - Authenticated Drive client from getDriveClient()
 * @param options - Upload options (name, content, mimeType, parentId)
 * @returns Google Drive file ID and web link, or null on failure
 */
export async function uploadFile(
  drive: drive_v3.Drive,
  options: UploadFileOptions,
): Promise<{ id: string; webViewLink: string } | null> {
  const { name, content, mimeType, parentId } = options

  try {
    return await withRetry(async () => {
      const media = {
        mimeType,
        body: typeof content === 'string'
          ? content
          : Buffer.from(content).toString('utf-8'),
      }

      const fileMetadata: drive_v3.Schema$File = {
        name,
        ...(parentId ? { parents: [parentId] } : {}),
      }

      // If using a shared drive and no parent specified, add the shared drive ID
      if (!parentId && SHARED_DRIVE_ID) {
        fileMetadata.parents = [SHARED_DRIVE_ID]
      }

      const res = await drive.files.create({
        requestBody: fileMetadata,
        media,
        fields: 'id, webViewLink',
        ...(SHARED_DRIVE_ID ? { supportsAllDrives: true, includeItemsFromAllDrives: true } : {}),
      })

      if (!res.data.id) {
        console.error('[google-drive] Upload succeeded but no file ID returned')
        return null
      }

      return {
        id: res.data.id,
        webViewLink: res.data.webViewLink ?? '',
      }
    })
  } catch (err) {
    console.error(`[google-drive] Failed to upload file "${name}":`, err)
    return null
  }
}

/**
 * List files in a Google Drive folder.
 *
 * @param drive - Authenticated Drive client
 * @param options - List options (parentId, query, pageSize, fields)
 * @returns Array of DriveFile objects
 */
export async function listFiles(
  drive: drive_v3.Drive,
  options: ListFilesOptions = {},
): Promise<DriveFile[]> {
  const { parentId, query, pageSize = 100, fields = 'files(id, name, mimeType, parents, createdTime, modifiedTime, size, webViewLink, webContentLink)' } = options

  try {
    return await withRetry(async () => {
      // Build query string
      let q = ''
      if (parentId) {
        q += `'${parentId}' in parents`
      }
      if (query) {
        q += (q ? ' and ' : '') + query
      }
      q += (q ? ' and ' : '') + "trashed = false"

      const res = await drive.files.list({
        q: q || undefined,
        pageSize,
        fields,
        orderBy: 'createdTime desc',
        ...(SHARED_DRIVE_ID
          ? { corpora: 'drive', driveId: SHARED_DRIVE_ID, supportsAllDrives: true, includeItemsFromAllDrives: true }
          : {}),
      })

      return (res.data.files ?? []) as DriveFile[]
    })
  } catch (err) {
    console.error('[google-drive] Failed to list files:', err)
    return []
  }
}

/**
 * Create a folder in Google Drive.
 *
 * @param drive - Authenticated Drive client
 * @param name - Folder name
 * @param parentId - Parent folder ID (optional)
 * @returns Created folder ID, or null on failure
 */
export async function createFolder(
  drive: drive_v3.Drive,
  name: string,
  parentId?: string,
): Promise<string | null> {
  try {
    return await withRetry(async () => {
      const parents: string[] = []
      if (parentId) {
        parents.push(parentId)
      } else if (SHARED_DRIVE_ID) {
        parents.push(SHARED_DRIVE_ID)
      }

      const res = await drive.files.create({
        requestBody: {
          name,
          mimeType: 'application/vnd.google-apps.folder',
          ...(parents.length > 0 ? { parents } : {}),
        },
        fields: 'id',
        ...(SHARED_DRIVE_ID ? { supportsAllDrives: true } : {}),
      })

      return res.data.id ?? null
    })
  } catch (err) {
    console.error(`[google-drive] Failed to create folder "${name}":`, err)
    return null
  }
}

/**
 * Find or create a folder in Google Drive (idempotent).
 *
 * Searches for a folder by name in the given parent. If found, returns
 * its ID. If not, creates it and returns the new ID. This is safe to
 * call multiple times — it will not create duplicates.
 *
 * @param drive - Authenticated Drive client
 * @param name - Folder name to find or create
 * @param parentId - Parent folder ID (optional)
 * @returns Folder ID (existing or newly created), or null on failure
 */
export async function findOrCreateFolder(
  drive: drive_v3.Drive,
  name: string,
  parentId?: string,
): Promise<string | null> {
  try {
    // Search for existing folder
    const existingFiles = await listFiles(drive, {
      parentId,
      query: `name = '${name.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder'`,
      pageSize: 1,
      fields: 'files(id, name)',
    })

    if (existingFiles.length > 0 && existingFiles[0].id) {
      return existingFiles[0].id
    }

    // Folder doesn't exist — create it
    return await createFolder(drive, name, parentId)
  } catch (err) {
    console.error(`[google-drive] Failed to find or create folder "${name}":`, err)
    return null
  }
}

/**
 * Download a file from Google Drive by its ID.
 *
 * @param drive - Authenticated Drive client
 * @param fileId - Google Drive file ID
 * @returns File content as Buffer, or null on failure
 */
export async function downloadFile(
  drive: drive_v3.Drive,
  fileId: string,
): Promise<Buffer | null> {
  try {
    return await withRetry(async () => {
      const res = await drive.files.get(
        {
          fileId,
          alt: 'media',
          ...(SHARED_DRIVE_ID ? { supportsAllDrives: true } : {}),
        },
        { responseType: 'arraybuffer' },
      )

      return Buffer.from(res.data as ArrayBuffer)
    })
  } catch (err) {
    console.error(`[google-drive] Failed to download file "${fileId}":`, err)
    return null
  }
}

/**
 * Delete a file from Google Drive by its ID.
 *
 * @param drive - Authenticated Drive client
 * @param fileId - Google Drive file ID
 * @returns True if deleted, false on failure
 */
export async function deleteFile(
  drive: drive_v3.Drive,
  fileId: string,
): Promise<boolean> {
  try {
    await withRetry(async () => {
      await drive.files.delete({
        fileId,
        ...(SHARED_DRIVE_ID ? { supportsAllDrives: true } : {}),
      })
    })
    return true
  } catch (err) {
    console.error(`[google-drive] Failed to delete file "${fileId}":`, err)
    return false
  }
}

/**
 * Get a file's metadata by ID.
 *
 * @param drive - Authenticated Drive client
 * @param fileId - Google Drive file ID
 * @returns File metadata, or null on failure
 */
export async function getFileMetadata(
  drive: drive_v3.Drive,
  fileId: string,
): Promise<DriveFile | null> {
  try {
    return await withRetry(async () => {
      const res = await drive.files.get({
        fileId,
        fields: 'id, name, mimeType, parents, createdTime, modifiedTime, size, webViewLink, webContentLink',
        ...(SHARED_DRIVE_ID ? { supportsAllDrives: true } : {}),
      })
      return res.data as DriveFile
    })
  } catch (err) {
    console.error(`[google-drive] Failed to get file metadata for "${fileId}":`, err)
    return null
  }
}

/**
 * Build the standard Meridian-ERP folder structure in Google Drive.
 * Creates: Meridian-ERP/Backups, Meridian-ERP/Documents, Meridian-ERP/Reports
 *
 * @param drive - Authenticated Drive client
 * @returns Object with folder IDs for each section, or nulls on failure
 */
export async function ensureMeridianFolderStructure(drive: drive_v3.Drive): Promise<{
  rootId: string | null
  backupsId: string | null
  documentsId: string | null
  reportsId: string | null
}> {
  const rootId = await findOrCreateFolder(drive, 'Meridian-ERP')
  if (!rootId) {
    return { rootId: null, backupsId: null, documentsId: null, reportsId: null }
  }

  const [backupsId, documentsId, reportsId] = await Promise.all([
    findOrCreateFolder(drive, 'Backups', rootId),
    findOrCreateFolder(drive, 'Documents', rootId),
    findOrCreateFolder(drive, 'Reports', rootId),
  ])

  return { rootId, backupsId, documentsId, reportsId }
}
