/**
 * Google Drive Client Library — Simplified Service Account Auth.
 *
 * TWO WAYS TO CONFIGURE (pick whichever is easier):
 *
 * Option 1 — Single env var (EASIEST):
 *   GOOGLE_DRIVE_KEY_JSON = entire service account JSON file content
 *   (Just copy-paste the JSON from the Google Cloud download)
 *
 * Option 2 — Two env vars (original):
 *   GOOGLE_SERVICE_ACCOUNT_EMAIL = service account email
 *   GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY = private key (with \\n escapes)
 *
 * Features:
 *   - Graceful handling of missing credentials
 *   - Rate-limiting retry with exponential backoff
 *   - Auto folder structure creation
 *   - TypeScript types throughout
 */

import { google, drive_v3 } from 'googleapis'

// ─── Environment Configuration ─────────────────────────────────────

/** Full service account JSON (Option 1 — single env var) */
const KEY_JSON = process.env.GOOGLE_DRIVE_KEY_JSON ?? ''
/** Service account email (Option 2) */
const SERVICE_ACCOUNT_EMAIL = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL ?? ''
/** Service account private key (Option 2) */
const SERVICE_ACCOUNT_PRIVATE_KEY = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY ?? ''
/** Optional: shared Drive ID to scope all operations */
const SHARED_DRIVE_ID = process.env.GOOGLE_SHARED_DRIVE_ID ?? ''

// ─── Credential Parsing ─────────────────────────────────────────────

interface ServiceAccountCredentials {
  client_email: string
  private_key: string
  project_id?: string
}

/** Parse credentials from either env var format */
function parseCredentials(): ServiceAccountCredentials | null {
  // Option 1: Single JSON env var
  if (KEY_JSON) {
    try {
      const parsed = JSON.parse(KEY_JSON) as ServiceAccountCredentials
      if (parsed.client_email && parsed.private_key) {
        return parsed
      }
      console.warn('[google-drive] GOOGLE_DRIVE_KEY_JSON is missing client_email or private_key')
      return null
    } catch (err) {
      console.error('[google-drive] Failed to parse GOOGLE_DRIVE_KEY_JSON:', err)
      return null
    }
  }

  // Option 2: Two separate env vars
  if (SERVICE_ACCOUNT_EMAIL && SERVICE_ACCOUNT_PRIVATE_KEY) {
    return {
      client_email: SERVICE_ACCOUNT_EMAIL,
      private_key: SERVICE_ACCOUNT_PRIVATE_KEY,
    }
  }

  return null
}

/**
 * Check whether Google Drive credentials are configured.
 * Works with either env var format.
 */
export function isGoogleDriveConfigured(): boolean {
  return parseCredentials() !== null
}

/** Get the service account email for display purposes */
export function getServiceAccountEmail(): string {
  const creds = parseCredentials()
  return creds?.client_email ?? ''
}

// ─── Retry Helper ──────────────────────────────────────────────────

const MAX_RETRIES = 3
const BASE_DELAY_MS = 500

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
      if (!isRateLimit || attempt >= MAX_RETRIES) throw err
      const delay = BASE_DELAY_MS * Math.pow(2, attempt)
      console.warn(`[google-drive] Rate limited, retry in ${delay}ms (${attempt + 1}/${MAX_RETRIES})...`)
      await new Promise(r => setTimeout(r, delay))
    }
  }
  throw lastError
}

// ─── Client Initialization ─────────────────────────────────────────

/**
 * Get an authenticated Google Drive client.
 *
 * Uses GOOGLE_DRIVE_KEY_JSON (preferred) or
 * GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.
 *
 * Uses GoogleAuth (recommended) for automatic token refresh,
 * falls back to JWT for backward compatibility.
 *
 * @returns Authenticated Drive client, or null if credentials are missing
 */
export function getDriveClient(): drive_v3.Drive | null {
  const creds = parseCredentials()
  if (!creds) {
    console.warn('[google-drive] Not configured. Set GOOGLE_DRIVE_KEY_JSON or GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.')
    return null
  }

  try {
    // Preferred: GoogleAuth — handles token refresh automatically
    const auth = new google.auth.GoogleAuth({
      credentials: {
        client_email: creds.client_email,
        private_key: creds.private_key.replace(/\\n/g, '\n'),
      },
      scopes: ['https://www.googleapis.com/auth/drive'],
    })

    return google.drive({ version: 'v3', auth })
  } catch (err) {
    console.error('[google-drive] Failed to create Drive client:', err)
    return null
  }
}

// ─── Type Definitions ──────────────────────────────────────────────

export interface UploadFileOptions {
  name: string
  content: string | Buffer
  mimeType: string
  parentId?: string
}

export interface ListFilesOptions {
  parentId?: string
  query?: string
  pageSize?: number
  fields?: string
}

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

/** Upload a file to Google Drive */
export async function uploadFile(
  drive: drive_v3.Drive,
  options: UploadFileOptions,
): Promise<{ id: string; webViewLink: string } | null> {
  const { name, content, mimeType, parentId } = options

  try {
    return await withRetry(async () => {
      const media = {
        mimeType,
        body: typeof content === 'string' ? content : Buffer.from(content).toString('utf-8'),
      }

      const fileMetadata: drive_v3.Schema$File = {
        name,
        ...(parentId ? { parents: [parentId] } : {}),
      }

      if (!parentId && SHARED_DRIVE_ID) {
        fileMetadata.parents = [SHARED_DRIVE_ID]
      }

      const res = await drive.files.create({
        requestBody: fileMetadata,
        media,
        fields: 'id, webViewLink',
        ...(SHARED_DRIVE_ID ? { supportsAllDrives: true, includeItemsFromAllDrives: true } : {}),
      })

      if (!res.data.id) return null
      return { id: res.data.id, webViewLink: res.data.webViewLink ?? '' }
    })
  } catch (err) {
    console.error(`[google-drive] Upload failed "${name}":`, err)
    return null
  }
}

/** List files in a Google Drive folder */
export async function listFiles(
  drive: drive_v3.Drive,
  options: ListFilesOptions = {},
): Promise<DriveFile[]> {
  const { parentId, query, pageSize = 100, fields = 'files(id, name, mimeType, parents, createdTime, modifiedTime, size, webViewLink, webContentLink)' } = options

  try {
    return await withRetry(async () => {
      let q = ''
      if (parentId) q += `'${parentId}' in parents`
      if (query) q += (q ? ' and ' : '') + query
      q += (q ? ' and ' : '') + 'trashed = false'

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
    console.error('[google-drive] List files failed:', err)
    return []
  }
}

/** Create a folder in Google Drive */
export async function createFolder(
  drive: drive_v3.Drive,
  name: string,
  parentId?: string,
): Promise<string | null> {
  try {
    return await withRetry(async () => {
      const parents: string[] = []
      if (parentId) parents.push(parentId)
      else if (SHARED_DRIVE_ID) parents.push(SHARED_DRIVE_ID)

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
    console.error(`[google-drive] Create folder failed "${name}":`, err)
    return null
  }
}

/** Find or create a folder (idempotent — safe to call multiple times) */
export async function findOrCreateFolder(
  drive: drive_v3.Drive,
  name: string,
  parentId?: string,
): Promise<string | null> {
  try {
    const existingFiles = await listFiles(drive, {
      parentId,
      query: `name = '${name.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder'`,
      pageSize: 1,
      fields: 'files(id, name)',
    })

    if (existingFiles.length > 0 && existingFiles[0].id) {
      return existingFiles[0].id
    }

    return await createFolder(drive, name, parentId)
  } catch (err) {
    console.error(`[google-drive] Find/create folder failed "${name}":`, err)
    return null
  }
}

/** Download a file from Google Drive by ID */
export async function downloadFile(
  drive: drive_v3.Drive,
  fileId: string,
): Promise<Buffer | null> {
  try {
    return await withRetry(async () => {
      const res = await drive.files.get(
        { fileId, alt: 'media', ...(SHARED_DRIVE_ID ? { supportsAllDrives: true } : {}) },
        { responseType: 'arraybuffer' },
      )
      return Buffer.from(res.data as ArrayBuffer)
    })
  } catch (err) {
    console.error(`[google-drive] Download failed "${fileId}":`, err)
    return null
  }
}

/** Delete a file from Google Drive by ID */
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
    console.error(`[google-drive] Delete failed "${fileId}":`, err)
    return false
  }
}

/** Get a file's metadata by ID */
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
    console.error(`[google-drive] Get metadata failed "${fileId}":`, err)
    return null
  }
}

/** Build the Meridian-ERP folder structure (auto-creates on first use) */
export async function ensureMeridianFolderStructure(drive: drive_v3.Drive): Promise<{
  rootId: string | null
  backupsId: string | null
  documentsId: string | null
  reportsId: string | null
}> {
  const rootId = await findOrCreateFolder(drive, 'Meridian-ERP')
  if (!rootId) return { rootId: null, backupsId: null, documentsId: null, reportsId: null }

  const [backupsId, documentsId, reportsId] = await Promise.all([
    findOrCreateFolder(drive, 'Backups', rootId),
    findOrCreateFolder(drive, 'Documents', rootId),
    findOrCreateFolder(drive, 'Reports', rootId),
  ])

  return { rootId, backupsId, documentsId, reportsId }
}
