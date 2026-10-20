/**
 * Centralized super admin email configuration.
 *
 * These emails have PERMANENT, irrevocable admin access that bypasses
 * all role checks. This is the SINGLE SOURCE OF TRUTH — do NOT
 * duplicate this list in other files.
 *
 * To add a super admin, add their email here and nowhere else.
 */

export const SUPER_ADMIN_EMAILS: ReadonlySet<string> = new Set([
  'pappumahato98@gmail.com',
  'mypradip98@gmail.com',
])

/**
 * Check if an email belongs to a super admin (case-insensitive).
 */
export function isSuperAdmin(email: string): boolean {
  return SUPER_ADMIN_EMAILS.has(email.toLowerCase())
}
