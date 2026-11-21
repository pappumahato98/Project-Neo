/**
 * /api/drive/setup — Google Drive Setup Wizard (1-Click)
 *
 * GET: Returns step-by-step setup instructions and current status
 * POST: Validates and tests Google Drive credentials
 *
 * 1-Click Setup:
 *   1. Download the JSON key from Google Cloud Console
 *   2. POST the JSON to this endpoint → Auto-validate + test
 *   3. Set GOOGLE_DRIVE_KEY_JSON env var → Done!
 *
 * Auth: Admin only (for security)
 */

import { NextRequest, NextResponse } from 'next/server'
import { getDriveClient, isGoogleDriveConfigured, getServiceAccountEmail, ensureMeridianFolderStructure } from '@/lib/google-drive'
import { requireAuth } from '@/lib/security/auth-helpers'
import { withModuleResilience } from '@/lib/resilience/guard'

// ─── Setup Instructions (Simplified) ────────────────────────────────

const SETUP_STEPS = [
  {
    step: 1,
    title: 'Download Your Key',
    description: 'Go to Google Cloud Console → IAM → Service Accounts → meridian-drive → Keys → Add Key → JSON → Download the file.',
    link: 'https://console.cloud.google.com/iam-admin/serviceaccounts?project=meridian-erp-510507',
    linkLabel: 'Open Google Cloud Console',
  },
  {
    step: 2,
    title: 'Paste the JSON Key',
    description: 'Open the downloaded file, copy ALL its content, and POST it to this endpoint as { "keyJson": "..." } or set it as GOOGLE_DRIVE_KEY_JSON env var.',
  },
  {
    step: 3,
    title: 'Share a Drive Folder',
    description: 'Create "Meridian-ERP" folder in Google Drive. Share it with the service account email (Editor access).',
    link: 'https://drive.google.com',
    linkLabel: 'Open Google Drive',
  },
]

// ─── GET: Return setup status and instructions ─────────────────────

export const GET = withModuleResilience(GETHandler)

async function GETHandler(req: NextRequest) {
  const auth = await requireAuth(req, ['admin'])
  if (auth instanceof NextResponse) return auth

  const configured = isGoogleDriveConfigured()
  const email = getServiceAccountEmail() || process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || ''

  // If already configured, test the connection
  let connectionTest: 'not_tested' | 'success' | 'failed' = 'not_tested'
  let folderStructure: { rootId?: string; backupsId?: string; documentsId?: string; reportsId?: string } | null = null

  if (configured) {
    const drive = getDriveClient()
    if (drive) {
      try {
        const folders = await ensureMeridianFolderStructure(drive)
        if (folders.rootId) {
          connectionTest = 'success'
          folderStructure = folders
        } else {
          connectionTest = 'failed'
        }
      } catch {
        connectionTest = 'failed'
      }
    } else {
      connectionTest = 'failed'
    }
  }

  return NextResponse.json({
    status: configured ? 'configured' : 'not_configured',
    serviceAccountEmail: email || 'meridian-drive@meridian-erp-510507.iam.gserviceaccount.com',
    connectionTest,
    folderStructure: connectionTest === 'success' ? folderStructure : undefined,
    setupSteps: SETUP_STEPS,
    envVar: {
      name: 'GOOGLE_DRIVE_KEY_JSON',
      description: 'Paste the ENTIRE service account JSON key file content (easiest — just 1 env var!)',
    },
    nextStep: configured
      ? (connectionTest === 'success'
        ? 'Google Drive is connected! Use /api/drive/backup, /api/drive/documents, /api/drive/reports.'
        : 'Credentials are set but connection failed. Check the service account has access to the Drive folder.')
      : 'Follow the 3 setup steps above, then POST the key JSON to this endpoint to validate.',
  })
}

// ─── POST: Validate and test Google Drive credentials ──────────────

export const POST = withModuleResilience(POSTHandler)

async function POSTHandler(req: NextRequest) {
  const auth = await requireAuth(req, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await req.json()

    // Accept either:
    // 1. { keyJson: "{...}" } — the full JSON string (RECOMMENDED)
    // 2. { email: "...", privateKey: "..." } — separate fields (alternative)
    let keyJson = ''
    let email = ''
    let privateKey = ''

    if (body.keyJson) {
      keyJson = String(body.keyJson)
      // Validate it's valid JSON with required fields
      try {
        const parsed = JSON.parse(keyJson)
        if (!parsed.client_email || !parsed.private_key) {
          return NextResponse.json({
            valid: false,
            error: 'JSON is missing client_email or private_key fields. Make sure you downloaded the correct service account key file.',
          }, { status: 400 })
        }
        email = parsed.client_email
      } catch {
        return NextResponse.json({
          valid: false,
          error: 'Invalid JSON. Make sure you paste the entire content of the downloaded key file.',
        }, { status: 400 })
      }
    } else if (body.email && body.privateKey) {
      email = String(body.email)
      privateKey = String(body.privateKey)
    } else {
      return NextResponse.json({
        valid: false,
        error: 'Provide either { keyJson } or { email, privateKey } in the request body.',
        hint: 'Easiest: Download the service account JSON from Google Cloud, then POST { "keyJson": "<paste entire file content>" }',
      }, { status: 400 })
    }

    // Test the credentials by creating a temporary client
    const originalKeyJson = process.env.GOOGLE_DRIVE_KEY_JSON
    const originalEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL
    const originalPrivateKey = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY

    try {
      // Temporarily set credentials for testing
      if (keyJson) process.env.GOOGLE_DRIVE_KEY_JSON = keyJson
      if (email) process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = email
      if (privateKey) process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY = privateKey

      const drive = getDriveClient()
      if (!drive) {
        return NextResponse.json({
          valid: false,
          error: 'Failed to create Drive client with provided credentials.',
        }, { status: 400 })
      }

      // Test by listing files (will fail if no access)
      const testResult = await drive.files.list({ pageSize: 1, fields: 'files(id)' })

      // Try to create folder structure
      const folders = await ensureMeridianFolderStructure(drive)

      return NextResponse.json({
        valid: true,
        serviceAccountEmail: email,
        folderStructure: folders,
        message: 'Credentials are valid and Google Drive is accessible!',
        nextSteps: [
          '1. Set GOOGLE_DRIVE_KEY_JSON env var in your deployment platform (Render, Vercel, etc.)',
          '2. Share the "Meridian-ERP" Google Drive folder with this service account email if not done already',
          '3. Use /api/drive/backup to create your first backup',
          '4. Use /api/drive/documents to upload guest documents',
          '5. Use /api/drive/reports to export reports',
        ],
        envVarToSet: keyJson
          ? { name: 'GOOGLE_DRIVE_KEY_JSON', valuePreview: keyJson.substring(0, 80) + '...' }
          : { name: 'GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY', valuePreview: email },
      })
    } finally {
      // Restore original env vars (don't persist in this process)
      process.env.GOOGLE_DRIVE_KEY_JSON = originalKeyJson
      process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL = originalEmail
      process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY = originalPrivateKey
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return NextResponse.json({
      valid: false,
      error: 'Validation failed',
      detail: msg.slice(0, 500),
      hint: 'Make sure the Google Drive API is enabled in your Google Cloud project and the service account has access.',
    }, { status: 500 })
  }
}
