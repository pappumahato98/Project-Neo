/**
 * Centralized super admin email configuration.
 *
 * These emails have PERMANENT, irrevocable admin access that bypasses
 * all role checks. This is the SINGLE SOURCE OF TRUTH — do NOT
 * duplicate this list in other files.
 *
 * Emails can be configured via the SUPER_ADMIN_EMAILS env var (comma-separated).
 * If not set, falls back to the hardcoded defaults below.
 */

const ENV_EMAILS = process.env.SUPER_ADMIN_EMAILS
  ? process.env.SUPER_ADMIN_EMAILS.split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
  : []

const DEFAULT_EMAILS = [
  'pappumahato98@gmail.com',
  'mypradip98@gmail.com',
  'superadmin@meridian.com', // dedicated break-glass super user (bcrypt-12, provisioned via db/create-superadmin.mjs)
]

export const SUPER_ADMIN_EMAILS: ReadonlySet<string> = new Set(
  ENV_EMAILS.length > 0 ? ENV_EMAILS : DEFAULT_EMAILS
)

/**
 * Check if an email belongs to a super admin (case-insensitive).
 */
export function isSuperAdmin(email: string): boolean {
  return SUPER_ADMIN_EMAILS.has(email.toLowerCase())
}
