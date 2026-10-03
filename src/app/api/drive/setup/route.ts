/**
 * /api/drive/setup — Google Drive Setup Wizard
 *
 * GET: Returns step-by-step setup instructions and current status
 * POST: Validates and saves Google Drive credentials (tests connection)
 *
 * This endpoint makes Google Drive setup dead simple:
 *   1. Visit GET /api/drive/setup → Get instructions
 *   2. Download service account key from Google Cloud
 *   3. POST the JSON to /api/drive/setup → Auto-validate + test
 *
 * Auth: Admin only (for security)
 */

import { NextRequest, NextResponse } from 'next/server'
import { getDriveClient, isGoogleDriveConfigured, getServiceAccountEmail, ensureMeridianFolderStructure } from '@/lib/google-drive'
import { requireAuth } from '@/lib/security/auth-helpers'

// ─── Setup Instructions ────────────────────────────────────────────

const SETUP_STEPS = [
  {
    step: 1,
    title: 'Go to Google Cloud Console',
    description: 'Open https://console.cloud.google.com and sign in with your Google account.',
    action: 'https://console.cloud.google.com',
  },
  {
    step: 2,
    title: 'Create a Project (or select existing)',
    description: 'Click "Select a project" → "New Project" → Name it "Meridian ERP" → Create.',
  },
  {
    step: 3,
    title: 'Enable Google Drive API',
    description: 'Go to APIs & Services → Library → Search "Google Drive API" → Enable it.',
  },
  {
    step: 4,
    title: 'Create a Service Account',
    description: 'Go to IAM & Admin → Service Accounts → Create Service Account → Name it "meridian-drive" → Create and Continue → Done.',
  },
  {
    step: 5,
    title: 'Download the Key JSON',
    description: 'Click the service account → Keys tab → Add Key → Create new key → JSON → Download. This is the file you\'ll paste in step 6.',
  },
  {
    step: 6,
    title: 'Share a Drive Folder',
    description: 'Create a folder in Google Drive called "Meridian-ERP". Share it with the service account email (found in the JSON file). Give "Editor" access.',
  },
  {
    step: 7,
    title: 'Save the Key',
    description: 'Copy the ENTIRE content of the JSON file and set it as the GOOGLE_DRIVE_KEY_JSON environment variable. Or POST it to this endpoint to validate first.',
  },
]

// ─── GET: Return setup status and instructions ─────────────────────

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req, ['admin'])
  if (auth instanceof NextResponse) return auth

  const configured = isGoogleDriveConfigured()
  const email = getServiceAccountEmail()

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
    serviceAccountEmail: email || undefined,
    connectionTest,
    folderStructure: connectionTest === 'success' ? folderStructure : undefined,
    setupSteps: SETUP_STEPS,
    envVarOptions: {
      option1: {
        name: 'GOOGLE_DRIVE_KEY_JSON',
        description: 'Paste the ENTIRE service account JSON file content (easiest!)',
        example: '{"type":"service_account","project_id":"meridian-erp","private_key_id":"...","private_key":"-----BEGIN PRIVATE KEY-----\\n...","client_email":"meridian-drive@meridian-erp.iam.gserviceaccount.com",...}',
      },
      option2: {
        name: 'GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY',
        description: 'Two separate env vars (original method)',
      },
    },
    nextStep: configured
      ? (connectionTest === 'success'
        ? 'Google Drive is connected! Use /api/drive/backup, /api/drive/documents, /api/drive/reports.'
        : 'Credentials are set but connection failed. Check the service account has access to the Drive folder.')
      : 'Follow the setup steps above, then POST the key JSON to this endpoint to validate.',
  })
}

// ─── POST: Validate and test Google Drive credentials ──────────────

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req, ['admin'])
  if (auth instanceof NextResponse) return auth

  try {
    const body = await req.json()

    // Accept either:
    // 1. { keyJson: "{...}" } — the full JSON string
    // 2. { email: "...", privateKey: "..." } — separate fields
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
    // We set the env var temporarily to test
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
          ? { name: 'GOOGLE_DRIVE_KEY_JSON', valuePreview: keyJson.substring(0, 50) + '...' }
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
    }, { status: 500 })
  }
}
